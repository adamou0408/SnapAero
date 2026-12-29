// 3D 建築風場：不可壓縮流（交錯網格＋壓力投影）＋ 溫度傳輸與熱浮力（Boussinesq）。
// 單位全部是公尺、秒、°C。x = 建築寬度方向，y = 向上，z = 朝向建築正面外側。
const G = 9.81,
  WALL_DRAG = 0.015,
  HEAT_COEF = 0.008,
  /** 開口的額外壓損（Δp = K·ρu²）：窗框與氣流收縮，格子解析不到。與時間步上限一起校正到流量係數約 0.65。 */
  VENT_LOSS = 1.5;

/** 市郊地表粗糙長度 (m)。 */
export const ROUGHNESS = 0.5;

/** 風速剖面；profile 為 uniform 時各高度相同。 */
export function windAt(speed10: number, y: number, profile: 'uniform' | 'log-law' = 'log-law') {
  const z0 = ROUGHNESS;
  return profile === 'uniform' ? speed10 : (speed10 * Math.log(Math.max(y, 0.1) / z0 + 1)) / Math.log(10 / z0 + 1);
}

export interface Wind {
  speed: number;
  /** 風吹去的單位方向 [x, z]。 */
  dir: readonly [number, number];
  profile: 'uniform' | 'log-law';
}
export interface HeatContacts {
  /** 緊鄰表面的空氣格。 */
  cell: Int32Array;
  temp: Float32Array;
}

/** 固定壓力的開口格，外側視為靜止的室外空氣。pressure 單位為 Pa ÷ 空氣密度。 */
export interface Vents {
  cell: Int32Array;
  pressure: Float32Array;
}

export class Flow3D {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly dx: number;
  readonly solid: Uint8Array;
  readonly airTemp: number;
  speed = 1;
  t = 0;
  dt = 0;
  T: Float32Array;
  private T2: Float32Array;
  private u: Float32Array;
  private v: Float32Array;
  private w: Float32Array;
  private u2: Float32Array;
  private v2: Float32Array;
  private w2: Float32Array;
  private readonly p: Float32Array;
  private readonly px: number;
  private readonly pz: number;
  private inv = new Float32Array(0);
  private div = new Float32Array(0);
  private red = new Int32Array(0);
  private black = new Int32Array(0);
  private Uin = new Float32Array(0);
  private Win = new Float32Array(0);
  private open = { x0: false, x1: false, z0: false, z1: false };
  private inflow = 0;
  private readonly vents: Vents;
  /** 各開口格流入室內的風速 (m/s) 與它的移動平均；用平均值算壓損，避免來回振盪。 */
  private readonly ventNow: Float32Array;
  private readonly ventMean: Float32Array;
  /** 每個開口格與它內側那一格在壓力陣列中的位置。 */
  private readonly ventCells: Int32Array;
  /** 每步最多移動幾格。 */
  private readonly courant: number;
  private surf: HeatContacts = { cell: new Int32Array(0), temp: new Float32Array(0) };

  constructor(c: {
    size: readonly [number, number, number];
    dx: number;
    solid: Uint8Array;
    wind: Wind;
    airTemp: number;
    surfaces: HeatContacts;
    vents?: Vents;
    /** 起始氣溫，預設等於 airTemp（外界氣溫）。 */
    startTemp?: number;
  }) {
    const [nx, ny, nz] = c.size;
    const { dx, solid, airTemp } = c;
    this.nx = nx;
    this.ny = ny;
    this.nz = nz;
    this.dx = dx;
    this.solid = solid;
    this.airTemp = airTemp;
    const N = nx * ny * nz;
    this.u = new Float32Array((nx + 1) * ny * nz);
    this.u2 = new Float32Array(this.u.length);
    this.v = new Float32Array(nx * (ny + 1) * nz);
    this.v2 = new Float32Array(this.v.length);
    this.w = new Float32Array(nx * ny * (nz + 1));
    this.w2 = new Float32Array(this.w.length);
    this.vents = c.vents ?? { cell: new Int32Array(0), pressure: new Float32Array(0) };
    this.ventNow = new Float32Array(this.vents.cell.length);
    this.ventMean = new Float32Array(this.vents.cell.length);
    this.courant = c.vents ? 2 : 1.5;
    this.T = new Float32Array(N).fill(c.startTemp ?? airTemp);
    this.T2 = new Float32Array(N).fill(airTemp);
    // 壓力陣列外圍多一圈，值固定為 0：頂面剛好等於大氣壓
    this.px = nx + 2;
    this.pz = (nx + 2) * (ny + 2);
    this.p = new Float32Array(this.pz * (nz + 2));
    const fixed = new Set(this.vents.cell);
    this.ventCells = Int32Array.from(
      Array.from(this.vents.cell).flatMap((c) => {
        const at = (q: number) =>
          (q % nx) + 1 + this.px * ((Math.floor(q / nx) % ny) + 1) + this.pz * (Math.floor(q / (nx * ny)) + 1);
        const inside = [c - 1, c + 1, c - nx * ny, c + nx * ny].find((q) => !solid[q] && !fixed.has(q));
        return [at(c), at(inside ?? c)];
      }),
    );
    this.t = 0;
    this.setWind(c.wind);
    this.surf = c.surfaces;
    this.initField();
  }

  private setWind({ speed, dir, profile }: Wind) {
    const { nx, ny, nz, dx, solid, px, pz } = this;
    this.speed = speed;
    const eps = 1e-3,
      [dirx, dirz] = dir;
    this.Uin = new Float32Array(ny);
    this.Win = new Float32Array(ny);
    for (let j = 0; j < ny; j++) {
      const s = windAt(speed, (j + 0.5) * dx, profile);
      this.Uin[j] = s * dirx;
      this.Win[j] = s * dirz;
    }
    // open: 該側是出風口；其餘側面法向速度固定為來流值（側風為 0 即光滑邊界）。
    // 出風口的速度由內側外推、禁止倒灌，並縮放成與進風量相同；只有頂面是壓力開放。
    this.open = { x0: dirx < -eps, x1: dirx > eps, z0: dirz < -eps, z1: dirz > eps };
    this.inflow = 0;
    for (let j = 0; j < ny; j++) this.inflow += nz * Math.abs(this.Uin[j]) + nx * Math.abs(this.Win[j]);
    const fixed = new Set(this.vents.cell);
    const red: number[] = [];
    const black: number[] = [];
    this.inv = new Float32Array(this.p.length);
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const c = i + nx * (j + ny * k);
          if (solid[c] || fixed.has(c)) continue;
          let d = 0;
          d += i > 0 ? 1 - solid[c - 1] : 0;
          d += i < nx - 1 ? 1 - solid[c + 1] : 0;
          d += j > 0 ? 1 - solid[c - nx] : 0;
          d += j < ny - 1 ? 1 - solid[c + nx] : 1;
          d += k > 0 ? 1 - solid[c - nx * ny] : 0;
          d += k < nz - 1 ? 1 - solid[c + nx * ny] : 0;
          if (!d) continue;
          const q = i + 1 + px * (j + 1) + pz * (k + 1);
          this.inv[q] = 1 / d;
          ((i + j + k) & 1 ? red : black).push(c, q);
        }
    this.red = Int32Array.from(red);
    this.black = Int32Array.from(black);
    this.div = new Float32Array(this.p.length);
  }

  private initField() {
    const { nx, ny, nz } = this;
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++) {
        this.u.fill(this.Uin[j], (nx + 1) * (j + ny * k), (nx + 1) * (j + ny * k) + nx + 1);
      }
    for (let k = 0; k <= nz; k++)
      for (let j = 0; j < ny; j++) this.w.fill(this.Win[j], nx * (j + ny * k), nx * (j + ny * k) + nx);
    this.bounds();
    this.project(120);
  }

  /** 固體面與四周邊界的速度條件。 */
  private bounds() {
    const { nx, ny, nz, u, v, w, solid, Uin, Win, open } = this,
      nu = nx + 1,
      nv = ny + 1,
      sz = nx * ny;
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++) {
        const r = nu * (j + ny * k),
          c = nx * (j + ny * k);
        u[r] = open.x0 ? u[r + 1] : Uin[j];
        u[r + nx] = open.x1 ? u[r + nx - 1] : Uin[j];
        for (let i = 1; i < nx; i++) if (solid[c + i] || solid[c + i - 1]) u[r + i] = 0;
      }
    for (let k = 0; k < nz; k++)
      for (let i = 0; i < nx; i++) {
        const b = i + nx * nv * k;
        v[b] = 0;
        v[b + nx * ny] = v[b + nx * (ny - 1)];
        for (let j = 1; j < ny; j++) {
          const c = i + nx * (j + ny * k);
          if (solid[c] || solid[c - nx]) v[b + nx * j] = 0;
        }
      }
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const b = i + nx * j;
        w[b] = open.z0 ? w[b + sz] : Win[j];
        w[b + sz * nz] = open.z1 ? w[b + sz * (nz - 1)] : Win[j];
        for (let k = 1; k < nz; k++) {
          const c = b + sz * k;
          if (solid[c] || solid[c - sz]) w[c] = 0;
        }
      }
    // 出風口質量平衡
    const out: [Float32Array, number, number][] = [];
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++) {
        const r = nu * (j + ny * k);
        if (open.x0) out.push([u, r, -1]);
        if (open.x1) out.push([u, r + nx, 1]);
      }
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) {
        const b = i + nx * j;
        if (open.z0) out.push([w, b, -1]);
        if (open.z1) out.push([w, b + sz * nz, 1]);
      }
    let sum = 0;
    for (const [f, q, s] of out) {
      const e = Math.max(0, f[q] * s);
      f[q] = e * s;
      sum += e;
    }
    const need = this.inflow,
      k = sum > 0.05 * need ? need / sum : 0,
      add = k ? 0 : need / out.length;
    for (const [f, q, s] of out) f[q] = f[q] * k + add * s;
  }

  /** 壓力陣列的單位含 dt，時間步改變時要換算，上一步的解才能當起點。 */
  private scalePressure(ratio: number) {
    const { p } = this;
    for (let q = 0; q < p.length; q++) p[q] *= ratio;
  }

  private project(iters: number) {
    const { nx, ny, nz, u, v, w, p, px, pz, inv, div, red, black, solid } = this;
    const nu = nx + 1,
      sz = nx * ny,
      nv = ny + 1;
    for (const list of [red, black])
      for (let a = 0; a < list.length; a += 2) {
        const c = list[a],
          k = (c / sz) | 0,
          jr = c - k * sz,
          j = (jr / nx) | 0;
        const iu = c + j + ny * k,
          iv = c + nx * k;
        div[list[a + 1]] = u[iu + 1] - u[iu] + v[iv + nx] - v[iv] + w[c + sz] - w[c];
      }
    // 開口：流入量 n = n* + p開口 − p室內，且 p開口 = P − r·n。把壓損 r 併入聯立求解，再大也不會振盪
    const { cell, pressure } = this.vents;
    const vents = cell.length;
    if (vents) this.ventFlow(this.ventNow);
    const ventAt = this.ventCells;
    const relax = () => {
      for (let a = 0; a < vents; a++) {
        const r = (VENT_LOSS * Math.abs(this.ventMean[a]) * this.dt) / this.dx;
        const n = this.ventNow[a] / (this.dx * this.dx);
        const outside = (pressure[a] * this.dt) / this.dx;
        p[ventAt[2 * a]] = (outside + r * (p[ventAt[2 * a + 1]] - n)) / (1 + r);
      }
    };
    relax();
    const om = 1.75;
    for (let it = 0; it < iters; it++) {
      for (const list of [red, black])
        for (let a = 1; a < list.length; a += 2) {
          const q = list[a];
          p[q] += om * ((p[q - 1] + p[q + 1] + p[q - px] + p[q + px] + p[q - pz] + p[q + pz] - div[q]) * inv[q] - p[q]);
        }
      if (vents) relax();
    }
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const c = i + nx * (j + ny * k);
          if (solid[c]) continue;
          const q = i + 1 + px * (j + 1) + pz * (k + 1),
            pc = p[q];
          if (i > 0 && !solid[c - 1]) u[i + nu * (j + ny * k)] -= pc - p[q - 1];
          if (j > 0 && !solid[c - nx]) v[i + nx * (j + nv * k)] -= pc - p[q - px];
          if (k > 0 && !solid[c - sz]) w[c] -= pc - p[q - pz];
          if (j === ny - 1) v[i + nx * (j + 1 + nv * k)] += pc;
        }
  }

  /** 流進（正）與流出（負）開口的體積流率 (m³/s)，每個開口格一筆。 */
  ventFlow(out: Float32Array) {
    const { nx, ny, dx, u, v, w } = this,
      sz = nx * ny;
    this.vents.cell.forEach((c, a) => {
      const k = (c / sz) | 0,
        j = ((c - k * sz) / nx) | 0,
        iu = c + j + ny * k,
        iv = c + nx * k;
      out[a] = (u[iu + 1] - u[iu] + v[iv + nx] - v[iv] + w[c + sz] - w[c]) * dx * dx;
    });
    return out;
  }

  maxSpeed() {
    let m = 0;
    for (const a of [this.u, this.v, this.w])
      for (let i = 0; i < a.length; i++) {
        const s = a[i] < 0 ? -a[i] : a[i];
        if (s > m) m = s;
      }
    return m;
  }

  step() {
    const { nx, ny, nz, dx, solid, airTemp } = this,
      sz = nx * ny,
      nu = nx + 1,
      nv = ny + 1;
    const before = this.dt;
    const dt = (this.dt = Math.min((this.courant * dx) / Math.max(this.maxSpeed(), 0.3), 4)),
      s = dt / dx;
    if (this.vents.cell.length && before) this.scalePressure(dt / before);
    let { u, v, w, u2, v2, w2, T, T2 } = this;

    // 溫度：半拉格朗日傳輸；從外面吹進來的空氣是氣溫
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const c = i + nx * (j + ny * k);
          if (solid[c]) continue;
          const iu = c + j + ny * k,
            iv = c + nx * k;
          const x = i - s * 0.5 * (u[iu] + u[iu + 1]),
            y = j - s * 0.5 * (v[iv] + v[iv + nx]),
            z = k - s * 0.5 * (w[c] + w[c + sz]);
          T2[c] =
            x < -0.5 || z < -0.5 || x > nx - 0.5 || z > nz - 0.5 || y > ny - 0.5
              ? airTemp
              : this.sampleT(T, x, y, z, T[c]);
        }
    // 受熱表面把熱傳給緊鄰的空氣（風越大傳得越快）
    const { cell, temp } = this.surf;
    for (let a = 0; a < cell.length; a++) {
      const c = cell[a],
        k = (c / sz) | 0,
        j = ((c - k * sz) / nx) | 0,
        iu = c + j + ny * k;
      const uu = 0.5 * (u[iu] + u[iu + 1]),
        ww = 0.5 * (w[c] + w[c + sz]);
      const rate = HEAT_COEF * (Math.sqrt(uu * uu + ww * ww) + 0.5) * s;
      T2[c] += (temp[a] - T2[c]) * (1 - Math.exp(-rate));
    }

    this.mixHeat(T2, dt);
    for (const c of this.vents.cell) T2[c] = airTemp;

    // 速度傳輸
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 1; i < nx; i++) {
          const c = i + nx * (j + ny * k),
            q = i + nu * (j + ny * k),
            iv = c + nx * k;
          if (solid[c] || solid[c - 1]) {
            u2[q] = 0;
            continue;
          }
          const vv = 0.25 * (v[iv] + v[iv - 1] + v[iv + nx] + v[iv + nx - 1]),
            ww = 0.25 * (w[c] + w[c - 1] + w[c + sz] + w[c + sz - 1]);
          u2[q] = tri(u, nu, ny, nz, i - s * u[q], j - s * vv, k - s * ww);
        }
    const beta = (dt * G) / (airTemp + 273.15);
    for (let k = 0; k < nz; k++)
      for (let j = 1; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const c = i + nx * (j + ny * k),
            q = c + nx * k,
            iu = c + j + ny * k;
          if (solid[c] || solid[c - nx]) {
            v2[q] = 0;
            continue;
          }
          const uu = 0.25 * (u[iu] + u[iu + 1] + u[iu - nu] + u[iu - nu + 1]),
            ww = 0.25 * (w[c] + w[c - nx] + w[c + sz] + w[c + sz - nx]);
          v2[q] =
            tri(v, nx, nv, nz, i - s * uu, j - s * v[q], k - s * ww) + beta * (0.5 * (T2[c] + T2[c - nx]) - airTemp);
        }
    for (let k = 1; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const c = i + nx * (j + ny * k);
          if (solid[c] || solid[c - sz]) {
            w2[c] = 0;
            continue;
          }
          const iu = c + j + ny * k,
            iub = iu - nu * ny,
            iv = c + nx * k,
            ivb = iv - nx * nv;
          const uu = 0.25 * (u[iu] + u[iu + 1] + u[iub] + u[iub + 1]),
            vv = 0.25 * (v[iv] + v[iv + nx] + v[ivb] + v[ivb + nx]);
          w2[c] = tri(w, nx, ny, nz + 1, i - s * uu, j - s * vv, k - s * w[c]);
        }
    this.u = u2;
    this.u2 = u;
    this.v = v2;
    this.v2 = v;
    this.w = w2;
    this.w2 = w;
    this.T = T2;
    this.T2 = T;
    u = this.u;
    v = this.v;
    w = this.w;

    // 貼近地面與牆面的摩擦
    for (let a = 0; a < cell.length; a++) {
      const c = cell[a],
        k = (c / sz) | 0,
        j = ((c - k * sz) / nx) | 0,
        iu = c + j + ny * k,
        iv = c + nx * k;
      const uu = 0.5 * (u[iu] + u[iu + 1]),
        vv = 0.5 * (v[iv] + v[iv + nx]),
        ww = 0.5 * (w[c] + w[c + sz]);
      const d = 1 / (1 + 0.5 * WALL_DRAG * Math.sqrt(uu * uu + vv * vv + ww * ww) * s);
      u[iu] *= d;
      u[iu + 1] *= d;
      v[iv] *= d;
      v[iv + nx] *= d;
      w[c] *= d;
      w[c + sz] *= d;
    }
    if (this.vents.cell.length) {
      this.ventFlow(this.ventNow);
      for (let a = 0; a < this.ventMean.length; a++)
        this.ventMean[a] += 0.1 * (this.ventNow[a] / (dx * dx) - this.ventMean[a]);
    }
    this.bounds();
    this.project(this.vents.cell.length ? 14 : 28);
    this.t += dt;
  }

  /**
   * 格子解析不到的小渦流會把熱帶離地面與牆面。渦流擴散係數隨離地高度增加（混合長度），
   * 以相鄰兩格互換的方式計算：總熱量守恆，也不會產生新的極值。
   */
  private mixHeat(T: Float32Array, dt: number) {
    const { nx, ny, nz, dx, solid, speed } = this;
    const sz = nx * ny;
    const rate = (0.04 * (speed + 0.5) * dt) / (dx * dx);
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++) {
        const side = Math.min(0.25, rate * Math.min(15, (j + 0.5) * dx));
        const up = Math.min(0.25, rate * Math.min(15, (j + 1) * dx));
        for (let i = 0; i < nx; i++) {
          const c = i + nx * (j + ny * k);
          if (solid[c]) continue;
          if (i < nx - 1 && !solid[c + 1]) {
            const q = side * (T[c + 1] - T[c]);
            T[c] += q;
            T[c + 1] -= q;
          }
          if (j < ny - 1 && !solid[c + nx]) {
            const q = up * (T[c + nx] - T[c]);
            T[c] += q;
            T[c + nx] -= q;
          }
          if (k < nz - 1 && !solid[c + sz]) {
            const q = side * (T[c + sz] - T[c]);
            T[c] += q;
            T[c + sz] -= q;
          }
        }
      }
  }

  /** 溫度取樣時忽略固體格，避免牆內數值滲到空氣中。 */
  private sampleT(T: Float32Array, x: number, y: number, z: number, fallback: number) {
    const { nx, ny, nz, solid } = this,
      sz = nx * ny;
    x = x < 0 ? 0 : x > nx - 1.001 ? nx - 1.001 : x;
    y = y < 0 ? 0 : y > ny - 1.001 ? ny - 1.001 : y;
    z = z < 0 ? 0 : z > nz - 1.001 ? nz - 1.001 : z;
    const i = x | 0,
      j = y | 0,
      k = z | 0,
      a = x - i,
      b = y - j,
      d = z - k,
      c = i + nx * (j + ny * k);
    let s = 0,
      wt = 0;
    for (let m = 0; m < 8; m++) {
      const q = c + (m & 1) + (m & 2 ? nx : 0) + (m & 4 ? sz : 0);
      if (solid[q]) continue;
      const g = (m & 1 ? a : 1 - a) * (m & 2 ? b : 1 - b) * (m & 4 ? d : 1 - d);
      s += g * T[q];
      wt += g;
    }
    return wt > 1e-4 ? s / wt : fallback;
  }

  /** 輸出格心 [u, v, w, T] 交錯陣列。 */
  snapshot(out: Float32Array) {
    const { nx, ny, nz, u, v, w, T, solid, airTemp } = this,
      sz = nx * ny;
    for (let k = 0, o = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++, o += 4) {
          const c = o >> 2,
            iu = c + j + ny * k,
            iv = c + nx * k;
          if (solid[c]) {
            out[o] = out[o + 1] = out[o + 2] = 0;
            out[o + 3] = airTemp;
            continue;
          }
          out[o] = 0.5 * (u[iu] + u[iu + 1]);
          out[o + 1] = 0.5 * (v[iv] + v[iv + nx]);
          out[o + 2] = 0.5 * (w[c] + w[c + sz]);
          out[o + 3] = T[c];
        }
    return out;
  }

  /** 相對壓力 (Pa)，rho 為空氣密度。 */
  pressure(out: Float32Array, rho: number) {
    const { nx, ny, nz, p, px, pz, dt, dx } = this,
      s = dt > 0 ? (rho * dx) / dt : 0;
    for (let k = 0, c = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++, c++) out[c] = p[i + 1 + px * (j + 1) + pz * (k + 1)] * s;
    return out;
  }

  /** 殘餘散度（相對於 風速/格寬），用於檢查質量守恆。 */
  divergence() {
    const { nx, ny, u, v, w, solid } = this,
      sz = nx * ny;
    let s = 0,
      m = 0;
    for (let c = 0; c < solid.length; c++) {
      if (solid[c]) continue;
      const k = (c / sz) | 0,
        j = ((c - k * sz) / nx) | 0,
        iu = c + j + ny * k,
        iv = c + nx * k;
      const d = u[iu + 1] - u[iu] + v[iv + nx] - v[iv] + w[c + sz] - w[c];
      s += d * d;
      m++;
    }
    return Math.sqrt(s / m) / this.speed;
  }
}

function tri(a: Float32Array, nx: number, ny: number, nz: number, x: number, y: number, z: number) {
  x = x < 0 ? 0 : x > nx - 1.001 ? nx - 1.001 : x;
  y = y < 0 ? 0 : y > ny - 1.001 ? ny - 1.001 : y;
  z = z < 0 ? 0 : z > nz - 1.001 ? nz - 1.001 : z;
  const i = x | 0,
    j = y | 0,
    k = z | 0,
    f = x - i,
    g = y - j,
    h = z - k,
    c = i + nx * (j + ny * k),
    d = c + nx * ny;
  const p = a[c] + f * (a[c + 1] - a[c]),
    q = a[c + nx] + f * (a[c + nx + 1] - a[c + nx]);
  const r = a[d] + f * (a[d + 1] - a[d]),
    t = a[d + nx] + f * (a[d + nx + 1] - a[d + nx]);
  const m = p + g * (q - p);
  return m + h * (r + g * (t - r) - m);
}
