// 2D 風洞：D2Q9 格子波茲曼法（LBM）＋ Smagorinsky 亂流模型。
// 座標 y 向下（與影像相同）；風由左往右吹，自由流速為 U0（格子單位）。
export const U0 = 0.1;
const W = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36];
const CX = [0, 1, 0, -1, 0, 1, -1, -1, 1];
const CY = [0, 0, 1, 0, -1, 1, 1, -1, -1];
const OPP = [0, 3, 4, 1, 2, 7, 8, 5, 6];
const FAST = 0;
const NEAR = 1;
const SOLID = 2;
const EDGE = 3;

export class Tunnel2D {
  readonly nx: number;
  readonly ny: number;
  readonly ground: boolean;
  readonly ux: Float32Array;
  readonly uy: Float32Array;
  readonly rho: Float32Array;
  solid: Uint8Array;
  box: { x0: number; x1: number; y0: number; y1: number } | null = null;
  t = 0;
  fx = 0;
  fy = 0;
  avg: { n: number; loss: number; cd: number; cl: number } | null = null;
  private readonly smag: number;
  private f: Float32Array[];
  private g: Float32Array[];
  private readonly kind: Uint8Array;
  private readonly off: number[];
  private readonly tauX: Float32Array;

  /** ground: true 時底部是與風同速移動的路面，否則底部為自由流。 */
  constructor(
    nx: number,
    ny: number,
    { nu = 0.003, cs = 0.17, ground = true }: { nu?: number; cs?: number; ground?: boolean } = {},
  ) {
    this.nx = nx;
    this.ny = ny;
    this.ground = ground;
    this.smag = 18 * Math.SQRT2 * cs * cs;
    const n = nx * ny;
    this.f = Array.from({ length: 9 }, () => new Float32Array(n));
    this.g = Array.from({ length: 9 }, () => new Float32Array(n));
    this.ux = new Float32Array(n);
    this.uy = new Float32Array(n);
    this.rho = new Float32Array(n);
    this.kind = new Uint8Array(n);
    this.solid = new Uint8Array(n);
    this.off = CX.map((cx, i) => cx + CY[i] * nx);
    // 出口前的海綿層，避免渦流撞到邊界反彈
    this.tauX = new Float32Array(nx);
    for (let x = 0; x < nx; x++) {
      const s = Math.max(0, (x - nx * 0.9) / (nx * 0.1));
      this.tauX[x] = 3 * nu + 0.5 + 0.3 * s * s;
    }
    this.setSolid(this.solid);
  }

  /** solid: 每格 0/1。會重設流場。 */
  setSolid(solid: ArrayLike<number>) {
    const { nx, ny, kind, off } = this;
    this.solid = Uint8Array.from(solid, (v) => (v ? 1 : 0));
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const c = x + y * nx;
        if (y === ny - 1 && this.ground) kind[c] = SOLID;
        else if (x === 0 || y === 0 || x === nx - 1 || y === ny - 1) {
          kind[c] = EDGE;
          this.solid[c] = 0;
        } else kind[c] = this.solid[c] ? SOLID : FAST;
      }
    let x0 = nx,
      x1 = -1,
      y0 = ny,
      y1 = -1;
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const c = x + y * nx;
        if (this.solid[c]) {
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
        if (kind[c] !== FAST) continue;
        for (let i = 1; i < 9; i++)
          if (kind[c + off[i]] === SOLID) {
            kind[c] = NEAR;
            break;
          }
      }
    this.box = x1 < 0 ? null : { x0, x1, y0, y1 };
    this.reset();
  }

  reset() {
    const { f, g, kind, ux, uy, rho } = this;
    this.t = 0;
    this.fx = 0;
    this.fy = 0;
    this.avg = null;
    for (let c = 0; c < ux.length; c++) {
      const u = kind[c] === SOLID ? 0 : U0;
      ux[c] = u;
      uy[c] = 0;
      rho[c] = 1;
      for (let i = 0; i < 9; i++) {
        const cu = 3 * CX[i] * u;
        f[i][c] = g[i][c] = W[i] * (1 + cu + 0.5 * cu * cu - 1.5 * u * u);
      }
    }
  }

  step() {
    const { nx, ny, kind, ux, uy, rho, off, tauX, smag, f, g, solid } = this;
    const [f0, f1, f2, f3, f4, f5, f6, f7, f8] = f;
    const [g0, g1, g2, g3, g4, g5, g6, g7, g8] = g;
    const p = new Float64Array(9);
    let Fx = 0,
      Fy = 0;
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1, c = 1 + y * nx; x < nx - 1; x++, c++) {
        const k = kind[c];
        if (k === SOLID) continue;
        let a0 = f0[c],
          a1,
          a2,
          a3,
          a4,
          a5,
          a6,
          a7,
          a8;
        if (k === FAST) {
          a1 = f1[c - 1];
          a2 = f2[c - nx];
          a3 = f3[c + 1];
          a4 = f4[c + nx];
          a5 = f5[c - 1 - nx];
          a6 = f6[c + 1 - nx];
          a7 = f7[c + 1 + nx];
          a8 = f8[c - 1 + nx];
        } else {
          for (let i = 1; i < 9; i++) {
            const s = c - off[i];
            if (kind[s] !== SOLID) {
              p[i] = f[i][s];
              continue;
            }
            const o = OPP[i],
              out = f[o][c];
            if (solid[s]) {
              // 物體表面：反彈並累計受力（動量交換）
              p[i] = out;
              Fx += 2 * out * CX[o];
              Fy += 2 * out * CY[o];
            } else p[i] = out + 6 * W[i] * CX[i] * U0; // 移動路面
          }
          a1 = p[1];
          a2 = p[2];
          a3 = p[3];
          a4 = p[4];
          a5 = p[5];
          a6 = p[6];
          a7 = p[7];
          a8 = p[8];
        }
        const r = a0 + a1 + a2 + a3 + a4 + a5 + a6 + a7 + a8,
          ir = 1 / r;
        const u = (a1 - a3 + a5 - a6 - a7 + a8) * ir,
          v = (a2 - a4 + a5 + a6 - a7 - a8) * ir;
        ux[c] = u;
        uy[c] = v;
        rho[c] = r;
        // 累積量（cumulant）碰撞：剪應力以 om 鬆弛，體積應力與高階量直接回到平衡，
        // 高雷諾數、格點不足時仍穩定，也會吸收壓力波
        const dev = a1 + a3 - a2 - a4 - r * (u * u - v * v);
        const kxy = a5 - a6 + a7 - a8 - r * u * v,
          t0 = tauX[x];
        const keep = 1 - 2 / (t0 + Math.sqrt(t0 * t0 + smag * Math.sqrt(0.5 * dev * dev + 2 * kxy * kxy) * ir));
        const k20 = r / 3 + 0.5 * keep * dev,
          k02 = r / 3 - 0.5 * keep * dev,
          k11 = keep * kxy;
        const k22 = (k20 * k02 + 2 * k11 * k11) * ir;
        // 中心矩轉回分佈函數：先 x 方向、再 y 方向（k10 = k01 = k21 = k12 = 0）
        const um = 0.5 * (u * u - u),
          uo = 1 - u * u,
          up = 0.5 * (u * u + u);
        const m0 = r * um + 0.5 * k20,
          o0 = r * uo - k20,
          p0 = r * up + 0.5 * k20;
        const m1 = k11 * (u - 0.5),
          o1 = -2 * u * k11,
          p1 = k11 * (u + 0.5);
        const m2 = k02 * um + 0.5 * k22,
          o2 = k02 * uo - k22,
          p2 = k02 * up + 0.5 * k22;
        const vm = 0.5 * (v * v - v),
          vo = 1 - v * v,
          vp = 0.5 * (v * v + v),
          v2 = 2 * v,
          vh = v + 0.5,
          vl = v - 0.5;
        g7[c] = m0 * vm + m1 * vl + 0.5 * m2;
        g3[c] = m0 * vo - v2 * m1 - m2;
        g6[c] = m0 * vp + m1 * vh + 0.5 * m2;
        g4[c] = o0 * vm + o1 * vl + 0.5 * o2;
        g0[c] = o0 * vo - v2 * o1 - o2;
        g2[c] = o0 * vp + o1 * vh + 0.5 * o2;
        g8[c] = p0 * vm + p1 * vl + 0.5 * p2;
        g1[c] = p0 * vo - v2 * p1 - p2;
        g5[c] = p0 * vp + p1 * vh + 0.5 * p2;
      }
      // 出口：壓力固定為自由流，速度由內側外推（直接複製分佈函數會在路面角落發散）
      const e = nx - 1 + y * nx,
        ue = Math.min(2 * U0, Math.max(0.2 * U0, ux[e - 1])),
        ve = 0.5 * uy[e - 1]; // 不允許倒灌
      ux[e] = ue;
      uy[e] = ve;
      rho[e] = 1;
      for (let i = 0; i < 9; i++) {
        const cu = 3 * (CX[i] * ue + CY[i] * ve);
        g[i][e] = W[i] * (1 + cu + 0.5 * cu * cu - 1.5 * (ue * ue + ve * ve));
      }
    }
    this.f = g;
    this.g = f;
    this.fx = Fx;
    this.fy = Fy;
    this.t++;
  }

  /** 物體後方（長度為 1.5 倍物高）的平均減速比例，0 = 無尾流、1 = 完全停滯。 */
  wakeLoss() {
    const { box, nx, ux } = this;
    if (!box) return 0;
    const h = box.y1 - box.y0 + 1,
      xe = Math.min(nx - 2, box.x1 + Math.round(1.5 * h));
    let s = 0,
      n = 0;
    for (let y = box.y0; y <= box.y1; y++)
      for (let x = box.x1 + 1; x <= xe; x++) {
        s += Math.min(1, Math.max(0, 1 - ux[x + y * nx] / U0)); // 倒流也算全失
        n++;
      }
    return n ? Math.max(0, s / n) : 0;
  }

  /** 以物體迎風高度為基準的 2D 阻力係數。 */
  cd() {
    const { box } = this;
    return box ? this.fx / (0.5 * U0 * U0 * (box.y1 - box.y0 + 1)) : 0;
  }

  /** 升力係數，向上為正。 */
  cl() {
    const { box } = this;
    return box ? -this.fy / (0.5 * U0 * U0 * (box.y1 - box.y0 + 1)) : 0;
  }

  /** 風走過整個風洞一次後才開始累計平均，避免把起步暫態算進去。 */
  get warm() {
    return Math.min(1, (this.t * U0) / this.nx);
  }
  sample() {
    if (this.warm < 1) return;
    this.avg ??= { n: 0, loss: 0, cd: 0, cl: 0 };
    const a = this.avg;
    a.n++;
    a.loss += (this.wakeLoss() - a.loss) / a.n;
    a.cd += (this.cd() - a.cd) / a.n;
    a.cl += (this.cl() - a.cl) / a.n;
  }
}
