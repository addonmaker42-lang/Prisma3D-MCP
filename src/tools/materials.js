import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ToolError, resolveSafe, addBufferView } from '../lib/core.js';
import { def, mutate, readModelAt, byRef } from './helpers.js';

const Mat = z.union([z.number().int(), z.string()]).describe('Index material atau nama');
const mp = { model_path: z.string().describe('Path .glb/.gltf') };
const props = { base_color: z.array(z.number().min(0).max(1)).min(3).max(4).optional().describe('RGB/RGBA 0..1'), metallic: z.number().min(0).max(1).optional(), roughness: z.number().min(0).max(1).optional(), emissive: z.array(z.number().min(0).max(1)).length(3).optional(), alpha_mode: z.enum(['OPAQUE', 'MASK', 'BLEND']).optional(), alpha_cutoff: z.number().min(0).max(1).optional(), double_sided: z.boolean().optional() };
const SLOTS = { base_color: (m) => (m.pbrMetallicRoughness ||= {}), metallic_roughness: (m) => (m.pbrMetallicRoughness ||= {}), normal: (m) => m, occlusion: (m) => m, emissive: (m) => m };
const SLOT_KEY = { base_color: 'baseColorTexture', metallic_roughness: 'metallicRoughnessTexture', normal: 'normalTexture', occlusion: 'occlusionTexture', emissive: 'emissiveTexture' };

function apply(m, p) {
  const pbr = (m.pbrMetallicRoughness ||= {});
  if (p.base_color) pbr.baseColorFactor = p.base_color.length === 3 ? [...p.base_color, 1] : p.base_color;
  if (p.metallic !== undefined) pbr.metallicFactor = p.metallic; if (p.roughness !== undefined) pbr.roughnessFactor = p.roughness;
  if (p.emissive) m.emissiveFactor = p.emissive; if (p.alpha_mode) m.alphaMode = p.alpha_mode; if (p.alpha_cutoff !== undefined) m.alphaCutoff = p.alpha_cutoff; if (p.double_sided !== undefined) m.doubleSided = p.double_sided;
}
const summary = (j, i) => { const m = j.materials[i]; const pbr = m.pbrMetallicRoughness || {}; const users = []; (j.meshes || []).forEach((me, mi) => me.primitives.forEach((p, pi) => { if (p.material === i) users.push(`meshes[${mi}].primitives[${pi}]`); })); return { index: i, name: m.name ?? null, baseColor: pbr.baseColorFactor ?? [1, 1, 1, 1], metallic: pbr.metallicFactor ?? 1, roughness: pbr.roughnessFactor ?? 1, emissive: m.emissiveFactor ?? [0, 0, 0], alphaMode: m.alphaMode ?? 'OPAQUE', doubleSided: !!m.doubleSided, textures: Object.fromEntries(Object.entries(SLOT_KEY).map(([s, k]) => [s, (s === 'base_color' || s === 'metallic_roughness' ? pbr[k] : m[k])?.index ?? null])), usedBy: users }; };

export function registerMaterials(server) {
  def(server, 'prisma_list_materials', 'Daftar material model glTF/GLB.', mp, async ({ model_path }) => { const { model } = await readModelAt(model_path); return { materials: (model.json.materials || []).map((_, i) => summary(model.json, i)) }; }, true);
  def(server, 'prisma_get_material_info', 'Detail satu material (PBR metallic-roughness), tekstur, dan pemakainya.', { ...mp, material: Mat }, async ({ model_path, material }) => { const { model } = await readModelAt(model_path); const i = byRef(model.json.materials, material, 'Material'); return { ...summary(model.json, i), raw: model.json.materials[i] }; }, true);
  def(server, 'prisma_create_material', 'Buat material PBR baru. Opsional langsung ditetapkan ke semua primitive sebuah mesh.', { ...mp, name: z.string(), ...props, assign_to_mesh: z.union([z.number().int(), z.string()]).optional().describe('Index/nama mesh tujuan') }, async ({ model_path, name, assign_to_mesh, ...p }) => mutate(model_path, (m) => {
    const j = m.json; const mat = { name, pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.8 } }; apply(mat, p); (j.materials ||= []).push(mat); const i = j.materials.length - 1;
    let assigned = 0; if (assign_to_mesh !== undefined) { const mi = byRef(j.meshes, assign_to_mesh, 'Mesh'); j.meshes[mi].primitives.forEach(pr => { pr.material = i; assigned++; }); } return { material: i, assigned_primitives: assigned };
  }));
  def(server, 'prisma_set_material_properties', 'Ubah properti material (warna, metallic, roughness, emissive, alpha, double-sided).', { ...mp, material: Mat, ...props }, async ({ model_path, material, ...p }) => { if (!Object.values(p).some(v => v !== undefined)) throw new ToolError('BAD_ARGS', 'Tidak ada properti yang diubah.'); return mutate(model_path, (m) => { const i = byRef(m.json.materials, material, 'Material'); apply(m.json.materials[i], p); return { material: i, changed: Object.keys(p).filter(k => p[k] !== undefined) }; }); });
  def(server, 'prisma_assign_texture', 'Sematkan gambar PNG/JPEG (dari folder kerja) ke GLB/glTF dan pasang ke slot material. Gambar disimpan di dalam buffer model.', { ...mp, material: Mat, image_path: z.string().describe('Path .png/.jpg relatif folder kerja'), slot: z.enum(['base_color', 'metallic_roughness', 'normal', 'occlusion', 'emissive']).default('base_color'), texcoord: z.number().int().min(0).max(7).default(0) }, async ({ model_path, material, image_path, slot, texcoord }) => {
    const imgAbs = resolveSafe(image_path); const ext = path.extname(imgAbs).toLowerCase(); const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }[ext]; if (!mime) throw new ToolError('BAD_EXT', 'Gambar harus .png/.jpg/.jpeg.');
    const data = await fsp.readFile(imgAbs).catch(() => { throw new ToolError('NOT_FOUND', `Gambar tidak ditemukan: ${image_path}`); });
    const okMagic = mime === 'image/png' ? data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) : (data[0] === 0xff && data[1] === 0xd8); if (!okMagic) throw new ToolError('BAD_IMAGE', 'Isi file tidak cocok dengan ekstensinya.');
    return mutate(model_path, (m) => {
      const j = m.json; const mi = byRef(j.materials, material, 'Material'); const bv = addBufferView(m, data); (j.images ||= []).push({ name: path.basename(imgAbs), mimeType: mime, bufferView: bv }); (j.samplers ||= []); if (!j.samplers.length) j.samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 });
      (j.textures ||= []).push({ sampler: 0, source: j.images.length - 1 }); const ref = { index: j.textures.length - 1 }; if (texcoord) ref.texCoord = texcoord; const holder = SLOTS[slot](j.materials[mi]); holder[SLOT_KEY[slot]] = ref;
      return { material: mi, slot, texture: ref.index, image_bytes: data.length };
    });
  });
}
