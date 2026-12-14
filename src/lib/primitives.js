// Generator primitif sederhana: { positions, normals, uvs, indices } (Float32Array / Uint32Array)
const pack = (P, N, U, I) => ({ positions: new Float32Array(P), normals: new Float32Array(N), uvs: new Float32Array(U), indices: new Uint32Array(I) });

export function cube([sx, sy, sz] = [1, 1, 1]) {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2; const P = [], N = [], U = [], I = [];
  const faces = [
    [[0, 0, 1], [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]],
    [[0, 0, -1], [hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]],
    [[1, 0, 0], [hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]],
    [[-1, 0, 0], [-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]],
    [[0, 1, 0], [-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]],
    [[0, -1, 0], [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]],
  ];
  const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
  faces.forEach((f, fi) => { const b = fi * 4; for (let k = 0; k < 4; k++) { P.push(...f[k + 1]); N.push(...f[0]); U.push(...uv[k]); } I.push(b, b + 1, b + 2, b, b + 2, b + 3); });
  return pack(P, N, U, I);
}
export function plane([sx, , sz] = [1, 0, 1]) {
  const hx = sx / 2, hz = sz / 2;
  return pack([-hx, 0, hz, hx, 0, hz, hx, 0, -hz, -hx, 0, -hz], [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], [0, 1, 2, 0, 2, 3]);
}
export function sphere([sx, sy, sz] = [1, 1, 1], seg = 24) {
  const P = [], N = [], U = [], I = []; const rings = Math.max(4, seg / 2 | 0);
  for (let r = 0; r <= rings; r++) { const v = r / rings, th = v * Math.PI; for (let s = 0; s <= seg; s++) { const u = s / seg, ph = u * 2 * Math.PI; const x = Math.cos(ph) * Math.sin(th), y = Math.cos(th), z = Math.sin(ph) * Math.sin(th); P.push(x * sx / 2, y * sy / 2, z * sz / 2); const n = [x / sx, y / sy, z / sz]; const l = Math.hypot(...n) || 1; N.push(n[0] / l, n[1] / l, n[2] / l); U.push(u, 1 - v); } }
  for (let r = 0; r < rings; r++) for (let s = 0; s < seg; s++) { const a = r * (seg + 1) + s, b = a + seg + 1; I.push(a, a + 1, b, a + 1, b + 1, b); }
  return pack(P, N, U, I);
}
export function cylinder([sx, sy, sz] = [1, 1, 1], seg = 24) {
  const P = [], N = [], U = [], I = []; const hy = sy / 2;
  for (let s = 0; s <= seg; s++) { const u = s / seg, a = u * 2 * Math.PI, c = Math.cos(a), si = Math.sin(a); for (const y of [-hy, hy]) { P.push(c * sx / 2, y, si * sz / 2); N.push(c, 0, si); U.push(u, y > 0 ? 1 : 0); } }
  for (let s = 0; s < seg; s++) { const a = s * 2; I.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  for (const top of [false, true]) {
    const y = top ? hy : -hy, ny = top ? 1 : -1, c0 = P.length / 3; P.push(0, y, 0); N.push(0, ny, 0); U.push(.5, .5);
    for (let s = 0; s <= seg; s++) { const a = s / seg * 2 * Math.PI; P.push(Math.cos(a) * sx / 2, y, Math.sin(a) * sz / 2); N.push(0, ny, 0); U.push(.5 + Math.cos(a) / 2, .5 + Math.sin(a) / 2); }
    for (let s = 0; s < seg; s++) top ? I.push(c0, c0 + s + 2, c0 + s + 1) : I.push(c0, c0 + s + 1, c0 + s + 2);
  }
  return pack(P, N, U, I);
}
export const PRIMITIVES = { cube, plane, sphere, cylinder };
