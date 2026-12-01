import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { workspaceApi } from './server/workspaceApi';

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');

export default defineConfig({
  plugins: [react(), workspaceApi(repoRoot)],
  server: { host: '127.0.0.1', port: 5173, strictPort: false },
  preview: { host: '127.0.0.1', port: 4173 },
  ssr: { noExternal: ['@worldforge/project-core', '@worldforge/worldgen', '@worldforge/calamidade'] },
  build: { chunkSizeWarningLimit: 1200 },
});
