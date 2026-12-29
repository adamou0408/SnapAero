/**
 * D3Q19 格子波茲曼法，正則化碰撞（二階應力加遞迴三階項）與 Smagorinsky 亂流模型；
 * 溫度用同一格點上的有限體積法傳輸（van Leer 限制器，不會產生新的極值）。
 * 參考：Jacob, Malaspinas & Sagaut (2018) 的 D3Q19 三階 Hermite 展開。
 */
export const URBAN_WGSL = /* wgsl */ `
struct Params {
  size: vec3u, cells: u32,
  dir: vec2f, uRef: f32, z0: f32,      // uRef：離地 10 公尺的格子風速；z0 < 0 表示均勻風
  dx: f32, tau0: f32, smag: f32, buoy: f32,
  air: f32, heat: f32, eddy: f32, freeU: f32,
};
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> kind: array<u32>;
@group(0) @binding(2) var<storage, read> fIn: array<f32>;
@group(0) @binding(3) var<storage, read_write> fOut: array<f32>;
@group(0) @binding(4) var<storage, read_write> macro_: array<vec4f>; // 速度與密度（格子單位）
@group(0) @binding(5) var<storage, read> tIn: array<f32>;
@group(0) @binding(6) var<storage, read_write> tOut: array<f32>;
@group(0) @binding(7) var<storage, read> warm: array<vec2f>;         // 接觸的受熱面數、平均表面溫度

const FLUID = 0u; const SOLID = 1u; const FAR = 2u; // 3–6：出風口，內側在 -x +x -z +z
const C = array<vec3i, 19>(
  vec3i(0,0,0), vec3i(1,0,0), vec3i(-1,0,0), vec3i(0,1,0), vec3i(0,-1,0), vec3i(0,0,1), vec3i(0,0,-1),
  vec3i(1,1,0), vec3i(-1,-1,0), vec3i(1,-1,0), vec3i(-1,1,0), vec3i(1,0,1), vec3i(-1,0,-1),
  vec3i(1,0,-1), vec3i(-1,0,1), vec3i(0,1,1), vec3i(0,-1,-1), vec3i(0,1,-1), vec3i(0,-1,1));
const OPP = array<u32, 19>(0,2,1,4,3,6,5,8,7,10,9,12,11,14,13,16,15,18,17);
// 上下鏡射後的方向，用於地面滑移
const FLIP = array<u32, 19>(0,1,2,4,3,5,6,9,10,7,8,11,12,13,14,18,17,16,15);
fn weight(i: u32) -> f32 { if (i == 0u) { return 1.0/3.0; } if (i < 7u) { return 1.0/18.0; } return 1.0/36.0; }

fn at(p: vec3u) -> u32 { return p.x + P.size.x * (p.y + P.size.y * p.z); }
fn wind(j: u32) -> vec3f {
  let y = (f32(j) + 0.5) * P.dx;
  var s = P.uRef;
  if (P.z0 > 0.0) { s = s * log(y / P.z0 + 1.0) / log(10.0 / P.z0 + 1.0); }
  return vec3f(P.dir.x * s, 0.0, P.dir.y * s);
}

// 三階 Hermite 展開：a = 二階係數 (xx yy zz)、b = (xy xz yz)、t = 三階係數 (xxy xxz xyy yyz xzz yzz)
fn expand(i: u32, rho: f32, j: vec3f, a: vec3f, b: vec3f, t1: vec3f, t2: vec3f) -> f32 {
  let c = vec3f(C[i]);
  let q = c * c - 1.0/3.0;
  let second = dot(q, a) + 2.0 * (c.x*c.y*b.x + c.x*c.z*b.y + c.y*c.z*b.z);
  let hxxy = q.x*c.y; let hxxz = q.x*c.z; let hxyy = c.x*q.y; let hyyz = q.y*c.z; let hxzz = c.x*q.z; let hyzz = c.y*q.z;
  let third = 3.0*(hxxy+hyzz)*(t1.x+t2.z) + (hxxy-hyzz)*(t1.x-t2.z)
            + 3.0*(hxzz+hxyy)*(t2.y+t1.z) + (hxzz-hxyy)*(t2.y-t1.z)
            + 3.0*(hyyz+hxxz)*(t2.x+t1.y) + (hyyz-hxxz)*(t2.x-t1.y);
  return weight(i) * (rho + 3.0*dot(c, j) + 4.5*second + 4.5*third);
}
fn equilibrium(i: u32, rho: f32, u: vec3f) -> f32 {
  return expand(i, rho, rho*u, rho*u*u, rho*vec3f(u.x*u.y, u.x*u.z, u.y*u.z),
    rho*vec3f(u.x*u.x*u.y, u.x*u.x*u.z, u.x*u.y*u.y), rho*vec3f(u.y*u.y*u.z, u.x*u.z*u.z, u.y*u.z*u.z));
}

@compute @workgroup_size(4, 4, 4)
fn init(@builtin(global_invocation_id) p: vec3u) {
  if (any(p >= P.size)) { return; }
  let c = at(p);
  var u = wind(p.y);
  if (kind[c] == SOLID) { u = vec3f(0.0); }
  for (var i = 0u; i < 19u; i++) { fOut[i * P.cells + c] = equilibrium(i, 1.0, u); }
  macro_[c] = vec4f(u, 1.0);
  tOut[c] = P.air;
}

@compute @workgroup_size(4, 4, 4)
fn flow(@builtin(global_invocation_id) p: vec3u) {
  if (any(p >= P.size)) { return; }
  let c = at(p);
  let k = kind[c];
  if (k == SOLID) { return; }
  if (k >= FAR) {
    var u = wind(p.y);
    if (k > FAR) {
      // 出風口：速度由內側外推，不允許倒灌
      var n = vec3i(0);
      if (k == 3u) { n.x = 1; } else if (k == 4u) { n.x = -1; } else if (k == 5u) { n.z = 1; } else { n.z = -1; }
      let s = at(vec3u(vec3i(p) - n));
      var rho = 0.0; var j = vec3f(0.0);
      for (var i = 0u; i < 19u; i++) { let v = fIn[i * P.cells + s]; rho += v; j += v * vec3f(C[i]); }
      let e = vec3f(n);
      var v = j / rho;
      if (kind[s] == SOLID) { v = vec3f(0.0); }
      let out = clamp(dot(v, e), 0.2 * dot(u, e), 2.0 * dot(u, e));
      u = clamp(v - dot(v, e) * e, vec3f(-0.1), vec3f(0.1)) + out * e;
    }
    for (var i = 0u; i < 19u; i++) { fOut[i * P.cells + c] = equilibrium(i, 1.0, u); }
    macro_[c] = vec4f(u, 1.0);
    return;
  }

  var f: array<f32, 19>;
  var rho = 0.0; var j = vec3f(0.0);
  let drag = min(0.5, 0.0225 * length(macro_[c].xyz)); // 地面粗糙造成的動量損失
  for (var i = 0u; i < 19u; i++) {
    let s = vec3i(p) - C[i];
    var v: f32;
    if (s.y < 0) {
      v = mix(fIn[FLIP[i] * P.cells + c], fIn[OPP[i] * P.cells + c], drag);
    } else {
      let q = at(vec3u(s));
      if (kind[q] == SOLID) { v = fIn[OPP[i] * P.cells + c]; } else { v = fIn[i * P.cells + q]; }
    }
    f[i] = v; rho += v; j += v * vec3f(C[i]);
  }
  let u = j / rho;
  // 非平衡應力（去掉體積分量，順便吸收壓力波）
  var a = vec3f(-rho / 3.0) - rho*u*u;
  var b = -rho * vec3f(u.x*u.y, u.x*u.z, u.y*u.z);
  for (var i = 1u; i < 19u; i++) {
    let d = vec3f(C[i]);
    a += f[i] * d * d;
    b += f[i] * vec3f(d.x*d.y, d.x*d.z, d.y*d.z);
  }
  a -= (a.x + a.y + a.z) / 3.0;
  let pi = sqrt(dot(a, a) + 2.0 * dot(b, b));
  let keep = 1.0 - 2.0 / (P.tau0 + sqrt(P.tau0 * P.tau0 + P.smag * pi / rho));
  a *= keep; b *= keep;
  // 熱浮力直接加到平衡速度
  var w = u; w.y += P.buoy * (tIn[c] - P.air);
  let A = a + rho*w*w;
  let B = b + rho*vec3f(w.x*w.y, w.x*w.z, w.y*w.z);
  let t1 = vec3f(2.0*w.x*b.x + w.y*a.x, 2.0*w.x*b.y + w.z*a.x, 2.0*w.y*b.x + w.x*a.y) + rho*vec3f(w.x*w.x*w.y, w.x*w.x*w.z, w.x*w.y*w.y);
  let t2 = vec3f(2.0*w.y*b.z + w.z*a.y, 2.0*w.z*b.y + w.x*a.z, 2.0*w.z*b.z + w.y*a.z) + rho*vec3f(w.y*w.y*w.z, w.x*w.z*w.z, w.y*w.z*w.z);
  for (var i = 0u; i < 19u; i++) { fOut[i * P.cells + c] = expand(i, rho, rho*w, A, B, t1, t2); }
  macro_[c] = vec4f(w, rho);
}

fn temp(p: vec3i, own: f32) -> f32 {
  if (p.y < 0) { return own; }
  if (any(p >= vec3i(P.size)) || p.x < 0 || p.z < 0) { return P.air; }
  let c = at(vec3u(p));
  if (kind[c] == SOLID) { return own; }
  return tIn[c];
}
fn limited(up: f32, mid: f32, down: f32) -> f32 { // van Leer
  let a = mid - up; let b = down - mid;
  if (a * b <= 0.0) { return 0.0; }
  return 2.0 * a * b / (a + b);
}

@compute @workgroup_size(4, 4, 4)
fn heat(@builtin(global_invocation_id) p: vec3u) {
  if (any(p >= P.size)) { return; }
  let c = at(p);
  let k = kind[c];
  let T = tIn[c];
  if (k == SOLID || k == FAR) { tOut[c] = P.air; return; }
  if (k > FAR) {
    var n = vec3i(0);
    if (k == 3u) { n.x = 1; } else if (k == 4u) { n.x = -1; } else if (k == 5u) { n.z = 1; } else { n.z = -1; }
    tOut[c] = temp(vec3i(p) - n, P.air); return;
  }
  let me = macro_[c].xyz;
  var next = T;
  let y = (f32(p.y) + 0.5) * P.dx;
  for (var ax = 0u; ax < 3u; ax++) {
    for (var side = -1; side <= 1; side += 2) {
      var n = vec3i(0); n[ax] = side;
      let q = vec3i(p) + n;
      if (q.y < 0) { continue; }
      let o = at(vec3u(q));
      if (kind[o] == SOLID) { continue; }
      let To = tIn[o];
      let flux = 0.5 * (me[ax] + macro_[o][ax]) * f32(side); // 向外為正
      var face: f32;
      if (flux > 0.0) { face = T + 0.5 * (1.0 - flux) * limited(temp(vec3i(p) - n, T), T, To); }
      else { face = To + 0.5 * (1.0 + flux) * limited(temp(q + n, To), To, T); }
      // 減去 T 是平流形式：速度場的微小散度不會變成假熱源
      next -= flux * (face - T);
      var h = y; if (ax == 1u) { h += 0.5 * f32(side) * P.dx; }
      next += min(0.12, P.eddy * min(15.0, h)) * (To - T);
    }
  }
  let s = warm[c];
  if (s.x > 0.0) { next += (s.y - next) * (1.0 - exp(-s.x * P.heat * (length(me.xz) + P.freeU))); }
  tOut[c] = next;
}
`;
