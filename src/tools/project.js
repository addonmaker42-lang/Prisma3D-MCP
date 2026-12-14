import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ROOT, ToolError, resolveSafe, relToRoot, sha256, backupFile, ensureRoot, loadModel } from '../lib/core.js';
import { inspectPrisma } from '../lib/prismaProject.js';
import { def, validateModel, countErrors } from './helpers.js';

const MODEL_EXT = ['.glb', '.gltf', '.obj', '.fbx', '.stl', '.ply', '.dae'];
async function walk(dir, depth, out) {
  if (depth < 0) return; let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) { if (e.name.startsWith('.') || e.name === 'node_modules') continue; const p = path.join(dir, e.name); if (e.isDirectory()) await walk(p, depth - 1, out); else out.push(p); }
}

export function registerProject(server) {
  def(server, 'prisma_get_capabilities', 'Matriks kemampuan server ini: apa yang VERIFIED (diuji), EXPERIMENTAL, dan UNSUPPORTED terhadap Prisma3D. Panggil ini dulu untuk tahu batasan.', {}, async () => ({
    root: ROOT,
    verified: ['Inspeksi/validasi/backup arsip .prisma (ZIP: struktur, CRC, deteksi jenis isi .proj)', 'Baca/ubah/buat .glb/.gltf (node, transform, material, tekstur, kamera, lampu, animasi, skin)', 'Konversi OBJ<->GLB/glTF, ekspor GLB/glTF/OBJ', 'Pembuatan primitif (cube/plane/sphere/cylinder)'],
    experimental: [],
    unsupported: ['Membaca isi scene dalam .proj (format tidak terdokumentasi; hanya sniff jenis data)', 'Menulis/mengubah .proj atau menyisipkan model ke dalam .prisma', 'Mengontrol aplikasi Prisma3D yang sedang berjalan (tidak ada API/skrip/intent publik yang terverifikasi)', 'Impor otomatis ke Prisma3D: pengguna harus memakai fitur Import di aplikasi (.obj/.fbx/.gltf)'],
    workflow: 'AI membuat/mengedit aset di workspace (GLB/OBJ) -> pengguna mengimpor file itu lewat menu Import Prisma3D -> pengguna mengekspor .prisma/.obj dari aplikasi -> AI menginspeksi hasilnya.',
  }), true);

  def(server, 'prisma_list_projects', 'Daftar file project (.prisma) dan model (.glb/.gltf/.obj/...) di folder kerja.', { subdir: z.string().optional().describe('Subfolder relatif terhadap folder kerja'), include_models: z.boolean().default(true), max_depth: z.number().int().min(0).max(8).default(4) }, async ({ subdir, include_models, max_depth }) => {
    await ensureRoot(); const base = subdir ? resolveSafe(subdir) : ROOT; const all = []; await walk(base, max_depth, all);
    const items = []; for (const f of all) { const ext = path.extname(f).toLowerCase(); const isP = ext === '.prisma'; if (!isP && !(include_models && MODEL_EXT.includes(ext))) continue; const st = await fsp.stat(f); items.push({ path: relToRoot(f), kind: isP ? 'prisma-project' : 'model', ext, bytes: st.size, modified: st.mtime.toISOString() }); }
    items.sort((a, b) => a.path.localeCompare(b.path)); return { root: ROOT, count: items.length, items };
  }, true);

  def(server, 'prisma_get_project_info', 'Info dasar sebuah file project/model: ukuran, SHA-256, jenis; untuk .prisma juga ringkasan isi arsip.', { path: z.string().describe('Path file relatif ke folder kerja') }, async ({ path: p }) => {
    const abs = resolveSafe(p); const st = await fsp.stat(abs).catch(() => null); if (!st?.isFile()) throw new ToolError('NOT_FOUND', `File tidak ditemukan: ${p}`);
    const r = { path: relToRoot(abs), bytes: st.size, modified: st.mtime.toISOString(), sha256: await sha256(abs), ext: path.extname(abs).toLowerCase() };
    if (r.ext === '.prisma') { const { info } = await inspectPrisma(abs); r.prisma = { entryCount: info.entryCount, projFile: info.projFile, projKind: info.proj?.kind ?? null, screenshots: info.screenshots }; }
    return r;
  }, true);

  def(server, 'prisma_inspect_project', 'Inspeksi mendalam arsip .prisma: daftar entri ZIP, file .proj, screenshot, dan hasil sniff jenis data .proj (JSON/XML/biner + sampel string). TIDAK mengurai scene karena format .proj tidak terdokumentasi.', { path: z.string() }, async ({ path: p }) => {
    const abs = resolveSafe(p); const { info } = await inspectPrisma(abs);
    return { path: relToRoot(abs), ...info, note: 'Hanya fakta struktural. Isi scene dalam .proj tidak diurai (format tidak terdokumentasi). Untuk data scene, ekspor model dari Prisma3D (.obj/.gltf) lalu inspeksi dengan prisma_inspect_glb / prisma_convert_model.' };
  }, true);

  def(server, 'prisma_backup_project', 'Buat salinan cadangan berverifikasi SHA-256 ke folder .backups di folder kerja.', { path: z.string() }, async ({ path: p }) => backupFile(resolveSafe(p)));

  def(server, 'prisma_validate_project', 'Validasi file: .prisma (ZIP utuh + CRC32, ada .proj, ada folder induk, bukan skema Prisma ORM) atau .glb/.gltf (validasi struktur glTF).', { path: z.string() }, async ({ path: p }) => {
    const abs = resolveSafe(p); const ext = path.extname(abs).toLowerCase(); const checks = [];
    if (ext === '.prisma') {
      let info; try { ({ info } = await inspectPrisma(abs)); checks.push({ check: 'zip_integrity_crc32', pass: true }); } catch (e) { if (e instanceof ToolError) return { path: relToRoot(abs), valid: false, checks: [{ check: 'zip_integrity_crc32', pass: false, detail: e.message }] }; throw e; }
      checks.push({ check: 'has_proj_file', pass: !!info.projFile, detail: info.projFile });
      checks.push({ check: 'proj_not_empty', pass: !!info.proj && info.proj.bytes > 0 });
      checks.push({ check: 'single_top_level_folder', pass: info.topLevel.length === 1, detail: info.topLevel.join(', ') });
      checks.push({ check: 'has_screenshot', pass: info.screenshots.length > 0, detail: 'opsional' });
      const required = checks.filter(c => c.check !== 'has_screenshot'); return { path: relToRoot(abs), kind: 'prisma-project', valid: required.every(c => c.pass), checks, caveat: 'Validasi struktural saja; kompatibilitas isi .proj dengan versi aplikasi tidak bisa diverifikasi.' };
    }
    if (ext === '.glb' || ext === '.gltf') { const m = await loadModel(abs); const issues = validateModel(m); return { path: relToRoot(abs), kind: 'gltf', valid: countErrors(issues) === 0, errors: countErrors(issues), warnings: issues.length - countErrors(issues), issues: issues.slice(0, 100) }; }
    throw new ToolError('UNSUPPORTED', `Ekstensi ${ext} tidak bisa divalidasi (didukung: .prisma, .glb, .gltf).`);
  }, true);
}
