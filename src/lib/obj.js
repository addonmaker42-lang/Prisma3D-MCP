// Parser OBJ/MTL sederhana + konversi OBJ <-> glTF (model internal).
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ToolError, newModel, addAccessor, readAccessor, worldMatrices } from './core.js';

export function parseObj(text) {
  const v = [], vt = [], vn = []; const groups = []; let cur = null; let mtllib = []; let name = 'object'; let mat = null;
  const open = () => { cur = { name, material: mat, verts: [], idx: [], map: new Map() }; groups.push(cur); };
  const lines = text.split(/\r?\n/);
  for (let ln = 0; ln < lines.length; ln++) {
    const l = lines[ln].trim(); if (!l || l[0] === '#') continue; const t = l.split(/\s+/); const k = t[0];
    if (k === 'v') v.push([+t[1], +t[2], +t[3]]);
    else if (k === 'vt') vt.push([+t[1], +(t[2] ?? 0)]);
    else if (k === 'vn') vn.push([+t[1], +t[2], +t[3]]);
    else if (k === 'o' || k === 'g') { name = t.slice(1).join(' ') || name; cur = null; }
    else if (k === 'usemtl') { mat = t.slice(1).join(' '); cur = null; }
    else if (k === 'mtllib') mtllib.push(t.slice(1).join(' '));
    else if (k === 'f') {
      if (t.length < 4) continue; if (!cur) open();
      const ids = t.slice(1).map(tok => {
        const key = tok; if (cur.map.has(key)) return cur.map.get(key);
        const [a, b, c] = tok.split('/'); const fix = (s, arr) => { if (!s) return -1; const n = parseInt(s, 10); const i = n < 0 ? arr.length + n : n - 1; if (i < 0 || i >= arr.length) throw new ToolError('OBJ_BAD_INDEX', `Indeks OBJ di luar rentang pada baris ${ln + 1}.`); return i; };
        const vi = fix(a, v), ti = fix(b, vt), ni = fix(c, vn);
        cur.verts.push({ p: v[vi], t: ti >= 0 ? vt[ti] : null, n: ni >= 0 ? vn[ni] : null }); const id = cur.verts.length - 1; cur.map.set(key, id); return id;
      });
      for (let i = 1; i < ids.length - 1; i++) cur.idx.push(ids[0], ids[i], ids[i + 1]);
    }
  }
  return { groups: groups.filter(g => g.idx.length), mtllib, counts: { v: v.length, vt: vt.length, vn: vn.length } };
}

export function parseMtl(text) {
  const mats = {}; let c = null;
  for (const raw of text.split(/\r?\n/)) { const t = raw.trim().split(/\s+/); if (t[0] === 'newmtl') c = mats[t.slice(1).join(' ')] = {}; else if (c && t[0] === 'Kd') c.kd = [+t[1], +t[2], +t[3]]; else if (c && t[0] === 'd') c.d = +t[1]; else if (c && t[0] === 'map_Kd') c.mapKd = t.slice(1).join(' '); }
  return mats;
}

export async function objToModel(abs) {
  const parsed = parseObj(await fsp.readFile(abs, 'utf8'));
  if (!parsed.groups.length) throw new ToolError('OBJ_EMPTY', 'OBJ tidak berisi face yang bisa dibaca.');
  let mtl = {}; const warnings = [];
  for (const f of parsed.mtllib) { try { Object.assign(mtl, parseMtl(await fsp.readFile(path.resolve(path.dirname(abs), f), 'utf8'))); } catch { warnings.push(`mtllib "${f}" tidak bisa dibaca; memakai material default.`); } }
  const m = newModel(); const j = m.json; const matIdx = new Map();
  for (const g of parsed.groups) {
    const P = new Float32Array(g.verts.length * 3), N = new Float32Array(g.verts.length * 3), U = new Float32Array(g.verts.length * 2);
    const hasN = g.verts.every(x => x.n), hasT = g.verts.every(x => x.t);
    g.verts.forEach((x, i) => { P.set(x.p, i * 3); if (hasN) N.set(x.n, i * 3); if (hasT) U.set([x.t[0], 1 - x.t[1]], i * 2); });
    if (!hasN) { const idx = g.idx; for (let i = 0; i < idx.length; i += 3) { const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]]; const ax = P[b * 3] - P[a * 3], ay = P[b * 3 + 1] - P[a * 3 + 1], az = P[b * 3 + 2] - P[a * 3 + 2], bx = P[c * 3] - P[a * 3], by = P[c * 3 + 1] - P[a * 3 + 1], bz = P[c * 3 + 2] - P[a * 3 + 2]; let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l; for (const q of [a, b, c]) N.set([nx, ny, nz], q * 3); } warnings.push(`Grup "${g.name}": normal dihitung flat (OBJ tidak punya vn).`); }
    const attrs = { POSITION: addAccessor(m, P, 5126, 'VEC3', true, 34962), NORMAL: addAccessor(m, N, 5126, 'VEC3', false, 34962) };
    if (hasT) attrs.TEXCOORD_0 = addAccessor(m, U, 5126, 'VEC2', false, 34962);
    const prim = { attributes: attrs, indices: addAccessor(m, new Uint32Array(g.idx), 5125, 'SCALAR', false, 34963), mode: 4 };
    if (g.material) {
      if (!matIdx.has(g.material)) { const d = mtl[g.material] || {}; (j.materials ||= []).push({ name: g.material, pbrMetallicRoughness: { baseColorFactor: [...(d.kd || [.8, .8, .8]), d.d ?? 1], metallicFactor: 0, roughnessFactor: 1 } }); matIdx.set(g.material, j.materials.length - 1); if (d.mapKd) warnings.push(`Material "${g.material}" memakai tekstur "${d.mapKd}" yang tidak ikut dikonversi.`); }
      prim.material = matIdx.get(g.material);
    }
    (j.meshes ||= []).push({ name: g.name, primitives: [prim] });
    j.nodes.push({ name: g.name, mesh: j.meshes.length - 1 }); j.scenes[0].nodes.push(j.nodes.length - 1);
  }
  m.warnings = warnings; return m;
}

export function modelToObj(model, baseName) {
  const j = model.json; const { world } = worldMatrices(j); let out = `# exported by prisma3d-mcp\nmtllib ${baseName}.mtl\n`; let vo = 1, to = 1, no = 1; const used = new Map(); const warnings = []; let tris = 0;
  const tp = (M, p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]];
  const tn = (M, p) => { const x = M[0] * p[0] + M[4] * p[1] + M[8] * p[2], y = M[1] * p[0] + M[5] * p[1] + M[9] * p[2], z = M[2] * p[0] + M[6] * p[1] + M[10] * p[2]; const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  (j.nodes || []).forEach((node, ni) => {
    if (node.mesh === undefined) return; const M = world[ni];
    j.meshes[node.mesh].primitives.forEach((pr, pi) => {
      if ((pr.mode ?? 4) !== 4) { warnings.push(`Node "${node.name || ni}" primitive ${pi}: mode ${pr.mode} dilewati (hanya TRIANGLES).`); return; }
      const P = readAccessor(model, pr.attributes.POSITION); const N = pr.attributes.NORMAL !== undefined ? readAccessor(model, pr.attributes.NORMAL) : null; const T = pr.attributes.TEXCOORD_0 !== undefined ? readAccessor(model, pr.attributes.TEXCOORD_0) : null;
      const idx = pr.indices !== undefined ? Array.from(readAccessor(model, pr.indices).data) : Array.from({ length: P.count }, (_, i) => i);
      const mname = pr.material !== undefined ? (j.materials[pr.material].name || `material_${pr.material}`) : 'default'; used.set(mname, pr.material);
      out += `o ${(node.name || `node_${ni}`).replace(/\s+/g, '_')}${j.meshes[node.mesh].primitives.length > 1 ? '_' + pi : ''}\nusemtl ${mname.replace(/\s+/g, '_')}\n`;
      for (let i = 0; i < P.count; i++) out += `v ${tp(M, P.data.subarray(i * 3, i * 3 + 3)).map(x => +x.toFixed(6)).join(' ')}\n`;
      if (T) for (let i = 0; i < T.count; i++) out += `vt ${+T.data[i * 2].toFixed(6)} ${+(1 - T.data[i * 2 + 1]).toFixed(6)}\n`;
      if (N) for (let i = 0; i < N.count; i++) out += `vn ${tn(M, N.data.subarray(i * 3, i * 3 + 3)).map(x => +x.toFixed(6)).join(' ')}\n`;
      for (let i = 0; i + 2 < idx.length; i += 3) { out += 'f ' + [0, 1, 2].map(k => { const a = idx[i + k]; const s = [vo + a, T ? to + a : '', N ? no + a : '']; return N ? (T ? `${s[0]}/${s[1]}/${s[2]}` : `${s[0]}//${s[2]}`) : (T ? `${s[0]}/${s[1]}` : `${s[0]}`); }).join(' ') + '\n'; tris++; }
      vo += P.count; if (T) to += T.count; if (N) no += N.count;
    });
  });
  let mtl = '# exported by prisma3d-mcp\n';
  for (const [name, idx] of used) { const mm = idx !== undefined ? j.materials[idx] : null; const c = mm?.pbrMetallicRoughness?.baseColorFactor || [.8, .8, .8, 1]; mtl += `newmtl ${name.replace(/\s+/g, '_')}\nKd ${c[0].toFixed(4)} ${c[1].toFixed(4)} ${c[2].toFixed(4)}\nd ${(c[3] ?? 1).toFixed(4)}\n`; if (mm?.pbrMetallicRoughness?.baseColorTexture) warnings.push(`Tekstur material "${name}" tidak diekspor ke OBJ/MTL.`); }
  return { obj: out, mtl, warnings, triangles: tris };
}
