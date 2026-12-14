import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerProject } from './tools/project.js';
import { registerScene } from './tools/scene.js';
import { registerMaterials } from './tools/materials.js';
import { registerAnimation } from './tools/animation.js';
import { registerCamLight } from './tools/camlight.js';
import { registerIO } from './tools/io.js';

export function createServer() {
  const s = new McpServer({ name: 'prisma3d-mcp', version: '0.1.0' }, { instructions: 'Server untuk workflow Prisma3D. Mulai dengan prisma_get_capabilities. Server TIDAK mengontrol aplikasi Prisma3D; ia menginspeksi arsip .prisma dan mengedit aset GLB/glTF/OBJ di folder kerja untuk diimpor/diekspor lewat aplikasi.' });
  registerProject(s); registerScene(s); registerMaterials(s); registerAnimation(s); registerCamLight(s); registerIO(s); return s;
}
