# Laporan Kelayakan: Prisma3D MCP

Tanggal riset: 14 Desember 2026.

## 1. Temuan yang terverifikasi (dari sumber publik)

| Fakta | Sumber |
|---|---|
| Prisma3D dibuat WondaPix Technologies GmbH; tersedia di Android, juga ada listing iOS | Listing App Store, listing APK |
| Mengimpor `.obj`, `.fbx`, `.gltf` (listing juga menyebut `.stl`, `.ply`) dan mengekspor `.obj` (rilis 3.2.5 menyebut ekspor OBJ diperbaiki) | Deskripsi aplikasi (APKMirror, Google Play mirror) |
| Project diekspor sebagai file `.prisma` | Respons developer di App Store |
| `.prisma` = ZIP berisi satu folder bernama project, di dalamnya file `.proj` dan screenshot scene | Dokumentasi viewer pihak ketiga (innerscene.com) |
| Animasi berbasis timeline dan keyframe | Deskripsi aplikasi |

## 2. Yang TIDAK ditemukan

- Tidak ada API resmi, SDK, bahasa skrip, CLI, atau dokumentasi intent Android untuk Prisma3D.
- Tidak ada spesifikasi publik untuk format `.proj`. Pihak ketiga hanya menyebut isinya, bukan strukturnya.
- Tidak ditemukan antarmuka MCP resmi.

Kesimpulan: **kontrol langsung aplikasi Prisma3D tidak layak** tanpa mengarang antarmuka. Server ini tidak mengklaimnya.

## 3. Strategi integrasi yang dipilih

```
AI client ──MCP──> prisma3d-mcp ──> folder kerja (shared storage)
                       │                 ├─ *.prisma  (hanya dibaca/diinspeksi/dibackup)
                       │                 ├─ *.glb/.gltf/.obj (dibuat & diedit penuh)
                       │                 └─ imports/  (staging untuk Import manual di app)
                       └─ lapisan interoperabilitas: glTF 2.0 + OBJ
```

Alur kerja: AI membuat/mengedit aset di workspace → pengguna **Import** file itu di Prisma3D → pengguna **Export** (`.prisma` atau `.obj`) → AI menginspeksi hasilnya.

## 4. Matriks kemampuan

| Area | Status | Catatan |
|---|---|---|
| Inspeksi/validasi/backup `.prisma` (ZIP, CRC32, `.proj`, screenshot) | Terverifikasi (diuji) | Hanya struktur; jenis data `.proj` di-sniff (JSON/XML/biner + sampel string) |
| Membaca scene di dalam `.proj` | Tidak didukung | Format tidak terdokumentasi |
| Mengubah `.proj` / menyisipkan model ke `.prisma` | Tidak didukung | Risiko korupsi; tanpa spesifikasi tidak aman |
| Mengontrol app yang sedang berjalan | Tidak didukung | Tidak ada mekanisme terverifikasi |
| Edit GLB/glTF: node, transform, material, tekstur, kamera, lampu, animasi | Terverifikasi (diuji) | Operasi pada file aset, bukan pada project Prisma3D |
| Konversi GLB/glTF ↔ OBJ | Terverifikasi (diuji) | Tekstur OBJ/MTL tidak dikonversi; OBJ tidak membawa rig/animasi |
| Impor `.glb` ke Prisma3D | Belum terverifikasi | Listing hanya menyebut `.gltf`/`.obj`/`.fbx`; konversi ke `.gltf`/`.obj` bila gagal |
| Lampu KHR_lights_punctual saat diimpor ke Prisma3D | Belum terverifikasi | Tergantung importer aplikasi |
| FBX | Hanya cek header + staging | Tidak ada konversi FBX |

## 5. Risiko dan batasan

1. Kompatibilitas hasil impor di aplikasi hanya bisa dipastikan lewat uji di perangkat Anda.
2. `.proj` bisa berubah antar versi aplikasi (3.2.x → 3.3.x terlihat di rilis APK).
3. Setiap penulisan: backup berverifikasi SHA-256 ke `.backups/`, penulisan atomik (tmp + rename), dan perubahan ditolak bila menambah error validasi glTF.
