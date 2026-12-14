// Inspeksi file .prisma. Hanya fakta struktural yang bisa diverifikasi; format .proj tidak terdokumentasi.
import fsp from 'node:fs/promises';
import JSZip from 'jszip';
import { ToolError } from './core.js';

const printable = (buf, min = 6, max = 40) => { const out = []; let cur = ''; for (const b of buf) { if (b >= 32 && b < 127) cur += String.fromCharCode(b); else { if (cur.length >= min) out.push(cur.slice(0, 80)); cur = ''; if (out.length >= max) break; } } if (cur.length >= min && out.length < max) out.push(cur.slice(0, 80)); return out; };

export function sniff(buf) {
  const head = buf.subarray(0, 16); const hex = [...head].map(b => b.toString(16).padStart(2, '0')).join(' ');
  const txt = buf.subarray(0, 4096).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  const res = { firstBytesHex: hex, bytes: buf.length };
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) res.kind = 'zip-nested';
  else if (txt[0] === '{' || txt[0] === '[') { try { const o = JSON.parse(buf.toString('utf8')); res.kind = 'json'; res.topLevelKeys = Array.isArray(o) ? [`(array, ${o.length} item)`] : Object.keys(o).slice(0, 50); } catch { res.kind = 'json-like-unparseable'; } }
  else if (txt[0] === '<') { const m = /<([A-Za-z_][\w:.-]*)/.exec(txt); res.kind = 'xml-like'; res.rootTag = m ? m[1] : null; }
  else { const sample = buf.subarray(0, Math.min(buf.length, 4096)); const nonPrint = [...sample].filter(b => b < 9 || (b > 13 && b < 32)).length; let validUtf8 = true; try { new TextDecoder('utf-8', { fatal: true }).decode(sample); } catch { validUtf8 = !(buf.length <= 4096); } res.kind = (nonPrint > 0 && sample.includes(0)) || !validUtf8 || nonPrint > 8 ? 'binary' : 'text-unknown'; res.stringsSample = printable(buf.subarray(0, 65536), 6, 25); }
  return res;
}

export async function inspectPrisma(abs, { checkCrc = true } = {}) {
  const raw = await fsp.readFile(abs);
  if (raw.length < 4 || raw.readUInt32LE(0) !== 0x04034b50) {
    const head = raw.subarray(0, 512).toString('utf8');
    if (/\b(datasource|generator|model)\s+\w*\s*\{/.test(head)) throw new ToolError('PRISMA_SCHEMA', 'Ini tampaknya file skema Prisma ORM (database), bukan project Prisma3D.');
    throw new ToolError('NOT_ZIP', 'File bukan arsip ZIP. Format .prisma yang dikenal (hasil Export Prisma3D) adalah ZIP.');
  }
  let zip; try { zip = await JSZip.loadAsync(raw, { checkCRC32: checkCrc }); } catch (e) { throw new ToolError('ZIP_CORRUPT', `Arsip ZIP rusak atau gagal verifikasi CRC32: ${e.message}`); }
  const entries = []; for (const [name, f] of Object.entries(zip.files)) entries.push({ name, dir: f.dir, size: f._data?.uncompressedSize ?? null });
  const files = entries.filter(e => !e.dir);
  const proj = files.find(e => /\.proj$/i.test(e.name));
  const shots = files.filter(e => /\.(png|jpe?g|webp)$/i.test(e.name));
  const tops = [...new Set(entries.map(e => e.name.split('/')[0]))];
  const info = { zipBytes: raw.length, entryCount: entries.length, entries: entries.slice(0, 200), topLevel: tops, projFile: proj?.name ?? null, screenshots: shots.map(s => s.name), proj: null };
  if (proj) { const data = await zip.file(proj.name).async('nodebuffer'); info.proj = sniff(data); }
  return { info, zip };
}
