// Uji menyeluruh: menjalankan server HTTP, memanggil tiap tool lewat klien MCP resmi.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p3d-test-')); const port = 3500 + Math.floor(Math.random() * 400);
const srv = spawn('node', ['src/index.js', '--http', '--port', String(port)], { env: { ...process.env, PRISMA3D_ROOT: root }, stdio: ['ignore', 'ignore', 'pipe'] });
await new Promise(r => srv.stderr.on('data', d => String(d).includes('http://') && r()));
const client = new Client({ name: 'smoke', version: '1' }); await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));

let pass = 0, failN = 0; const failed = [];
const check = (name, cond, extra) => { if (cond) pass++; else { failN++; failed.push(name + (extra ? ' :: ' + JSON.stringify(extra) : '')); } };
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return { err: !!r.isError, ...(r.structuredContent || JSON.parse(r.content[0].text)) }; };
const near = (a, b, e = 1e-3) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < e);

// --- fixture .prisma (ZIP: folder/proj + screenshot) ---
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function mkPrisma(file, projContent) { const z = new JSZip(); z.file('Demo/Demo.proj', projContent); z.file('Demo/Demo.png', png); fs.writeFileSync(path.join(root, file), await z.generateAsync({ type: 'nodebuffer' })); }
await mkPrisma('demo.prisma', JSON.stringify({ objects: [{ name: 'Cube' }], version: 3 }));
await mkPrisma('bin.prisma', Buffer.from([0x50, 0x52, 0x03, 0x00, 0xff, 0x10, 0x00, 0x00, ...Buffer.from('MeshObject_Body'), 0, 1, 2]));
fs.writeFileSync(path.join(root, 'corrupt.prisma'), crypto.getRandomValues(new Uint8Array(300)));
fs.writeFileSync(path.join(root, 'schema.prisma'), 'datasource db {\n provider = "postgresql"\n}\nmodel User {\n id Int @id\n}\n');
fs.writeFileSync(path.join(root, 'tex.png'), png);

// --- daftar tool ---
const tools = (await client.listTools()).tools; check('tools_registered>=36', tools.length >= 36, tools.length); console.log(`Tool terdaftar: ${tools.length}`);
check('tools_have_schema', tools.every(t => t.inputSchema && t.description));
let r = await call('prisma_get_capabilities'); check('capabilities', r.ok && r.unsupported.length >= 3);

// --- project ---
r = await call('prisma_list_projects'); check('list_projects', r.ok && r.items.some(i => i.path === 'demo.prisma'), r);
r = await call('prisma_get_project_info', { path: 'demo.prisma' }); check('project_info', r.ok && r.sha256.length === 64 && r.prisma.projFile === 'Demo/Demo.proj' && r.prisma.projKind === 'json', r);
r = await call('prisma_inspect_project', { path: 'demo.prisma' }); check('inspect_project_json', r.ok && r.proj.kind === 'json' && r.proj.topLevelKeys.includes('objects') && r.screenshots.length === 1, r);
r = await call('prisma_inspect_project', { path: 'bin.prisma' }); check('inspect_project_binary', r.ok && r.proj.kind === 'binary' && r.proj.stringsSample.some(s => s.includes('MeshObject_Body')), r);
r = await call('prisma_validate_project', { path: 'demo.prisma' }); check('validate_prisma_ok', r.ok && r.valid === true, r);
r = await call('prisma_validate_project', { path: 'corrupt.prisma' }); check('validate_corrupt', r.ok && r.valid === false, r);
r = await call('prisma_inspect_project', { path: 'schema.prisma' }); check('schema_detected', r.err && r.error.code === 'PRISMA_SCHEMA', r);
r = await call('prisma_backup_project', { path: 'demo.prisma' }); check('backup', r.ok && fs.existsSync(path.join(root, r.backup)) && r.sha256.length === 64, r);
r = await call('prisma_get_project_info', { path: '../etc/passwd' }); check('path_traversal_blocked', r.err && r.error.code === 'PATH_OUTSIDE_ROOT', r);

// --- scene / transform ---
r = await call('prisma_create_object', { model_path: 'work/house.glb', primitive: 'cube', name: 'Wall', size: [4, 2, 3], color: [0.8, 0.2, 0.1] }); check('create_cube_new_file', r.ok && r.created_file && r.triangles === 12 && r.vertices === 24, r);
r = await call('prisma_create_object', { model_path: 'work/house.glb', primitive: 'cylinder', name: 'Chimney', size: [0.5, 1.5, 0.5], position: [1, 2, 0], parent: 'Wall' }); check('create_cylinder_child', r.ok && r.backup, r);
r = await call('prisma_create_object', { model_path: 'work/house.glb', primitive: 'sphere', name: 'Ball', size: [1, 1, 1], segments: 16 }); check('create_sphere', r.ok, r);
r = await call('prisma_create_object', { model_path: 'work/house.glb', primitive: 'plane', name: 'Ground', size: [20, 0, 20] }); check('create_plane', r.ok, r);
r = await call('prisma_get_scene_hierarchy', { model_path: 'work/house.glb' }); const wall = r.roots.find(x => x.name === 'Wall'); check('hierarchy', r.ok && wall.children[0].name === 'Chimney' && r.nodeCount === 4, r);
r = await call('prisma_list_objects', { model_path: 'work/house.glb' }); check('list_objects', r.ok && r.objects.length === 4 && r.objects[1].parent === 0, r);
r = await call('prisma_get_object_info', { model_path: 'work/house.glb', node: 'Wall' }); check('object_info', r.ok && r.mesh.triangles === 12 && near(r.mesh.boundsLocal.max, [2, 1, 1.5]), r);
r = await call('prisma_set_position', { model_path: 'work/house.glb', node: 'Ball', position: [3, 0.5, -2] }); check('set_position', r.ok && r.backup, r);
r = await call('prisma_set_rotation', { model_path: 'work/house.glb', node: 'Ball', euler_deg: [10, 30, 50] }); check('set_rotation', r.ok, r);
r = await call('prisma_set_scale', { model_path: 'work/house.glb', node: 'Ball', scale: [2, 2, 2] }); check('set_scale', r.ok, r);
r = await call('prisma_get_transform', { model_path: 'work/house.glb', node: 'Ball' }); check('get_transform_roundtrip', r.ok && near(r.local.position, [3, 0.5, -2]) && near(r.local.rotation_euler_deg_xyz, [10, 30, 50], 0.01) && near(r.local.scale, [2, 2, 2]), r);
r = await call('prisma_get_transform', { model_path: 'work/house.glb', node: 'Chimney' }); check('world_position_with_parent', r.ok && near(r.world.position, [1, 2, 0]), r);
r = await call('prisma_set_scale', { model_path: 'work/house.glb', node: 'Ball', scale: [0, 1, 1] }); check('zero_scale_rejected', r.err && r.error.code === 'BAD_ARGS', r);
r = await call('prisma_set_position', { model_path: 'work/house.glb', node: 'Nope', position: [0, 0, 0] }); check('node_not_found', r.err && r.error.code === 'NODE_NOT_FOUND', r);
r = await call('prisma_duplicate_object', { model_path: 'work/house.glb', node: 'Wall', name: 'Wall2', offset: [10, 0, 0] }); check('duplicate_subtree', r.ok && r.cloned_nodes === 2, r);
r = await call('prisma_get_transform', { model_path: 'work/house.glb', node: 'Wall2' }); check('duplicate_offset', near(r.local.position, [10, 0, 0]), r);
r = await call('prisma_delete_object', { model_path: 'work/house.glb', node: 'Wall2' }); check('delete_subtree', r.ok && r.removed_nodes === 2, r);
r = await call('prisma_validate_project', { path: 'work/house.glb' }); check('validate_glb_after_edits', r.ok && r.valid && r.errors === 0, r);

// --- material ---
r = await call('prisma_create_material', { model_path: 'work/house.glb', name: 'Roof', base_color: [0.3, 0.1, 0.1], roughness: 0.9, assign_to_mesh: 'Ball' }); check('create_material', r.ok && r.assigned_primitives === 1, r);
r = await call('prisma_set_material_properties', { model_path: 'work/house.glb', material: 'Roof', metallic: 0.2, double_sided: true, emissive: [0.1, 0, 0] }); check('set_material', r.ok && r.changed.includes('metallic'), r);
r = await call('prisma_set_material_properties', { model_path: 'work/house.glb', material: 'Roof' }); check('set_material_empty_rejected', r.err, r);
r = await call('prisma_list_materials', { model_path: 'work/house.glb' }); check('list_materials', r.ok && r.materials.length === 2 && r.materials[1].usedBy.length === 1, r);
r = await call('prisma_get_material_info', { model_path: 'work/house.glb', material: 'Roof' }); check('material_info', r.ok && r.metallic === 0.2 && r.doubleSided, r);
r = await call('prisma_assign_texture', { model_path: 'work/house.glb', material: 'Roof', image_path: 'tex.png', slot: 'base_color' }); check('assign_texture', r.ok && r.image_bytes === png.length, r);
r = await call('prisma_assign_texture', { model_path: 'work/house.glb', material: 'Roof', image_path: 'schema.prisma' }); check('texture_bad_ext', r.err && r.error.code === 'BAD_EXT', r);
r = await call('prisma_inspect_glb', { path: 'work/house.glb' }); check('inspect_glb', r.ok && r.counts.images === 1 && r.counts.textures === 1 && r.validation.errors === 0 && r.chunks.length === 2 && r.boundsWorld, r);

// --- animasi ---
r = await call('prisma_create_keyframe', { model_path: 'work/house.glb', animation: 'Move', node: 'Ball', path: 'translation', keyframes: [{ time: 0, value: [0, 0, 0] }, { time: 1, value: [0, 2, 0] }, { time: 2, value: [0, 0, 0] }] }); check('create_keyframe', r.ok && r.total_keys === 3 && r.duration === 2, r);
r = await call('prisma_create_keyframe', { model_path: 'work/house.glb', animation: 'Move', node: 'Ball', path: 'translation', keyframes: [{ time: 1, value: [0, 5, 0] }, { time: 3, value: [1, 1, 1] }] }); check('merge_keyframe', r.ok && r.total_keys === 4 && r.replaced_existing === 1, r);
r = await call('prisma_create_keyframe', { model_path: 'work/house.glb', animation: 'Move', node: 'Ball', path: 'rotation', keyframes: [{ time: 0, value: [0, 0, 0] }, { time: 3, value: [0, 90, 0] }] }); check('rotation_keyframe_euler', r.ok, r);
r = await call('prisma_get_keyframes', { model_path: 'work/house.glb', animation: 'Move', path: 'translation' }); check('get_keyframes', r.ok && r.channels[0].keyCount === 4 && near(r.channels[0].keys[1].value, [0, 5, 0]) && r.channels[0].keys[3].time === 3, r);
r = await call('prisma_get_keyframes', { model_path: 'work/house.glb', animation: 0, path: 'rotation' }); check('rotation_euler_readback', r.ok && near(r.channels[0].keys[1].euler_deg, [0, 90, 0], 0.01), r);
r = await call('prisma_list_animations', { model_path: 'work/house.glb' }); check('list_animations', r.ok && r.animations[0].durationSeconds === 3 && r.animations[0].channels === 2, r);
r = await call('prisma_modify_animation', { model_path: 'work/house.glb', animation: 'Move', op: 'scale_time', factor: 2 }); check('scale_time', r.ok && r.scaled_accessors === 2, r);
r = await call('prisma_list_animations', { model_path: 'work/house.glb' }); check('duration_after_scale', r.animations[0].durationSeconds === 6, r);
r = await call('prisma_modify_animation', { model_path: 'work/house.glb', animation: 'Move', op: 'rename', new_name: 'Bounce' }); check('rename_anim', r.ok, r);
r = await call('prisma_modify_animation', { model_path: 'work/house.glb', animation: 'Bounce', op: 'remove_channel', node: 'Ball', path: 'rotation' }); check('remove_channel', r.ok && r.removed === 1, r);
r = await call('prisma_delete_object', { model_path: 'work/house.glb', node: 'Ball' }); check('delete_cleans_animation', r.ok && r.dropped_animation_channels === 1, r);
r = await call('prisma_modify_animation', { model_path: 'work/house.glb', animation: 'Bounce', op: 'delete' }); check('delete_anim', r.ok, r);

// --- skeleton (fixture glTF manual) ---
fs.writeFileSync(path.join(root, 'rig.gltf'), JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Armature', children: [1] }, { name: 'Hips', children: [2], translation: [0, 1, 0] }, { name: 'Spine', translation: [0, 0.5, 0] }], skins: [{ name: 'Rig', joints: [1, 2], skeleton: 1 }] }));
r = await call('prisma_inspect_skeleton', { model_path: 'rig.gltf' }); check('inspect_skeleton', r.ok && r.skins[0].joints === 2 && r.skins[0].rootJoints[0] === 1, r);
r = await call('prisma_list_bones', { model_path: 'rig.gltf' }); check('list_bones', r.ok && r.bones.length === 2 && r.bones[1].parentIsJoint === true && r.bones[0].parentIsJoint === false, r);
r = await call('prisma_inspect_gltf', { path: 'rig.gltf' }); check('inspect_gltf', r.ok && r.counts.skins === 1, r);
r = await call('prisma_inspect_glb', { path: 'rig.gltf' }); check('inspect_glb_wrong_ext', r.err && r.error.code === 'BAD_EXT', r);

// --- kamera & lampu ---
r = await call('prisma_create_camera', { model_path: 'work/house.glb', name: 'Main', position: [0, 3, 10], look_at: [0, 1, 0], yfov_deg: 40 }); check('create_camera', r.ok, r);
r = await call('prisma_list_cameras', { model_path: 'work/house.glb' }); check('list_cameras', r.ok && r.cameras.length === 1 && r.cameras[0].type === 'perspective', r);
r = await call('prisma_get_camera_info', { model_path: 'work/house.glb', node: 'Main' }); check('camera_info', r.ok && Math.abs(r.yfov_deg - 40) < 0.01 && r.rotation_quaternion[0] < 0, r);
r = await call('prisma_create_camera', { model_path: 'work/house.glb', name: 'Bad', znear: 5, zfar: 1 }); check('camera_bad_clip', r.err, r);
r = await call('prisma_create_light', { model_path: 'work/house.glb', name: 'Sun', type: 'directional', intensity: 3, position: [5, 10, 5] }); check('create_light', r.ok, r);
r = await call('prisma_create_light', { model_path: 'work/house.glb', name: 'Lamp', type: 'spot', position: [0, 4, 0], look_at: [0, 0, 0], inner_cone_deg: 10, outer_cone_deg: 30, range: 20 }); check('create_spot', r.ok, r);
r = await call('prisma_list_lights', { model_path: 'work/house.glb' }); check('list_lights', r.ok && r.lights.length === 2 && r.lights[1].spot, r);
r = await call('prisma_validate_project', { path: 'work/house.glb' }); check('validate_final', r.ok && r.valid, r);

// --- impor/ekspor ---
r = await call('prisma_convert_model', { input_path: 'work/house.glb', output_path: 'out/house.obj' }); check('glb_to_obj', r.ok && r.triangles > 100 && fs.existsSync(path.join(root, 'out/house.mtl')), r);
const objText = fs.readFileSync(path.join(root, 'out/house.obj'), 'utf8'); check('obj_has_groups', /^o Wall/m.test(objText) && /^o Chimney/m.test(objText) && /^usemtl /m.test(objText));
r = await call('prisma_convert_model', { input_path: 'out/house.obj', output_path: 'out/house_back.glb' }); check('obj_to_glb', r.ok && r.validation.errors === 0, r);
const a = await call('prisma_inspect_glb', { path: 'work/house.glb' }), b = await call('prisma_inspect_glb', { path: 'out/house_back.glb' }); check('roundtrip_triangles_equal', a.geometry.triangles === b.geometry.triangles && a.geometry.triangles > 0, { a: a.geometry, b: b.geometry });
check('roundtrip_bounds_equal', a.boundsWorld && b.boundsWorld && near(a.boundsWorld.size, b.boundsWorld.size, 1e-2), { a: a.boundsWorld, b: b.boundsWorld });
r = await call('prisma_export_model', { model_path: 'work/house.glb', format: 'gltf' }); check('export_gltf', r.ok && r.output === 'work/exports/house.gltf', r);
r = await call('prisma_inspect_gltf', { path: 'work/exports/house.gltf' }); check('exported_gltf_valid', r.ok && r.validation.errors === 0 && r.geometry.triangles === a.geometry.triangles, r);
r = await call('prisma_convert_model', { input_path: 'out/house.obj', output_path: 'out/house.obj' }); check('convert_same_path_rejected', r.err && r.error.code === 'BAD_ARGS', r);
r = await call('prisma_convert_model', { input_path: 'work/house.glb', output_path: 'out/x.fbx' }); check('convert_fbx_unsupported', r.err && r.error.code === 'UNSUPPORTED', r);
r = await call('prisma_import_model', { source_path: 'out/house_back.glb' }); check('import_stage_glb', r.ok && r.staged === 'imports/house_back.glb' && r.prisma3d_import_hint.includes('TIDAK terverifikasi'), r);
r = await call('prisma_import_model', { source_path: 'out/house.obj' }); check('import_stage_obj_with_mtl', r.ok && r.sidecars.includes('house.mtl') && fs.existsSync(path.join(root, 'imports/house.mtl')), r);
fs.writeFileSync(path.join(root, 'fake.fbx'), 'bukan fbx'); r = await call('prisma_import_model', { source_path: 'fake.fbx' }); check('import_fbx_header_check', r.ok && r.validation.fbx_binary_header === false, r);

// --- keamanan: mutasi yang merusak harus ditolak, file asli utuh ---
const before = fs.readFileSync(path.join(root, 'work/house.glb'));
fs.writeFileSync(path.join(root, 'bad.gltf'), JSON.stringify({ asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ name: 'A', mesh: 7 }] }));
r = await call('prisma_set_position', { model_path: 'bad.gltf', node: 'A', position: [1, 1, 1] }); check('invalid_model_baseline_not_worsened', r.ok, r); // error sudah ada sebelumnya, tidak bertambah
r = await call('prisma_validate_project', { path: 'bad.gltf' }); check('validator_detects_bad_mesh', r.ok && r.valid === false && r.issues.some(i => i.code === 'NODE_MESH'), r);
check('original_untouched_by_reads', Buffer.compare(before, fs.readFileSync(path.join(root, 'work/house.glb'))) === 0);
const backups = fs.readdirSync(path.join(root, '.backups')); check('backups_created', backups.length >= 20, backups.length);

console.log(`\nLULUS: ${pass}   GAGAL: ${failN}`); if (failN) { console.log('\nDetail gagal:'); failed.forEach(f => console.log(' -', f.slice(0, 400))); }
await client.close(); srv.kill(); fs.rmSync(root, { recursive: true, force: true }); process.exit(failN ? 1 : 0);
