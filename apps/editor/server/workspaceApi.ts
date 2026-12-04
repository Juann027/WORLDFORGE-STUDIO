// API local de arquivos do editor (plugin do Vite). Só escuta em 127.0.0.1 (ver vite.config.ts).
// Pasta: WF_WORKSPACE > ~/.worldforge/config.json > <repo>/workspace (ver workspaceCore.ts). Nunca toca saves do Minecraft.
import type { Search } from './catalog';
type CatalogService = typeof import('./catalog');
import type { Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { renameSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { checkedPath } from '../../../packages/project-core/src/node/apply';
import { migrate, migrationPlan, readUserConfig, resolveWorkspace, shaHex, userConfigFile, writeProjectChecked, writeUserConfig, type Consumer } from './workspaceCore';
// projectService usa project-core (.ts): carregado pelo Vite (ssrLoadModule) só quando a rota é usada.
type Svc = typeof import('./projectService');

const MAX_BODY = 64 * 1024 * 1024;
const ID = /^[a-z0-9_-]{1,64}$/;
const KINDS = new Set(['minecraft', 'full', 'ai', 'delta', 'modified', 'mod', 'patch']);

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
  return checkedPath(root, rel);
}

export function workspaceApi(repoRoot: string): Plugin {
  let loadCatalog: (() => Promise<CatalogService>) | null = null;
  let loadSvc: (() => Promise<Svc>) | null = null;
  const svc = () => { if (!loadSvc) throw new Error('serviço indisponível neste modo (use npm run dev ou a CLI)'); return loadSvc(); };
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
      // 0.9.2 Deterministic Apply: consumidores autorizados explicitamente pelo usuário; plano revisado antes de aplicar.
      if (parts[0] === 'consumers') {
        if (m === 'POST') {
          const c = JSON.parse((await readBody(req)).toString('utf8')) as Consumer & { remove?: boolean };
          const list = (readUserConfig().consumers ?? []).filter((x) => x.name !== c.name);
          if (!c.remove) { if (!existsSync(c.path)) return send(400, { error: `pasta não existe: ${c.path}` }); list.push({ name: c.name, path: c.path, ...(c.layout ? { layout: c.layout } : {}) }); }
          writeUserConfig({ consumers: list });
        }
        const { readLedger } = await svc();
        return send(200, (readUserConfig().consumers ?? []).map((c) => ({ ...c, applies: readLedger(c.path).applies.slice(-5) })));
      }
      if (parts[0] === 'apply' && m === 'POST') {
        const b = JSON.parse((await readBody(req)).toString('utf8'));
        const { applyFor, compactPlan, planFor, rollback, recover } = await svc();
        if (parts[1] === 'plan') return send(200, compactPlan(planFor(root, b)));
        if (parts[1] === 'run') { const r = applyFor(root, b); return send(200, { applyId: r.applyId, written: r.written, deleted: r.deleted, report: r.report }); }
        if (parts[1] === 'recover' || parts[1] === 'rollback') { const c = (readUserConfig().consumers ?? []).find((x) => x.name === b.consumer); if (!c) return send(403, { error: 'consumidor não autorizado' }); return send(200, parts[1] === "recover" ? recover(c.path) : rollback(c.path)); }
      }
      if (parts[0] === 'migrate') {
        const b = m === 'POST' ? JSON.parse((await readBody(req)).toString('utf8')) as { from?: string; projects?: string[] } : {};
        const from = resolve(b.from ?? url.searchParams.get('from') ?? ws.legacy);
        if (m === 'GET') return send(200, { from, to: root, plan: migrationPlan(from, root) });
        if (m === 'POST') return send(200, migrate(from, root, b.projects));
      }
      if (parts[0] === 'catalogs') {
        if (!loadCatalog) return send(503, {error: 'Catalog service requires npm run dev'});
        const {listCatalogs, instances, searchCatalog, configuredBridge, refreshCatalog, catalogStatus} = await loadCatalog();
        // Catalog writes only accept same-origin JSON from the local editor.
        const origin = req.headers.origin;
        if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '') || (origin && origin !== 'http://' + req.headers.host)) return send(403, {error: 'Origin not allowed'});
        if (m === 'GET' && parts.length === 1) return send(200, {catalogs: listCatalogs(root), instances: instances()});
        const id = parts[1];
        if (!ID.test(id ?? '')) return send(400, {error: 'Invalid catalog ID'});
        if (m === 'GET' && parts[2] === 'portable') {
          const {portableCatalog}=await loadCatalog();
          return send(200,portableCatalog(root,id,url.searchParams.getAll('mod'),url.searchParams.getAll('registry'),url.searchParams.getAll('dimension')));
        }
        if (m === 'POST' && parts[2] === 'review' && req.headers['content-type']?.startsWith('application/json')) {
          const {reviewCatalog}=await svc();
          return send(200,reviewCatalog(root,id,(await readBody(req)).toString('utf8')));
        }
        if (m === 'GET' && parts[2] === 'search') {
          const q = Object.fromEntries(url.searchParams) as Search;
          if (q.offset !== undefined) q.offset = Number(q.offset);
          if (q.limit !== undefined) q.limit = Number(q.limit);
          return send(200, searchCatalog(root, id, q));
        }
        const saved = listCatalogs(root).find(c => c.id === id);
        if (m === 'GET' && parts[2] === 'status') {
          if (!saved) return send(404, {error: 'Catalog not synchronized'});
          try { return send(200, await catalogStatus(root, id, configuredBridge(repoRoot, saved.instance))); }
          catch { return send(200, {...saved, online: false}); }
        }
        if (m === 'POST' && parts[2] === 'refresh') {
          if (!req.headers['content-type']?.startsWith('application/json')) return send(415, {error: 'JSON required'});
          const b = JSON.parse((await readBody(req)).toString('utf8'));
          const instance = b.instance ?? saved?.instance ?? 'default';
          return send(200, await refreshCatalog(root, id, configuredBridge(repoRoot, instance), {instance, metadata: b.metadata, jars: b.jars}));
        }
      }
      if (parts[0] === 'bridge-session') {
        const gameDir = url.searchParams.get('gameDir') || readUserConfig().mcInstance || join(repoRoot, 'bridge', 'run', 'client');
        const f = join(gameDir, 'worldforge-bridge', 'session.json');
        return existsSync(f) ? send(200, JSON.parse(readFileSync(f, 'utf8'))) : send(404, { error: `session.json não encontrado em ${f}` });
      }
      if (parts[0] === 'projects') {
        mkdirSync(projects, { recursive: true });
        if (parts.length === 1 && m === 'GET') {
          const list = readdirSync(projects, { withFileTypes: true }).filter((d) => d.isDirectory() && ID.test(d.name) && existsSync(join(projects, d.name, 'worldforge.project.json'))).map((d) => {
            const p = JSON.parse(readFileSync(join(projects, d.name, 'worldforge.project.json'), 'utf8'));
            return { id: d.name, name: p.meta?.name ?? d.name, revision: p.meta?.revision ?? 0 };
          });
          return send(200, list);
        }
        const id = parts[1];
        if (!ID.test(id)) return send(400, { error: 'id inválido' });
        const dir = checkedPath(projects, id);
        const file = { project: 'worldforge.project.json', autosave: 'autosave.json', 'delta-base': 'delta-base.json' } as Record<string, string>;
        const sub = parts[2] ?? 'project';
        if (sub in file && parts.length <= 3) {
          const f = checkedPath(dir, file[sub]);
          if (m === 'GET') return existsSync(f) ? send(200, readFileSync(f), 'application/json') : send(404, { error: 'não encontrado' });
          if (m === 'PUT') {
            const b = await readBody(req); JSON.parse(b.toString('utf8'));
            // 0.9.2: x-wf-expected-sha256 = sha do arquivo que o editor carregou/salvou por último (MCP/CLI podem ter gravado depois).
            const exp = req.headers['x-wf-expected-sha256'];
            if (sub === 'project') {
              if (typeof exp !== 'string' || (exp !== 'absent' && !/^[a-f0-9]{64}$/.test(exp))) return send(409, { error: 'expectedSha256 obrigatório: reabra o projeto antes de salvar' });
              try { writeProjectChecked(dir, b.toString('utf8'), exp === "absent" ? null : exp); } catch (e) { return send(409, { error: String((e as Error).message) }); }
              return send(200, { ok: true, path: f, sha256: shaHex(b) });
            }
            mkdirSync(dir, { recursive: true });
            if (sub === 'autosave') {
              const session = req.headers['x-wf-autosave-session'];
              if (typeof session === 'string' && /^[0-9a-f-]{36}$/.test(session)) {
                const recovery = checkedPath(dir, 'autosaves/' + session + '.json'); mkdirSync(dirname(recovery), { recursive: true });
                writeFileSync(recovery, b);
              }
            }
            writeFileSync(f, b); return send(200, { ok: true, path: f });
          }
        }
        if (sub === 'copy-assets' && m === 'POST') {
          const to = url.searchParams.get('to') ?? '';
          if (!ID.test(to) || existsSync(join(projects, to))) return send(409, { error: 'destino inválido ou existente' });
          mkdirSync(join(projects, to), { recursive: true });
          for (const name of ['assets', 'asset-history']) if (existsSync(join(dir, name))) cpSync(checkedPath(dir, name), checkedPath(projects, to + '/' + name), { recursive: true });
          return send(200, { ok: true });
        }
        if (sub === 'assets') {
          const assets = join(dir, 'assets');
          const f = inside(assets, parts.slice(3).join('/'));
          if (m === 'GET') {
            const hash = url.searchParams.get('sha256');
            if (existsSync(f)) { const b = readFileSync(f); if (!hash || shaHex(b) === hash) return send(200, b, 'application/octet-stream'); }
            if (hash && /^[a-f0-9]{64}$/.test(hash)) { const old = checkedPath(dir, 'asset-history/' + hash); if (existsSync(old)) { const b = readFileSync(old); if (shaHex(b) === hash) return send(200, b, 'application/octet-stream'); } }
            return send(404, { error: 'asset ou hash não encontrado' });
          }
          if (m === 'PUT') {
            const b = await readBody(req); mkdirSync(dirname(f), { recursive: true });
            if (url.searchParams.has('stage')) {
              // Keep reviewed bytes immutable. Project/undo snapshots select a version by hash.
              const hash=shaHex(b), target=existsSync(f)?checkedPath(dir,'asset-history/'+hash):f;
              if(existsSync(f) && shaHex(readFileSync(f))===hash) return send(200,{ok:true});
              mkdirSync(dirname(target),{recursive:true});
              if(!existsSync(target) || shaHex(readFileSync(target))!==hash) {
                const temp=target+'.'+randomUUID()+'.tmp';
                try {writeFileSync(temp,b,{flag:'wx'});renameSync(temp,target);}
                finally {rmSync(temp,{force:true});}
              }
              return send(200,{ok:true});
            }
            if (existsSync(f)) { const old = readFileSync(f), hash = shaHex(old); if (hash !== shaHex(b)) { const history = checkedPath(dir, 'asset-history/' + hash); mkdirSync(dirname(history), { recursive: true }); if (!existsSync(history)) writeFileSync(history, old, { flag: 'wx' }); } }
            writeFileSync(f, b); return send(200, { ok: true });
          }
        }
      }
      if (parts[0] === 'exports' && m === 'POST') {
        const [, id, kind] = parts;
        if (!ID.test(id) || !KINDS.has(kind)) return send(400, { error: 'export inválido' });
        const files = JSON.parse((await readBody(req)).toString('utf8')) as Record<string, { text?: string; base64?: string }>;
        const out = checkedPath(exportsDir, id + '/' + kind);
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
    configureServer: (s) => { loadCatalog = () => s.ssrLoadModule(join(repoRoot, 'apps/editor/server/catalog.ts')) as Promise<CatalogService>; loadSvc = () => s.ssrLoadModule(join(repoRoot, 'apps/editor/server/projectService.ts')) as Promise<Svc>; s.middlewares.use(handler); },
    configurePreviewServer: (s) => { s.middlewares.use(handler); },
  };
}
