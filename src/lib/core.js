// Inti: path aman, backup, baca/tulis model glTF/GLB, util accessor.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROOT = path.resolve(process.env.PRISMA3D_ROOT || path.join(os.homedir(), 'prisma3d-workspace'));

export class ToolError extends Error {
  constructor(code, message, details) { super(message); this.code = code; this.details = details; }
}

export function resolveSafe(p) {
  if (!p || typeof p !== 'string') throw new ToolError('BAD_PATH', 'Path kosong atau bukan string.');
  const abs = path.resolve(ROOT, p);
  const rel = path.relative(ROOT, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new ToolError('PATH_OUTSIDE_ROOT', `Path di luar folder kerja (${ROOT}). Atur PRISMA3D_ROOT bila perlu.`);
  }
  return abs;
}
export const relToRoot = (abs) => path.relative(ROOT, abs) || '.';

export async function ensureRoot() { await fsp.mkdir(ROOT, { recursive: true }); await fsp.mkdir(path.join(ROOT, '.backups'), { recursive: true }); }

export async function sha256(abs) {
  const h = crypto.createHash('sha256');
  await new Promise((res, rej) => fs.createReadStream(abs).on('data', d => h.update(d)).on('end', res).on('error', rej));
  return h.digest('hex');
}

export async function backupFile(abs) {
  await ensureRoot();
  const st = await fsp.stat(abs).catch(() => null);
  if (!st || !st.isFile()) throw new ToolError('NOT_FOUND', `File tidak ditemukan: ${relToRoot(abs)}`);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(ROOT, '.backups', `${path.basename(abs)}.${stamp}.bak`);
  await fsp.copyFile(abs, dest, fs.constants.COPYFILE_EXCL);
  const [a, b] = await Promise.all([sha256(abs), sha256(dest)]);
  if (a !== b) { await fsp.rm(dest, { force: true }); throw new ToolError('BACKUP_VERIFY_FAILED', 'Checksum backup tidak cocok; backup dibatalkan.'); }
  return { backup: relToRoot(dest), sha256: a, bytes: st.size };
}

export async function atomicWrite(abs, data) {
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}-${Date.now()}`;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, abs);
}

// ---------- glTF / GLB ----------
const CT = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
export { NC };

export function parseGlb(buf) {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new ToolError('NOT_GLB', 'Bukan file GLB (magic "glTF" tidak ditemukan).');
  const version = buf.readUInt32LE(4); const total = buf.readUInt32LE(8);
  if (version !== 2) throw new ToolError('GLB_VERSION', `Versi GLB ${version} tidak didukung (hanya 2).`);
  if (total > buf.length) throw new ToolError('GLB_TRUNCATED', `Header menyatakan ${total} byte tetapi file hanya ${buf.length} byte.`);
  let off = 12, json = null, bin = null;
  while (off + 8 <= total) {
    const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a && !json) json = JSON.parse(data.toString('utf8'));
    else if (type === 0x004e4942 && !bin) bin = Buffer.from(data);
    off += 8 + len;
  }
  if (!json) throw new ToolError('GLB_NO_JSON', 'Chunk JSON tidak ditemukan di GLB.');
  return { json, bin: bin || Buffer.alloc(0) };
}

export function buildGlb(json, bin) {
  const pad = (b, fill) => { const r = (4 - (b.length % 4)) % 4; return r ? Buffer.concat([b, Buffer.alloc(r, fill)]) : b; };
  const j = pad(Buffer.from(JSON.stringify(json), 'utf8'), 0x20);
  const b = pad(bin, 0);
  const total = 12 + 8 + j.length + (b.length ? 8 + b.length : 0);
  const out = Buffer.alloc(total); let o = 0;
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(total, 8); o = 12;
  out.writeUInt32LE(j.length, o); out.writeUInt32LE(0x4e4f534a, o + 4); j.copy(out, o + 8); o += 8 + j.length;
  if (b.length) { out.writeUInt32LE(b.length, o); out.writeUInt32LE(0x004e4942, o + 4); b.copy(out, o + 8); }
  return out;
}

async function loadUri(uri, baseDir) {
  const m = /^data:[^,]*?(;base64)?,(.*)$/s.exec(uri);
  if (m) return m[1] ? Buffer.from(m[2], 'base64') : Buffer.from(decodeURIComponent(m[2]));
  const abs = path.resolve(baseDir, decodeURIComponent(uri));
  const rel = path.relative(ROOT, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new ToolError('PATH_OUTSIDE_ROOT', `Buffer eksternal di luar folder kerja: ${uri}`);
  return fsp.readFile(abs);
}

// Muat model; semua buffer digabung menjadi satu bin (buffer 0) agar mudah diubah.
export async function loadModel(abs) {
  const st = await fsp.stat(abs).catch(() => null);
  if (!st || !st.isFile()) throw new ToolError('NOT_FOUND', `File tidak ditemukan: ${relToRoot(abs)}`);
  const ext = path.extname(abs).toLowerCase();
  const raw = await fsp.readFile(abs);
  let json, bin;
  if (ext === '.glb') ({ json, bin } = parseGlb(raw));
  else if (ext === '.gltf') {
    try { json = JSON.parse(raw.toString('utf8')); } catch (e) { throw new ToolError('BAD_GLTF_JSON', `JSON glTF tidak valid: ${e.message}`); }
    bin = null;
  } else throw new ToolError('BAD_EXT', `Ekstensi ${ext} bukan .glb/.gltf.`);
  if (!json.asset || String(json.asset.version).split('.')[0] !== '2') throw new ToolError('GLTF_VERSION', 'asset.version bukan 2.x.');
  const model = { json, bin: bin || Buffer.alloc(0), sourceExt: ext, warnings: [] };
  if (ext === '.gltf' || (json.buffers && json.buffers.length > 1)) await mergeBuffers(model, ext === '.gltf' ? raw : null, path.dirname(abs));
  return model;
}

async function mergeBuffers(model, _raw, baseDir) {
  const { json } = model; const parts = []; const offs = []; let total = 0;
  const first = model.bin;
  for (let i = 0; i < (json.buffers || []).length; i++) {
    const b = json.buffers[i];
    let data;
    if (b.uri) data = await loadUri(b.uri, baseDir);
    else if (i === 0 && first.length) data = first;
    else data = Buffer.alloc(b.byteLength || 0);
    const padLen = (4 - (data.length % 4)) % 4;
    offs.push(total); parts.push(data, Buffer.alloc(padLen)); total += data.length + padLen;
  }
  for (const bv of json.bufferViews || []) { bv.byteOffset = (bv.byteOffset || 0) + (offs[bv.buffer] || 0); bv.buffer = 0; }
  model.bin = Buffer.concat(parts);
  json.buffers = model.bin.length ? [{ byteLength: model.bin.length }] : [];
}

export async function saveModel(abs, model, { backup = true } = {}) {
  const ext = path.extname(abs).toLowerCase();
  if (!['.glb', '.gltf'].includes(ext)) throw new ToolError('BAD_EXT', 'Output harus .glb atau .gltf.');
  let backupInfo = null;
  if (backup && fs.existsSync(abs)) backupInfo = await backupFile(abs);
  const json = model.json;
  json.asset = { ...(json.asset || {}), version: '2.0', generator: 'prisma3d-mcp 0.1.0' };
  if (model.bin.length) json.buffers = [{ byteLength: model.bin.length }]; else delete json.buffers;
  if (ext === '.glb') { delete json.buffers?.[0]?.uri; await atomicWrite(abs, buildGlb(json, model.bin)); }
  else {
    if (model.bin.length) json.buffers = [{ byteLength: model.bin.length, uri: 'data:application/octet-stream;base64,' + model.bin.toString('base64') }];
    await atomicWrite(abs, JSON.stringify(json, null, 2));
  }
  return backupInfo;
}

export function newModel() {
  return { json: { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }], nodes: [] }, bin: Buffer.alloc(0), sourceExt: '.glb', warnings: [] };
}

export function addBufferView(model, data, target) {
  const pad = (4 - (model.bin.length % 4)) % 4;
  const start = model.bin.length + pad;
  model.bin = Buffer.concat([model.bin, Buffer.alloc(pad), Buffer.from(data.buffer ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : data)]);
  const j = model.json; (j.bufferViews ||= []);
  const bv = { buffer: 0, byteOffset: start, byteLength: data.byteLength ?? data.length };
  if (target) bv.target = target;
  j.bufferViews.push(bv); return j.bufferViews.length - 1;
}
export function addAccessor(model, typed, componentType, type, withMinMax, target) {
  const bv = addBufferView(model, typed, target);
  const n = NC[type]; const acc = { bufferView: bv, componentType, count: typed.length / n, type };
  if (withMinMax) { const mn = Array(n).fill(Infinity), mx = Array(n).fill(-Infinity); for (let i = 0; i < typed.length; i++) { const k = i % n; mn[k] = Math.min(mn[k], typed[i]); mx[k] = Math.max(mx[k], typed[i]); } acc.min = mn; acc.max = mx; }
  (model.json.accessors ||= []).push(acc); return model.json.accessors.length - 1;
}

export function readAccessor(model, idx) {
  const a = model.json.accessors?.[idx];
  if (!a) throw new ToolError('BAD_ACCESSOR', `Accessor ${idx} tidak ada.`);
  if (a.sparse) throw new ToolError('UNSUPPORTED', 'Accessor sparse belum didukung.');
  const [T, size] = CT[a.componentType]; const n = NC[a.type];
  const out = new Float64Array(a.count * n);
  if (a.bufferView === undefined) return { data: out, count: a.count, n, accessor: a };
  const bv = model.json.bufferViews[a.bufferView];
  const stride = bv.byteStride || n * size; const base = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const dv = new DataView(model.bin.buffer, model.bin.byteOffset, model.bin.byteLength);
  const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
  const norm = a.normalized ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType] : 0;
  for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) {
    const o = base + i * stride + k * size; if (o + size > model.bin.length) throw new ToolError('ACCESSOR_OOB', `Accessor ${idx} melewati batas buffer.`);
    let v = size === 1 ? dv[get](o) : dv[get](o, true); if (norm) v = Math.max(v / norm, -1); out[i * n + k] = v;
  }
  return { data: out, count: a.count, n, accessor: a };
}

// ---------- matriks (kolom-mayor, seperti glTF) ----------
export function trsToMat(t = [0, 0, 0], r = [0, 0, 0, 1], s = [1, 1, 1]) {
  const [x, y, z, w] = r; const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [(1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0, (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0, (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0, t[0], t[1], t[2], 1];
}
export function mulMat(a, b) { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }
export const nodeLocal = (n) => n.matrix ? n.matrix : trsToMat(n.translation, n.rotation, n.scale);
export function worldMatrices(json) {
  const nodes = json.nodes || []; const w = new Array(nodes.length); const parent = new Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => (n.children || []).forEach(c => { parent[c] = i; }));
  const calc = (i, depth = 0) => { if (w[i]) return w[i]; if (depth > 1000) throw new ToolError('CYCLE', 'Hierarki node memiliki siklus.'); const l = nodeLocal(nodes[i]); return (w[i] = parent[i] < 0 ? l : mulMat(calc(parent[i], depth + 1), l)); };
  nodes.forEach((_, i) => calc(i)); return { world: w, parent };
}
export function eulerToQuat([rx, ry, rz], order = 'XYZ') {
  const d = Math.PI / 180; const q = (ax, a) => { const h = a * d / 2, s = Math.sin(h); return [ax === 0 ? s : 0, ax === 1 ? s : 0, ax === 2 ? s : 0, Math.cos(h)]; };
  const m = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qs = { X: q(0, rx), Y: q(1, ry), Z: q(2, rz) };
  // urutan 'XYZ' = rotasi X dulu, lalu Y, lalu Z (intrinsik Z*Y*X)
  const ord = order.split('').reverse(); let r = qs[ord[0]]; for (let i = 1; i < 3; i++) r = m(r, qs[ord[i]]); return r;
}
export function quatToEuler([x, y, z, w]) {
  const d = 180 / Math.PI; const sinp = 2 * (w * y - z * x);
  const ex = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
  const ey = Math.atan2(sinp, Math.hypot(1 - 2 * (y * y + z * z), 2 * (x * y + w * z)));
  const ez = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
  return [ex * d, ey * d, ez * d];
}
