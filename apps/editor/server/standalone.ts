// 1.4: servidor local standalone (desktop). Serve o editor compilado (dist/) e a mesma API do `npm run dev`
// (workspaceHandler: projetos, exports, apply, catálogos, /api/ai). Só 127.0.0.1. Sem Vite, sem npm, sem indexação em segundo plano.
// Uso: node worldforge-server.mjs [--dist <dir>] [--port <n>]  → imprime "WORLDFORGE_READY <url>" quando pronto.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { workspaceHandler, type Loaders } from './workspaceApi';
import { readUserConfig } from './workspaceCore';
import * as catalog from './catalog';
import * as projectService from './projectService';
import * as mcp from './mcp';
import * as proposals from './proposals';

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

export function startServer(o: { dist: string; repoRoot: string; port?: number }): Promise<{ url: string; close: () => void }> {
  // Desktop: workspace padrão fora da pasta de instalação (Program Files é somente leitura).
  if (!process.env.WF_WORKSPACE && !readUserConfig().workspace && process.env.WF_DESKTOP === '1') {
    process.env.WF_WORKSPACE = join(homedir(), 'WorldForge', 'workspace');
    mkdirSync(process.env.WF_WORKSPACE, { recursive: true });
  }
  const loaders: Loaders = { catalog: async () => catalog, svc: async () => projectService, ops: async () => mcp, proposals: async () => proposals };
  const api = workspaceHandler(o.repoRoot, () => loaders);
  const dist = resolve(o.dist);
  const server = createServer((req, res) => {
    api(req, res, () => {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end(); }
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
      let f = resolve(dist, '.' + path);
      if (f !== dist && !f.startsWith(dist + sep)) { res.statusCode = 403; return res.end(); }
      if (!existsSync(f) || statSync(f).isDirectory()) f = join(dist, 'index.html'); // SPA
      res.setHeader('Content-Type', MIME[extname(f)] ?? 'application/octet-stream');
      res.setHeader('Cache-Control', f.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.end(req.method === 'HEAD' ? undefined : readFileSync(f));
    });
  });
  return new Promise((ok, fail) => {
    const tryPort = (port: number, left: number) => {
      server.once('error', (e: NodeJS.ErrnoException) => { if (e.code === 'EADDRINUSE' && left > 0) tryPort(port + 1, left - 1); else fail(e); });
      server.listen(port, '127.0.0.1', () => { const a = server.address(); const url = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : port}`; ok({ url, close: () => server.close() }); });
    };
    tryPort(o.port ?? 5180, o.port === 0 ? 0 : 20);
  });
}

if (/(?:^|[\\/])(?:standalone\.ts|worldforge-server\.mjs)$/.test(process.argv[1] ?? '')) {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const here = resolve(fileURLToPath(import.meta.url), '..');
  const dist = arg('--dist') ?? process.env.WF_DIST ?? [join(here, 'dist'), join(here, '../dist')].find((d) => existsSync(join(d, 'index.html'))) ?? join(here, 'dist');
  const repoRoot = process.env.WF_ROOT ?? resolve(here, '../../..');
  startServer({ dist, repoRoot, port: arg('--port') ? Number(arg('--port')) : undefined }).then(({ url }) => {
    process.stdout.write(`WORLDFORGE_READY ${url}\n`);
  }, (e) => { process.stderr.write(`WorldForge server: ${(e as Error).message}\n`); process.exit(1); });
  // O processo pai (desktop) fecha o stdin ao sair: encerra junto, sem processos órfãos.
  if (process.env.WF_DESKTOP === '1') { process.stdin.resume(); process.stdin.on('end', () => process.exit(0)); process.stdin.on('close', () => process.exit(0)); }
}
