#!/usr/bin/env node
import http from 'node:http';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer } from './server.js';
import { ROOT, ensureRoot } from './lib/core.js';

const args = process.argv.slice(2); const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
await ensureRoot();

if (args.includes('--stdio')) {
  await createServer().connect(new StdioServerTransport());
  console.error(`[prisma3d-mcp] stdio siap. Folder kerja: ${ROOT}`);
} else {
  const port = +flag('--port', process.env.PORT || 3333); const host = flag('--host', process.env.HOST || '127.0.0.1'); const token = process.env.PRISMA3D_TOKEN || '';
  if (host !== '127.0.0.1' && host !== 'localhost' && !token) { console.error('Menolak bind ke alamat non-lokal tanpa PRISMA3D_TOKEN. Set PRISMA3D_TOKEN=rahasia-panjang.'); process.exit(1); }
  const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const srv = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/health') return send(res, 200, { ok: true, name: 'prisma3d-mcp', root: ROOT });
      if (url.pathname !== '/mcp') return send(res, 404, { error: 'Gunakan /mcp' });
      if (token && req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { error: 'Unauthorized' });
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'Mode stateless: hanya POST.' }, id: null }); }
      const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > 25e6) return send(res, 413, { error: 'Body terlalu besar' }); chunks.push(c); }
      let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(res, 400, { jsonrpc: '2.0', error: { code: -32700, message: 'JSON tidak valid' }, id: null }); }
      const server = createServer(); const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => { transport.close(); server.close(); });
      await server.connect(transport); await transport.handleRequest(req, res, body);
    } catch (e) { console.error(e); if (!res.headersSent) send(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null }); }
  });
  srv.listen(port, host, () => console.error(`[prisma3d-mcp] http://${host}:${port}/mcp  | folder kerja: ${ROOT}${token ? ' | auth: bearer' : ''}`));
}
