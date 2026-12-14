import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p3d-stdio-'));
const c = new Client({ name: 't', version: '1' });
await c.connect(new StdioClientTransport({ command: 'node', args: ['src/index.js', '--stdio'], env: { ...process.env, PRISMA3D_ROOT: root } }));
const n = (await c.listTools()).tools.length;
const r = await c.callTool({ name: 'prisma_create_object', arguments: { model_path: 'a.glb', primitive: 'cube' } });
console.log('stdio tools:', n, '| create ok:', r.structuredContent.ok); await c.close(); fs.rmSync(root, { recursive: true, force: true });
