import { z } from 'zod';
import { ToolError, saveModel, newModel, addAccessor, resolveSafe, relToRoot, trsToMat, nodeLocal, worldMatrices, eulerToQuat, quatToEuler } from '../lib/core.js';
import fs from 'node:fs';
import { PRIMITIVES } from '../lib/primitives.js';
import { def, mutate, readModelAt, nodeRef, parentOf, sceneRoots, decompose, validateModel, countErrors } from './helpers.js';

const Node = z.union([z.number().int(), z.string()]).describe('Index node atau nama (nama harus unik)');
const V3 = z.array(z.number()).length(3);
const kindOf = (j, n) => (n.mesh !== undefined ? 'mesh' : n.camera !== undefined ? 'camera' : n.extensions?.KHR_lights_punctual ? 'light' : (j.skins || []).some(s => (s.joints || []).includes(j.nodes.indexOf(n))) ? 'joint' : 'empty');
const r4 = (a) => a.map(x => +x.toFixed(6));

function tree(j, i, depth = 0) { const n = j.nodes[i]; if (depth > 200) return { index: i, truncated: true }; return { index: i, name: n.name ?? null, kind: kindOf(j, n), children: (n.children || []).map(c => tree(j, c, depth + 1)) }; }
function ensureTRS(n) { if (n.matrix) { const d = decompose(n.matrix); delete n.matrix; Object.assign(n, d); } }
function describeTransform(j, i) {
  const n = j.nodes[i]; const { world } = worldMatrices(j); const t = n.matrix ? decompose(n.matrix) : { translation: n.translation || [0, 0, 0], rotation: n.rotation || [0, 0, 0, 1], scale: n.scale || [1, 1, 1] };
  const wd = decompose(world[i]);
  return { node: i, name: n.name ?? null, local: { position: r4(t.translation), rotation_quaternion: r4(t.rotation), rotation_euler_deg_xyz: r4(quatToEuler(t.rotation)), scale: r4(t.scale), source: n.matrix ? 'matrix' : 'trs' }, world: { position: r4(wd.translation), scale: r4(wd.scale) } };
}

export function registerScene(server) {
  const mp = { model_path: z.string().describe('Path .glb/.gltf relatif ke folder kerja') };
  def(server, 'prisma_get_scene_hierarchy', 'Pohon hierarki scene dari model glTF/GLB (lapisan interoperabilitas; bukan scene internal .proj).', mp, async ({ model_path }) => { const { abs, model } = await readModelAt(model_path); const j = model.json; return { file: relToRoot(abs), nodeCount: (j.nodes || []).length, roots: sceneRoots(j).map(r => tree(j, r)) }; }, true);
  def(server, 'prisma_list_objects', 'Daftar datar semua node (objek) dengan jenis, parent, dan jumlah anak.', mp, async ({ model_path }) => { const { model } = await readModelAt(model_path); const j = model.json; return { objects: (j.nodes || []).map((n, i) => ({ index: i, name: n.name ?? null, kind: kindOf(j, n), parent: parentOf(j, i), children: (n.children || []).length })) }; }, true);
  def(server, 'prisma_get_object_info', 'Detail satu node: mesh (jumlah vertex/segitiga, bounding box lokal, material), kamera, lampu, skin.', { ...mp, node: Node }, async ({ model_path, node }) => {
    const { model } = await readModelAt(model_path); const j = model.json; const i = nodeRef(j, node); const n = j.nodes[i]; const out = { index: i, name: n.name ?? null, kind: kindOf(j, n), parent: parentOf(j, i), children: n.children || [], transform: describeTransform(j, i).local, extras: n.extras ?? null };
    if (n.mesh !== undefined) { const m = j.meshes[n.mesh]; let v = 0, t = 0; const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; out.mesh = { index: n.mesh, name: m.name ?? null, primitives: m.primitives.map(p => { const a = j.accessors[p.attributes.POSITION]; v += a.count; const cnt = p.indices !== undefined ? j.accessors[p.indices].count : a.count; if ((p.mode ?? 4) === 4) t += cnt / 3; if (a.min && a.max) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], a.min[k]); mx[k] = Math.max(mx[k], a.max[k]); } return { material: p.material ?? null, materialName: p.material !== undefined ? (j.materials[p.material].name ?? null) : null, attributes: Object.keys(p.attributes), mode: p.mode ?? 4 }; }), vertices: v, triangles: t, boundsLocal: isFinite(mn[0]) ? { min: r4(mn), max: r4(mx) } : null }; }
    if (n.camera !== undefined) out.camera = j.cameras[n.camera]; if (n.skin !== undefined) out.skin = { index: n.skin, joints: j.skins[n.skin].joints.length };
    if (n.extensions?.KHR_lights_punctual) out.light = j.extensions.KHR_lights_punctual.lights[n.extensions.KHR_lights_punctual.light];
    return out;
  }, true);

  def(server, 'prisma_create_object', 'Buat objek primitif (cube/plane/sphere/cylinder) dan tambahkan ke model GLB/glTF; file dibuat bila belum ada (create_if_missing). Ini operasi aset eksternal: hasilnya diimpor ke Prisma3D secara manual lewat menu Import.', {
    ...mp, primitive: z.enum(['cube', 'plane', 'sphere', 'cylinder']), name: z.string().optional(), size: V3.default([1, 1, 1]).describe('Ukuran X,Y,Z (meter)'), segments: z.number().int().min(8).max(128).default(24), position: V3.default([0, 0, 0]), rotation_euler_deg: V3.default([0, 0, 0]), scale: V3.default([1, 1, 1]), color: z.array(z.number().min(0).max(1)).min(3).max(4).optional().describe('RGB/RGBA 0..1'), parent: Node.optional(), create_if_missing: z.boolean().default(true) }, async (a) => {
    const abs = resolveSafe(a.model_path); const exists = fs.existsSync(abs);
    if (!exists) { if (!a.create_if_missing) throw new ToolError('NOT_FOUND', 'Model tidak ada dan create_if_missing=false.'); const m0 = newModel(); const r = addPrimitive(m0, a); await saveModel(abs, m0, { backup: false }); return { created_file: true, file: relToRoot(abs), ...r, validation: { errors: countErrors(validateModel(m0)) } }; }
    return mutate(a.model_path, (m) => addPrimitive(m, a));
  });

  def(server, 'prisma_delete_object', 'Hapus node (beserta turunannya) dari model; animasi/skin yang merujuknya dibersihkan. Mesh/material yang yatim tidak dihapus dari data. File dicadangkan otomatis.', { ...mp, node: Node }, async ({ model_path, node }) => mutate(model_path, (m) => {
    const j = m.json; const root = nodeRef(j, node); const rm = new Set(); const stack = [root]; while (stack.length) { const x = stack.pop(); if (rm.has(x)) continue; rm.add(x); stack.push(...(j.nodes[x].children || [])); }
    const map = new Map(); let k = 0; j.nodes.forEach((_, i) => { if (!rm.has(i)) map.set(i, k++); });
    const keep = j.nodes.filter((_, i) => !rm.has(i)); keep.forEach(n => { if (n.children) { n.children = n.children.filter(c => map.has(c)).map(c => map.get(c)); if (!n.children.length) delete n.children; } });
    (j.scenes || []).forEach(s => { if (s.nodes) s.nodes = s.nodes.filter(c => map.has(c)).map(c => map.get(c)); });
    (j.skins || []).forEach(s => { s.joints = s.joints.filter(c => map.has(c)).map(c => map.get(c)); if (s.skeleton !== undefined) { if (map.has(s.skeleton)) s.skeleton = map.get(s.skeleton); else delete s.skeleton; } });
    let dropped = 0; (j.animations || []).forEach(an => { const before = an.channels.length; an.channels = an.channels.filter(c => c.target.node === undefined || map.has(c.target.node)); an.channels.forEach(c => { if (c.target.node !== undefined) c.target.node = map.get(c.target.node); }); dropped += before - an.channels.length; });
    j.nodes = keep; return { removed_nodes: rm.size, dropped_animation_channels: dropped };
  }));

  def(server, 'prisma_duplicate_object', 'Duplikasi node beserta turunannya (mesh dibagi, bukan disalin). Node ber-skin tidak didukung.', { ...mp, node: Node, name: z.string().optional(), offset: V3.default([1, 0, 0]).describe('Pergeseran posisi lokal salinan') }, async ({ model_path, node, name, offset }) => mutate(model_path, (m) => {
    const j = m.json; const src = nodeRef(j, node); const clones = []; const walk = (i) => { const n = j.nodes[i]; if (n.skin !== undefined) throw new ToolError('UNSUPPORTED', 'Duplikasi node ber-skin belum didukung.'); const c = JSON.parse(JSON.stringify(n)); j.nodes.push(c); const ni = j.nodes.length - 1; clones.push(ni); if (n.children) c.children = n.children.map(walk); return ni; };
    const root = walk(src); const c = j.nodes[root]; c.name = name ?? `${j.nodes[src].name ?? 'node'} copy`; ensureTRS(c); c.translation = (c.translation || [0, 0, 0]).map((v, k) => v + offset[k]);
    const par = parentOf(j, src); if (par >= 0) j.nodes[par].children.push(root); else { const s = j.scenes[j.scene ?? 0]; (s.nodes ||= []).push(root); }
    return { new_node: root, cloned_nodes: clones.length };
  }));

  def(server, 'prisma_get_transform', 'Transformasi node: lokal (posisi, quaternion, Euler derajat urutan XYZ gaya Blender, skala) dan posisi/skala dunia.', { ...mp, node: Node }, async ({ model_path, node }) => { const { model } = await readModelAt(model_path); return describeTransform(model.json, nodeRef(model.json, node)); }, true);
  def(server, 'prisma_set_position', 'Atur posisi lokal node (meter, sumbu Y ke atas).', { ...mp, node: Node, position: V3 }, async ({ model_path, node, position }) => mutate(model_path, (m) => { const i = nodeRef(m.json, node); ensureTRS(m.json.nodes[i]); m.json.nodes[i].translation = position; return { node: i, position }; }));
  def(server, 'prisma_set_rotation', 'Atur rotasi lokal node: euler_deg [x,y,z] (derajat, X dulu lalu Y lalu Z) ATAU quaternion [x,y,z,w].', { ...mp, node: Node, euler_deg: V3.optional(), quaternion: z.array(z.number()).length(4).optional() }, async ({ model_path, node, euler_deg, quaternion }) => { if (!!euler_deg === !!quaternion) throw new ToolError('BAD_ARGS', 'Isi tepat salah satu: euler_deg atau quaternion.'); return mutate(model_path, (m) => { const i = nodeRef(m.json, node); ensureTRS(m.json.nodes[i]); let q = quaternion || eulerToQuat(euler_deg); const l = Math.hypot(...q); if (l < 1e-9) throw new ToolError('BAD_ARGS', 'Quaternion nol.'); q = q.map(v => v / l); m.json.nodes[i].rotation = q; return { node: i, rotation_quaternion: r4(q) }; }); });
  def(server, 'prisma_set_scale', 'Atur skala lokal node.', { ...mp, node: Node, scale: V3 }, async ({ model_path, node, scale }) => { if (scale.some(v => v === 0)) throw new ToolError('BAD_ARGS', 'Skala 0 tidak diizinkan.'); return mutate(model_path, (m) => { const i = nodeRef(m.json, node); ensureTRS(m.json.nodes[i]); m.json.nodes[i].scale = scale; return { node: i, scale }; }); });
}

export function addPrimitive(m, a) {
  const j = m.json; const g = PRIMITIVES[a.primitive](a.size, a.segments);
  const attrs = { POSITION: addAccessor(m, g.positions, 5126, 'VEC3', true, 34962), NORMAL: addAccessor(m, g.normals, 5126, 'VEC3', false, 34962), TEXCOORD_0: addAccessor(m, g.uvs, 5126, 'VEC2', false, 34962) };
  const prim = { attributes: attrs, indices: addAccessor(m, g.indices, 5125, 'SCALAR', false, 34963), mode: 4 };
  if (a.color) { (j.materials ||= []).push({ name: `${a.name ?? a.primitive}_mat`, pbrMetallicRoughness: { baseColorFactor: a.color.length === 3 ? [...a.color, 1] : a.color, metallicFactor: 0, roughnessFactor: 0.8 } }); prim.material = j.materials.length - 1; }
  (j.meshes ||= []).push({ name: a.name ?? a.primitive, primitives: [prim] });
  const node = { name: a.name ?? a.primitive, mesh: j.meshes.length - 1 }; const q = eulerToQuat(a.rotation_euler_deg);
  if (a.position.some(v => v)) node.translation = a.position; if (Math.abs(q[3]) < 1 - 1e-9) node.rotation = q; if (a.scale.some(v => v !== 1)) node.scale = a.scale;
  j.nodes.push(node); const idx = j.nodes.length - 1;
  if (a.parent !== undefined) { const p = nodeRef(j, a.parent); (j.nodes[p].children ||= []).push(idx); } else { (j.scenes[j.scene ?? 0].nodes ||= []).push(idx); }
  return { node: idx, name: node.name, vertices: g.positions.length / 3, triangles: g.indices.length / 3 };
}
