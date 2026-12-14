import { ToolError, loadModel, saveModel, resolveSafe, relToRoot, readAccessor, NC } from '../lib/core.js';

export const ok = (obj) => ({ content: [{ type: 'text', text: JSON.stringify({ ok: true, ...obj }, null, 2) }], structuredContent: { ok: true, ...obj } });
export const fail = (e) => {
  const err = e instanceof ToolError ? { code: e.code, message: e.message, details: e.details } : { code: 'INTERNAL', message: e?.message || String(e) };
  return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err }, null, 2) }], structuredContent: { ok: false, error: err } };
};
export function def(server, name, description, shape, handler, readOnly = false) {
  server.registerTool(name, { description, inputSchema: shape, annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false } },
    async (args) => { try { return ok(await handler(args)); } catch (e) { if (!(e instanceof ToolError)) console.error(`[${name}]`, e); return fail(e); } });
}

export function nodeRef(json, ref) {
  const nodes = json.nodes || [];
  if (typeof ref === 'number') { if (ref < 0 || ref >= nodes.length) throw new ToolError('NODE_NOT_FOUND', `Node index ${ref} di luar rentang (0..${nodes.length - 1}).`); return ref; }
  const hits = nodes.map((n, i) => (n.name === ref ? i : -1)).filter(i => i >= 0);
  if (!hits.length) throw new ToolError('NODE_NOT_FOUND', `Node bernama "${ref}" tidak ditemukan.`);
  if (hits.length > 1) throw new ToolError('NODE_AMBIGUOUS', `Ada ${hits.length} node bernama "${ref}" (index ${hits.join(', ')}); pakai index.`);
  return hits[0];
}
export function byRef(arr, ref, label) {
  arr = arr || []; if (typeof ref === 'number') { if (ref < 0 || ref >= arr.length) throw new ToolError('NOT_FOUND', `${label} index ${ref} tidak ada.`); return ref; }
  const hits = arr.map((x, i) => (x.name === ref ? i : -1)).filter(i => i >= 0);
  if (!hits.length) throw new ToolError('NOT_FOUND', `${label} "${ref}" tidak ditemukan.`); if (hits.length > 1) throw new ToolError('AMBIGUOUS', `${label} "${ref}" ambigu (index ${hits.join(', ')}).`); return hits[0];
}
export const parentOf = (json, i) => (json.nodes || []).findIndex(n => (n.children || []).includes(i));
export const sceneRoots = (json) => (json.scenes?.[json.scene ?? 0]?.nodes || []);

export function validateModel(model) {
  const j = model.json; const I = []; const add = (severity, code, message, path) => I.push({ severity, code, message, path });
  const nodes = j.nodes || [], acc = j.accessors || [], bvs = j.bufferViews || [];
  bvs.forEach((b, i) => { if (b.buffer !== 0 && model.bin.length) add('error', 'BV_BUFFER', `bufferView ${i} merujuk buffer ${b.buffer}`, `bufferViews[${i}]`); if ((b.byteOffset || 0) + b.byteLength > model.bin.length) add('error', 'BV_OOB', `bufferView ${i} melewati ukuran buffer (${model.bin.length})`, `bufferViews[${i}]`); });
  const CS = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  acc.forEach((a, i) => {
    if (!CS[a.componentType] || !NC[a.type]) { add('error', 'ACC_TYPE', `accessor ${i} tipe/komponen tidak valid`, `accessors[${i}]`); return; }
    if (a.bufferView === undefined) return; const bv = bvs[a.bufferView]; if (!bv) { add('error', 'ACC_BV', `accessor ${i} bufferView ${a.bufferView} tidak ada`, `accessors[${i}]`); return; }
    const el = CS[a.componentType] * NC[a.type]; const stride = bv.byteStride || el; const need = (a.byteOffset || 0) + (a.count > 0 ? stride * (a.count - 1) + el : 0);
    if (need > bv.byteLength) add('error', 'ACC_OOB', `accessor ${i} butuh ${need} byte, bufferView hanya ${bv.byteLength}`, `accessors[${i}]`);
  });
  const parentCount = new Array(nodes.length).fill(0);
  nodes.forEach((n, i) => {
    (n.children || []).forEach(c => { if (!nodes[c]) add('error', 'NODE_CHILD', `node ${i} anak ${c} tidak ada`, `nodes[${i}]`); else parentCount[c]++; });
    if (n.mesh !== undefined && !(j.meshes || [])[n.mesh]) add('error', 'NODE_MESH', `node ${i} mesh ${n.mesh} tidak ada`, `nodes[${i}]`);
    if (n.camera !== undefined && !(j.cameras || [])[n.camera]) add('error', 'NODE_CAMERA', `node ${i} camera ${n.camera} tidak ada`, `nodes[${i}]`);
    if (n.skin !== undefined && !(j.skins || [])[n.skin]) add('error', 'NODE_SKIN', `node ${i} skin ${n.skin} tidak ada`, `nodes[${i}]`);
    if (n.matrix && (n.translation || n.rotation || n.scale)) add('warning', 'NODE_MATRIX_TRS', `node ${i} punya matrix dan TRS sekaligus`, `nodes[${i}]`);
    if (n.rotation) { const l = Math.hypot(...n.rotation); if (Math.abs(l - 1) > 1e-3) add('warning', 'QUAT_NORM', `node ${i} quaternion tidak ternormalisasi (|q|=${l.toFixed(4)})`, `nodes[${i}]`); }
  });
  parentCount.forEach((c, i) => { if (c > 1) add('error', 'NODE_MULTI_PARENT', `node ${i} punya ${c} parent`, `nodes[${i}]`); });
  (j.scenes || []).forEach((s, si) => (s.nodes || []).forEach(n => { if (!nodes[n]) add('error', 'SCENE_NODE', `scene ${si} merujuk node ${n} yang tidak ada`, `scenes[${si}]`); }));
  (j.meshes || []).forEach((m, mi) => (m.primitives || []).forEach((p, pi) => {
    const path = `meshes[${mi}].primitives[${pi}]`; const pos = p.attributes?.POSITION;
    if (pos === undefined) { add('error', 'PRIM_NO_POS', 'primitive tanpa POSITION', path); return; }
    for (const [k, v] of Object.entries(p.attributes)) { if (!acc[v]) add('error', 'PRIM_ATTR', `atribut ${k} merujuk accessor ${v} yang tidak ada`, path); else if (acc[v].count !== acc[pos]?.count) add('error', 'PRIM_COUNT', `atribut ${k} count ${acc[v].count} ≠ POSITION ${acc[pos]?.count}`, path); }
    if (p.material !== undefined && !(j.materials || [])[p.material]) add('error', 'PRIM_MAT', `material ${p.material} tidak ada`, path);
    if (p.indices !== undefined) { const a = acc[p.indices]; if (!a) add('error', 'PRIM_IDX', `indices accessor ${p.indices} tidak ada`, path); else { try { const r = readAccessor(model, p.indices); let mx = -1; for (const v of r.data) if (v > mx) mx = v; if (mx >= (acc[pos]?.count ?? 0)) add('error', 'PRIM_IDX_RANGE', `indeks maksimum ${mx} ≥ jumlah vertex ${acc[pos]?.count}`, path); if ((p.mode ?? 4) === 4 && a.count % 3) add('warning', 'PRIM_TRI', 'jumlah indeks bukan kelipatan 3', path); } catch (e) { add('error', 'PRIM_IDX_READ', e.message, path); } } }
  }));
  (j.animations || []).forEach((an, ai) => (an.channels || []).forEach((c, ci) => {
    const s = an.samplers?.[c.sampler]; const path = `animations[${ai}].channels[${ci}]`;
    if (!s) { add('error', 'ANIM_SAMPLER', `sampler ${c.sampler} tidak ada`, path); return; }
    if (c.target?.node !== undefined && !nodes[c.target.node]) add('error', 'ANIM_NODE', `target node ${c.target.node} tidak ada`, path);
    const i = acc[s.input], o = acc[s.output]; if (!i || !o) { add('error', 'ANIM_ACC', 'accessor input/output tidak ada', path); return; }
    const exp = s.interpolation === 'CUBICSPLINE' ? i.count * 3 : i.count; if (o.count !== exp) add('error', 'ANIM_COUNT', `output count ${o.count} ≠ yang diharapkan ${exp}`, path);
  }));
  const tex = (j.textures || []); (j.materials || []).forEach((m, mi) => { const t = [m.pbrMetallicRoughness?.baseColorTexture, m.pbrMetallicRoughness?.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture, m.emissiveTexture]; t.forEach(x => { if (x && !tex[x.index]) add('error', 'MAT_TEX', `material ${mi} merujuk texture ${x.index} yang tidak ada`, `materials[${mi}]`); }); });
  return I;
}
export const countErrors = (issues) => issues.filter(i => i.severity === 'error').length;

export async function readModelAt(p) { const abs = resolveSafe(p); const model = await loadModel(abs); return { abs, model }; }
// Ubah model dengan aman: backup otomatis, tolak simpan bila mutasi menambah error validasi.
export async function mutate(p, fn) {
  const { abs, model } = await readModelAt(p); const before = countErrors(validateModel(model));
  const result = await fn(model, abs); const issues = validateModel(model);
  if (countErrors(issues) > before) throw new ToolError('VALIDATION_FAILED', 'Perubahan dibatalkan: akan menghasilkan model tidak valid. File asli tidak diubah.', issues.filter(i => i.severity === 'error').slice(0, 10));
  const backup = await saveModel(abs, model, { backup: true });
  return { ...result, file: relToRoot(abs), backup: backup?.backup ?? null, validation: { errors: countErrors(issues), warnings: issues.length - countErrors(issues) } };
}

// ---- matematika tambahan ----
export function matToQuat(m) { // m: 3 kolom rotasi ternormalisasi (kolom-mayor, 16 elemen)
  const [m00, m10, m20, , m01, m11, m21, , m02, m12, m22] = m; const tr = m00 + m11 + m22; let x, y, z, w;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; w = s / 4; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; w = (m21 - m12) / s; x = s / 4; y = (m01 + m10) / s; z = (m02 + m20) / s; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; w = (m02 - m20) / s; x = (m01 + m10) / s; y = s / 4; z = (m12 + m21) / s; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = s / 4; }
  const l = Math.hypot(x, y, z, w) || 1; return [x / l, y / l, z / l, w / l];
}
export function decompose(m) {
  const sx = Math.hypot(m[0], m[1], m[2]), sy = Math.hypot(m[4], m[5], m[6]), sz = Math.hypot(m[8], m[9], m[10]);
  const r = [m[0] / sx, m[1] / sx, m[2] / sx, 0, m[4] / sy, m[5] / sy, m[6] / sy, 0, m[8] / sz, m[9] / sz, m[10] / sz, 0, 0, 0, 0, 1];
  return { translation: [m[12], m[13], m[14]], rotation: matToQuat(r), scale: [sx, sy, sz] };
}
export function lookAtQuat(eye, target, up = [0, 1, 0]) { // kamera/lampu menghadap -Z lokal
  const sub = (a, b) => a.map((v, i) => v - b[i]); const norm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const z = norm(sub(eye, target)); if (Math.hypot(...z) === 0) throw new ToolError('BAD_ARGS', 'eye dan target sama.');
  let x = cross(up, z); if (Math.hypot(...x) < 1e-8) x = cross([0, 0, 1], z); x = norm(x); const y = cross(z, x);
  return matToQuat([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, 0, 0, 0, 1]);
}
