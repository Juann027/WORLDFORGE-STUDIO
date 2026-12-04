// 1.4.1: servidor local standalone (desktop). Serve o editor compilado (dist/) e a mesma API do `npm run dev`
// (workspaceHandler: projetos, exports, apply, catálogos, runtime Minecraft, /api/ai). Só 127.0.0.1.
// Segurança recuperada de 1.3.0–1.3.3: cabeçalhos de proteção, sessão opcional via cookie HttpOnly (WF_DESKTOP_SESSION),
// acesso localhost a /api/ai com token opcional (WF_API_TOKEN) e encerramento limpo vinculado ao stdin do processo pai.
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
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
import * as minecraftRuntime from './minecraftRuntime';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};

export function startServer(o: { dist: string; repoRoot: string; port?: number; sessionSecret?: string }): Promise<{ url: string; close: () => void }> {
  // Desktop: workspace padrão fora da pasta de instalação (preservado em atualizações e desinstalação).
  if (!process.env.WF_WORKSPACE && !readUserConfig().workspace && process.env.WF_DESKTOP === '1') {
    process.env.WF_WORKSPACE = join(homedir(), 'WorldForge', 'workspace');
    mkdirSync(process.env.WF_WORKSPACE, { recursive: true });
  }
  const loaders: Loaders = {
    catalog: async () => catalog,
    svc: async () => projectService,
    ops: async () => mcp,
    proposals: async () => proposals,
    runtime: async () => minecraftRuntime,
  };
  const api = workspaceHandler(o.repoRoot, () => loaders);
  const dist = resolve(o.dist);
  const secret = o.sessionSecret ?? process.env.WF_DESKTOP_SESSION;
  if (secret && !/^[0-9a-f]{32,64}$/.test(secret)) throw new Error('WF_DESKTOP_SESSION inválida');
  const cookiePair = secret ? `wf_desktop=${secret}` : null;
  const sessionMount = secret ? `/session/${secret}` : null;

  let boundHost = '';
  const server = createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    const deny = (status: number) => { res.statusCode = status; res.end(); };

    const host = req.headers.host ?? '';
    if (boundHost && host !== boundHost && host !== boundHost.replace('127.0.0.1', 'localhost')) return deny(403);

    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (sessionMount && pathname === sessionMount && req.method === 'GET') {
      res.writeHead(303, { Location: '/', 'Set-Cookie': `${cookiePair}; Path=/; HttpOnly; SameSite=Strict`, 'Cache-Control': 'no-store' });
      return res.end();
    }

    // Sessão desktop protege a UI e rotas administrativas; /api/health e /api/ai/* continuam acessíveis localmente
    // (com WF_API_TOKEN quando configurado e checagem de Origin no workspaceHandler).
    const isExternalLocalApi = pathname === '/api/health' || pathname.startsWith('/api/ai/');
    if (cookiePair && !isExternalLocalApi) {
      const value = req.headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith('wf_desktop=')) ?? '';
      if (value.length !== cookiePair.length || !timingSafeEqual(Buffer.from(value, 'latin1'), Buffer.from(cookiePair))) return deny(401);
      const origin = req.headers.origin;
      if ((origin && origin !== `http://${host}`) || req.headers['sec-fetch-site'] === 'cross-site') return deny(403);
    }

    api(req, res, () => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return deny(405);
      let decoded: string;
      try { decoded = decodeURIComponent(pathname); } catch { return deny(400); }
      let f = resolve(dist, '.' + decoded);
      if (f !== dist && !f.startsWith(dist + sep)) return deny(403);
      if (!existsSync(f) || statSync(f).isDirectory()) f = join(dist, 'index.html'); // SPA
      res.setHeader('Content-Type', MIME[extname(f)] ?? 'application/octet-stream');
      res.setHeader('Cache-Control', f.includes(`${sep}assets${sep}`) ? 'private, max-age=31536000, immutable' : 'no-store');
      res.end(req.method === 'HEAD' ? undefined : readFileSync(f));
    });
  });

  const close = () => {
    minecraftRuntime.stopManagedPreviewProcess();
    server.close();
    server.closeAllConnections?.();
  };

  return new Promise((ok, fail) => {
    const tryPort = (port: number, left: number) => {
      server.once('error', (e: NodeJS.ErrnoException) => { if (e.code === 'EADDRINUSE' && left > 0) tryPort(port + 1, left - 1); else fail(e); });
      server.listen(port, '127.0.0.1', () => {
        const a = server.address();
        const actualPort = typeof a === 'object' && a ? a.port : port;
        boundHost = `127.0.0.1:${actualPort}`;
        const url = `http://${boundHost}${sessionMount ?? ''}`;
        ok({ url, close });
      });
    };
    tryPort(o.port ?? (process.env.WF_DESKTOP_PORT ? Number(process.env.WF_DESKTOP_PORT) : 5180), o.port === 0 ? 0 : 20);
  });
}

if (/(?:^|[\\/])(?:standalone\.ts|worldforge-server\.mjs)$/.test(process.argv[1] ?? '')) {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const here = resolve(fileURLToPath(import.meta.url), '..');
  const dist = arg('--dist') ?? process.env.WF_DIST ?? [join(here, 'dist'), join(here, '../dist')].find((d) => existsSync(join(d, 'index.html'))) ?? join(here, 'dist');
  const repoRoot = process.env.WF_ROOT ?? resolve(here, '../../..');
  let shutdown = () => process.exit(0);
  startServer({ dist, repoRoot, port: arg('--port') ? Number(arg('--port')) : undefined }).then(({ url, close }) => {
    shutdown = () => { close(); process.exit(0); };
    process.stdout.write(`WORLDFORGE_READY ${url}\n`);
  }, (e) => { process.stderr.write(`WorldForge server: ${(e as Error).message}\n`); process.exit(1); });
  // O processo pai (desktop) fecha o stdin ao sair: encerra junto, sem processos órfãos.
  if (process.env.WF_DESKTOP === '1') {
    process.stdin.resume();
    process.stdin.on('end', () => shutdown());
    process.stdin.on('close', () => shutdown());
  }
  process.on('SIGTERM', () => shutdown());
  process.on('SIGINT', () => shutdown());
}
