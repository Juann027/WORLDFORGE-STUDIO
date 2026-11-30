// API local de arquivos do editor (plugin do Vite). Só escuta em 127.0.0.1 (ver vite.config.ts).
// Pasta: WF_WORKSPACE > ~/.worldforge/config.json > <repo>/workspace (ver workspaceCore.ts). Nunca toca saves do Minecraft.
import type { Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { migrate, migrationPlan, readUserConfig, resolveWorkspace, userConfigFile, writeUserConfig } from './workspaceCore';

const MAX_BODY = 64 * 1024 * 1024;
const ID = /^[a-z0-9_-]{1,64}$/;
const KINDS = new Set(['minecraft', 'full', 'ai', 'delta']);

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = []; let n = 0;
    req.on('data', (c: Buffer) => { n += c.length; if (n > MAX_BODY) { fail(new Error('payload grande demais')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', fail);
  });
}

function inside(root: string, rel: string): string {
  const p = resolve(root, rel);
  if (p !== root && !p.startsWith(root + sep)) throw new Error('caminho fora do workspace');
  return p;
}

export function workspaceApi(repoRoot: string): Plugin {
  const handler = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    // 0.9.1: resolvido a cada requisição (pasta configurável sem reiniciar); nunca move arquivos.
    const ws = resolveWorkspace(repoRoot), root = ws.root;
    const projects = join(root, 'projects');
    const exportsDir = join(root, 'exports');
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (!url.pathname.startsWith('/api/')) return next();
    const send = (status: number, body: unknown, type = 'application/json') => {
      res.statusCode = status; res.setHeader('Content-Type', type);
      res.end(type === 'application/json' ? JSON.stringify(body) : (body as Buffer | string));
    };
    try {
      const parts = url.pathname.slice(5).split('/').map(decodeURIComponent);
      const m = req.method ?? 'GET';
      if (parts[0] === 'health') return send(200, { ok: true, workspace: root });
      if (parts[0] === 'config') {
        if (m === 'POST') { const b = JSON.parse((await readBody(req)).toString('utf8')) as { workspace?: string; mcInstance?: string }; writeUserConfig(b); if (b.workspace) mkdirSync(resolve(b.workspace), { recursive: true }); }
        const now = resolveWorkspace(repoRoot), cfg = readUserConfig();
        return send(200, { workspace: now.root, source: now.source, configFile: userConfigFile(), mcInstance: cfg.mcInstance ?? join(repoRoot, 'bridge', 'run', 'client'), mcInstanceSource: cfg.mcInstance ? 'config' : 'default',
          insideInstall: now.root.startsWith(resolve(repoRoot) + sep), legacy: now.source === 'legacy' ? null : { path: now.legacy, plan: migrationPlan(now.legacy, now.root) } });
      }
      if (parts[0] === 'migrate') {
        const b = m === 'POST' ? JSON.parse((await readBody(req)).toString('utf8')) as { from?: string; projects?: string[] } : {};
        const from = resolve(b.from ?? url.searchParams.get('from') ?? ws.legacy);
        if (m === 'GET') return send(200, { from, to: root, plan: migrationPlan(from, root) });
        if (m === 'POST') return send(200, migrate(from, root, b.projects));
      }
      if (parts[0] === 'bridge-session') {
        const gameDir = url.searchParams.get('gameDir') || readUserConfig().mcInstance || join(repoRoot, 'bridge', 'run', 'client');
        const f = join(gameDir, 'worldforge-bridge', 'session.json');
        return existsSync(f) ? send(200, JSON.parse(readFileSync(f, 'utf8'))) : send(404, { error: `session.json não encontrado em ${f}` });
      }
      if (parts[0] === 'projects') {
        mkdirSync(projects, { recursive: true });
        if (parts.length === 1 && m === 'GET') {
          const list = readdirSync(projects, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(projects, d.name, 'worldforge.project.json'))).map((d) => {
            const p = JSON.parse(readFileSync(join(projects, d.name, 'worldforge.project.json'), 'utf8'));
            return { id: d.name, name: p.meta?.name ?? d.name, revision: p.meta?.revision ?? 0 };
          });
          return send(200, list);
        }
        const id = parts[1];
        if (!ID.test(id)) return send(400, { error: 'id inválido' });
        const dir = join(projects, id);
        const file = { project: 'worldforge.project.json', autosave: 'autosave.json', 'delta-base': 'delta-base.json' } as Record<string, string>;
        const sub = parts[2] ?? 'project';
        if (sub in file && parts.length <= 3) {
          const f = join(dir, file[sub]);
          if (m === 'GET') return existsSync(f) ? send(200, readFileSync(f), 'application/json') : send(404, { error: 'não encontrado' });
          if (m === 'PUT') { const b = await readBody(req); JSON.parse(b.toString('utf8')); mkdirSync(dir, { recursive: true }); writeFileSync(f, b); return send(200, { ok: true, path: f }); }
        }
        if (sub === 'copy-assets' && m === 'POST') {
          const to = url.searchParams.get('to') ?? '';
          if (!ID.test(to) || existsSync(join(projects, to))) return send(409, { error: 'destino inválido ou existente' });
          mkdirSync(join(projects, to), { recursive: true });
          if (existsSync(join(dir, 'assets'))) cpSync(join(dir, 'assets'), join(projects, to, 'assets'), { recursive: true });
          return send(200, { ok: true });
        }
        if (sub === 'assets') {
          const assets = join(dir, 'assets');
          const f = inside(assets, parts.slice(3).join('/'));
          if (m === 'GET') return existsSync(f) ? send(200, readFileSync(f), 'application/octet-stream') : send(404, { error: 'não encontrado' });
          if (m === 'PUT') { const b = await readBody(req); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, b); return send(200, { ok: true }); }
        }
      }
      if (parts[0] === 'exports' && m === 'POST') {
        const [, id, kind] = parts;
        if (!ID.test(id) || !KINDS.has(kind)) return send(400, { error: 'export inválido' });
        const files = JSON.parse((await readBody(req)).toString('utf8')) as Record<string, { text?: string; base64?: string }>;
        const out = join(exportsDir, id, kind);
        rmSync(out, { recursive: true, force: true });
        for (const [rel, c] of Object.entries(files)) {
          const f = inside(out, rel);
          mkdirSync(dirname(f), { recursive: true });
          writeFileSync(f, c.base64 !== undefined ? Buffer.from(c.base64, 'base64') : (c.text ?? ''));
        }
        return send(200, { ok: true, path: out, count: Object.keys(files).length });
      }
      send(404, { error: 'rota inexistente' });
    } catch (e) {
      send(500, { error: String((e as Error).message ?? e) });
    }
  };
  return {
    name: 'worldforge-workspace-api',
    configureServer: (s) => { s.middlewares.use(handler); },
    configurePreviewServer: (s) => { s.middlewares.use(handler); },
  };
}
