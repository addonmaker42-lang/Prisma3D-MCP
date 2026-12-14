# prisma3d-mcp

Server MCP (Node.js, pure-JS, tanpa dependensi native) untuk workflow Prisma3D. **Bukan** kendali langsung aplikasi: lihat `docs/FEASIBILITY.md`.
37 tool; semuanya diuji (`npm test`, 78 pemeriksaan lewat klien MCP resmi, plus uji stdio).

## Struktur folder (taruh persis seperti ini)

```
prisma3d-mcp/
├─ package.json
├─ README.md
├─ docs/FEASIBILITY.md
├─ src/
│  ├─ index.js            # entry: --stdio atau --http
│  ├─ server.js           # daftar tool
│  ├─ lib/ core.js, obj.js, primitives.js, prismaProject.js
│  └─ tools/ helpers.js, project.js, scene.js, materials.js, animation.js, camlight.js, io.js
└─ test/ smoke.mjs, stdio.mjs
```

## Instalasi di Android (Termux)

1. Pasang Termux (dari F-Droid, bukan Play Store), lalu:
   ```
   pkg update && pkg install nodejs unzip
   termux-setup-storage          # izinkan akses penyimpanan bersama
   ```
2. Ekstrak zip ini, mis. ke `~/prisma3d-mcp`, lalu:
   ```
   cd ~/prisma3d-mcp && npm install
   ```
3. Buat folder kerja di penyimpanan bersama agar terlihat oleh Prisma3D:
   ```
   mkdir -p ~/storage/shared/Prisma3D
   export PRISMA3D_ROOT=$HOME/storage/shared/Prisma3D
   ```
4. Jalankan:
   ```
   npm start                      # HTTP di http://127.0.0.1:3333/mcp
   npm run stdio                  # atau mode stdio untuk klien lokal
   npm test                       # uji semua tool
   ```
5. Taruh file `.prisma` hasil Export aplikasi di `Prisma3D/`. Server hanya mengakses folder ini (path di luarnya ditolak).

Batasan Android: Android 11+ membatasi akses app lain ke folder aplikasi (`Android/data`); selalu pakai folder biasa seperti `Download/Prisma3D` atau `Prisma3D`. Termux dapat dimatikan sistem saat di latar belakang: gunakan `termux-wake-lock`.

## Koneksi klien

- **Klien lokal stdio** (Claude Desktop / Claude Code / Codex di mesin yang sama):
  ```json
  { "mcpServers": { "prisma3d": { "command": "node", "args": ["/path/ke/prisma3d-mcp/src/index.js", "--stdio"], "env": { "PRISMA3D_ROOT": "/path/ke/Prisma3D" } } } }
  ```
  Claude Code: `claude mcp add prisma3d -e PRISMA3D_ROOT=/path/ke/Prisma3D -- node /path/ke/prisma3d-mcp/src/index.js --stdio`
- **HTTP jarak jauh** (endpoint `/mcp`, mode stateless, POST saja): klien Android/web memerlukan URL **HTTPS publik**, jadi server di Termux harus diekspos lewat tunnel. Binding non-lokal wajib `PRISMA3D_TOKEN` (header `Authorization: Bearer …`). Perlu diketahui: tidak semua klien bisa mengirim header bearer kustom, dan saya tidak memverifikasi UI konektor setiap klien (Claude, ChatGPT, Codex). Cek dokumentasi klien Anda; jangan membuka server tanpa autentikasi ke internet, karena tool ini menulis file.

## Tool (37)

Capabilities: `prisma_get_capabilities` (panggil pertama).
Project: `prisma_list_projects`, `prisma_get_project_info`, `prisma_inspect_project`, `prisma_backup_project`, `prisma_validate_project`.
Scene: `prisma_get_scene_hierarchy`, `prisma_list_objects`, `prisma_get_object_info`, `prisma_create_object`, `prisma_delete_object`, `prisma_duplicate_object`.
Transform: `prisma_get_transform`, `prisma_set_position`, `prisma_set_rotation`, `prisma_set_scale`.
Material: `prisma_list_materials`, `prisma_get_material_info`, `prisma_create_material`, `prisma_set_material_properties`, `prisma_assign_texture`.
Animasi: `prisma_list_animations`, `prisma_inspect_skeleton`, `prisma_list_bones`, `prisma_get_keyframes`, `prisma_create_keyframe`, `prisma_modify_animation`.
Kamera/lampu: `prisma_list_cameras`, `prisma_get_camera_info`, `prisma_create_camera`, `prisma_list_lights`, `prisma_create_light`.
Impor/ekspor: `prisma_import_model` (staging), `prisma_export_model`, `prisma_convert_model`, `prisma_inspect_glb`, `prisma_inspect_gltf`.

Semua tool "scene/material/animasi/kamera/lampu" bekerja pada **file GLB/glTF**, bukan di dalam `.proj`.

## Contoh alur: "buat rumah low-poly"

1. `prisma_create_object` (cube dinding, cylinder cerobong, plane tanah) ke `rumah.glb`
2. `prisma_create_material` + `prisma_assign_texture`
3. `prisma_convert_model` → `rumah.gltf` / `rumah.obj`, lalu `prisma_import_model` (staging)
4. Anda: Import file itu di Prisma3D, simpan, Export `.prisma`
5. `prisma_inspect_project` / `prisma_validate_project` untuk memeriksa hasil ekspor

## Batasan yang diketahui

- Menghapus node tidak membuang mesh/material yatim dari data (ukuran file bisa membesar).
- Rotasi Euler: derajat, urutan XYZ gaya Blender (X dulu, lalu Y, lalu Z).
- Animasi: hanya interpolasi LINEAR yang bisa diedit; `CUBICSPLINE` ditolak.
- Duplikasi node ber-skin dan accessor sparse belum didukung (ditolak dengan pesan jelas).
- `prisma_import_model` tidak memasukkan apa pun ke dalam Prisma3D.

- end.
