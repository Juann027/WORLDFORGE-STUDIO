// Núcleo do workspace (0.9.1), sem Vite: pasta persistente por usuário e migração explícita de workspaces antigos.
// Regras: nunca move nem sobrescreve; cópia arquivo a arquivo (COPYFILE_EXCL) com sha256 conferido; conflito = projeto pulado.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { checkedPath } from '../../../packages/project-core/src/node/apply';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export interface Consumer { name: string; path: string; layout?: 'mod' | 'datapack' }
export interface UserConfig { workspace?: string; mcInstance?: string; catalogInstances?: Record<string, string>; consumers?: Consumer[]; mcp?: { allowWrite?: boolean } }
export const wfHome = () => resolve(process.env.WF_HOME ?? join(homedir(), '.worldforge'));
export const userConfigFile = () => join(wfHome(), 'config.json');

export function readUserConfig(): UserConfig {
  try { const c = JSON.parse(readFileSync(userConfigFile(), 'utf8')); return typeof c === 'object' && c ? c : {}; } catch { return {}; }
}
export function writeUserConfig(patch: UserConfig): UserConfig {
  const next = { ...readUserConfig(), ...patch };
  for (const k of ['workspace', 'mcInstance'] as const) {
    const v = next[k];
    if (v === undefined || v === '') { delete next[k]; continue; }
    if (!isAbsolute(v)) throw new Error(`${k}: use um caminho absoluto`);
    next[k] = resolve(v);
  }
  if (next.catalogInstances) for (const [id, path] of Object.entries(next.catalogInstances)) {
    if (!/^[a-z0-9_-]{1,64}$/.test(id) || id === "default" || typeof path !== "string" || !isAbsolute(path)) throw new Error("Invalid catalog instance");
    next.catalogInstances[id] = resolve(path);
  }
  if (next.consumers) next.consumers = next.consumers.map((c) => {
    if (!/^[A-Za-z0-9_. -]{1,64}$/.test(c.name) || !isAbsolute(c.path)) throw new Error(`consumidor inválido: ${c.name} (nome simples + caminho absoluto)`);
    return { name: c.name, path: resolve(c.path), ...(c.layout ? { layout: c.layout } : {}) };
  });
  mkdirSync(wfHome(), { recursive: true });
  writeFileSync(userConfigFile(), JSON.stringify(next, null, 2));
  return next;
}

/** Ordem: WF_WORKSPACE > ~/.worldforge/config.json > <repo>/workspace (legado, dentro da versão instalada). */
export function resolveWorkspace(repoRoot: string): { root: string; source: 'env' | 'config' | 'legacy'; legacy: string } {
  const legacy = resolve(join(repoRoot, 'workspace'));
  if (process.env.WF_WORKSPACE) return { root: resolve(process.env.WF_WORKSPACE), source: 'env', legacy };
  const c = readUserConfig();
  if (c.workspace) return { root: resolve(c.workspace), source: 'config', legacy };
  return { root: legacy, source: 'legacy', legacy };
}

const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
/** Arquivos regulares (sem seguir links) de uma pasta, relativos. */
function files(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(p); else if (e.isFile()) out.push(relative(dir, p));
    }
  };
  if (existsSync(dir) && lstatSync(dir).isDirectory()) walk(dir);
  return out.sort();
}

export interface MigrationItem { id: string; files: number; bytes: number; conflict: boolean; reason?: string }
export function migrationPlan(from: string, to: string): MigrationItem[] {
  const src = checkedPath(from, 'projects');
  checkedPath(to, 'projects');
  if (resolve(from) === resolve(to)) return [];
  if (!existsSync(src)) return [];
  return readdirSync(src, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.isSymbolicLink() && /^[a-z0-9_-]{1,64}$/.test(d.name)).map((d) => {
    const fs = files(join(src, d.name));
    const conflict = existsSync(join(to, 'projects', d.name));
    return { id: d.name, files: fs.length, bytes: fs.reduce((n, f) => n + lstatSync(join(src, d.name, f)).size, 0), conflict, ...(conflict ? { reason: 'já existe no workspace atual (nada é sobrescrito)' } : {}) };
  });
}

export interface MigrationResult { warnings: string[]; copied: string[]; skipped: { id: string; reason: string }[]; verified: number; assetsChecked: number; report: string }
/** Copia projetos (projeto, autosave, base do Delta, assets/NBT) do workspace antigo. Original intacto. */
export function migrate(from: string, to: string, ids?: string[]): MigrationResult {
  const res: MigrationResult = { warnings: [], copied: [], skipped: [], verified: 0, assetsChecked: 0, report: '' };
  const plan = migrationPlan(from, to);
  for (const it of plan) {
    if (ids && !ids.includes(it.id)) continue;
    if (it.conflict) { res.skipped.push({ id: it.id, reason: it.reason! }); continue; }
    const src = checkedPath(from, 'projects/' + it.id), final = checkedPath(to, 'projects/' + it.id);
    const dst = checkedPath(to, 'projects/.migration-' + it.id + '-' + randomBytes(6).toString('hex'));
    const list = files(src);
    try {
      for (const f of list) {
        const t = checkedPath(dst, f.split(sep).join('/'));
        if (!resolve(t).startsWith(resolve(dst) + sep)) throw new Error(`caminho fora do projeto: ${f}`);
        mkdirSync(dirname(t), { recursive: true });
        copyFileSync(checkedPath(src, f.split(sep).join('/')), t, constants.COPYFILE_EXCL);
        if (sha(join(src, f)) !== sha(t)) throw new Error(`hash divergente após cópia: ${f}`);
        res.verified++;
      }
      // Binários guardados (NBT etc.): sha256 do projeto confere com os bytes copiados.
      const pj = join(dst, 'worldforge.project.json');
      if (existsSync(pj)) {
        const p = JSON.parse(readFileSync(pj, 'utf8')) as { assets?: { path: string; sha256: string; stored?: boolean }[] };
        for (const a of p.assets ?? []) {
          if (!a.stored) continue;
          const f = checkedPath(dst, 'assets/' + a.path);
          const historical=/^[a-f0-9]{64}$/.test(a.sha256)?checkedPath(dst,'asset-history/'+a.sha256):undefined;
          if(historical && existsSync(historical) && sha(historical)===a.sha256) {res.assetsChecked++;continue;}
          // Já estava ausente/divergente no workspace antigo: copiado como estava, o editor bloqueia exports até reimportar.
          if (!existsSync(f)) { res.warnings.push(`${it.id}: asset ausente no workspace antigo: ${a.path}`); continue; }
          if (sha(f) !== a.sha256) { res.warnings.push(`${it.id}: sha256 do asset diverge do projeto: ${a.path}`); continue; }
          res.assetsChecked++;
        }
      }
      if (existsSync(final)) throw new Error('destino já existe');
      renameSync(dst, final);
      res.copied.push(it.id);
    } catch (e) {
      res.skipped.push({ id: it.id, reason: `${(e as Error).message} (cópia parcial mantida em ${dst} para inspeção; original intacto)` });
    }
  }
  mkdirSync(join(to, 'migrations'), { recursive: true });
  res.report = join(to, 'migrations', `migration-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(res.report, JSON.stringify({ from: resolve(from), to: resolve(to), ...res }, null, 2));
  return res;
}

// ---------------------------------------------------------------- 0.9.2: acesso compartilhado (API do editor, MCP, CLI)
export const PROJECT_ID = /^[a-z0-9_-]{1,64}$/;
export const shaHex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
export function projectDir(root: string, id: string): string {
  if (!PROJECT_ID.test(id)) throw new Error(`id de projeto inválido: ${id}`);
  return checkedPath(root, 'projects/' + id);
}
/** Destino autorizado (listado em ~/.worldforge/config.json › consumers). Nunca aceita caminho arbitrário. */
export function authorizedConsumer(name: string): Consumer {
  const c = (readUserConfig().consumers ?? []).find((x) => x.name === name);
  if (!c) throw new Error(`consumidor "${name}" não autorizado: adicione-o em ${userConfigFile()} (consumers) ou pela interface`);
  return c;
}
/** Lock exclusivo de escrita por projeto (MCP/CLI/API): impede gravações concorrentes. */
export function withProjectLock<T>(dir: string, f: () => T): T {
  checkedPath(dir); mkdirSync(dir, { recursive: true });
  const lock = checkedPath(dir, '.write.lock');
  let fd: number;
  try { fd = openSync(lock, 'wx'); } catch { throw new Error('projeto em gravação por outro processo; tente de novo'); }
  try { return f(); } finally { closeSync(fd); unlinkSync(lock); }
}
/** Grava o JSON do projeto só se o arquivo atual tiver o sha256 esperado (proteção contra alterações concorrentes). */
export function writeProjectChecked(dir: string, text: string, expectedSha256: string | null): string {
  return withProjectLock(dir, () => {
    const f = checkedPath(dir, 'worldforge.project.json');
    const cur = existsSync(f) ? shaHex(readFileSync(f)) : null;
    if (cur !== expectedSha256) throw Object.assign(new Error(`projeto alterado no disco (sha256 ${cur?.slice(0, 12)} ≠ esperado ${expectedSha256?.slice(0, 12) ?? "ausente"}): recarregue antes de gravar`), { code: 'CONFLICT' });
    const tmp = `${f}.tmp-${process.pid}`;
    writeFileSync(tmp, text, { flag: 'wx' });
    try { if ((existsSync(f) ? shaHex(readFileSync(checkedPath(dir, 'worldforge.project.json'))) : null) !== expectedSha256) throw new Error('projeto alterado no disco'); renameSync(tmp, f); } finally { if (existsSync(tmp)) unlinkSync(tmp); }
    return shaHex(text);
  });
}
