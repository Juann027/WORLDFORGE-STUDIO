// Núcleo do workspace (0.9.1), sem Vite: pasta persistente por usuário e migração explícita de workspaces antigos.
// Regras: nunca move nem sobrescreve; cópia arquivo a arquivo (COPYFILE_EXCL) com sha256 conferido; conflito = projeto pulado.
import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export interface UserConfig { workspace?: string; mcInstance?: string }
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
  const src = join(resolve(from), 'projects');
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
    const src = join(resolve(from), 'projects', it.id), dst = join(resolve(to), 'projects', it.id);
    const list = files(src);
    try {
      for (const f of list) {
        const t = join(dst, f);
        if (!resolve(t).startsWith(resolve(dst) + sep)) throw new Error(`caminho fora do projeto: ${f}`);
        mkdirSync(dirname(t), { recursive: true });
        copyFileSync(join(src, f), t, constants.COPYFILE_EXCL);
        if (sha(join(src, f)) !== sha(t)) throw new Error(`hash divergente após cópia: ${f}`);
        res.verified++;
      }
      // Binários guardados (NBT etc.): sha256 do projeto confere com os bytes copiados.
      const pj = join(dst, 'worldforge.project.json');
      if (existsSync(pj)) {
        const p = JSON.parse(readFileSync(pj, 'utf8')) as { assets?: { path: string; sha256: string; stored?: boolean }[] };
        for (const a of p.assets ?? []) {
          if (!a.stored) continue;
          const f = join(dst, 'assets', a.path);
          // Já estava ausente/divergente no workspace antigo: copiado como estava, o editor bloqueia exports até reimportar.
          if (!existsSync(f)) { res.warnings.push(`${it.id}: asset ausente no workspace antigo: ${a.path}`); continue; }
          if (sha(f) !== a.sha256) { res.warnings.push(`${it.id}: sha256 do asset diverge do projeto: ${a.path}`); continue; }
          res.assetsChecked++;
        }
      }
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
