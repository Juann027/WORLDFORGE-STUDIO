// Deterministic Apply (0.9.2): aplica um pacote AI Context/Delta a um projeto consumidor local (mod ou datapack).
// Só Node (fs). Regras: planejar antes de escrever; qualquer conflito interrompe ANTES da primeira escrita; nunca
// sobrescreve arquivo desconhecido; remoção só com autorização explícita; só recursos data/ e assets/ (nunca Java);
// backup + relatório + rollback verificado por sha256. Nunca faz commit/push.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

export const STATE_DIR = '.worldforge';
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
/** Caminhos aceitos no pacote: recursos de pack. Binários: só Structure NBT (mesma regra do Bridge). */
const RES = /^(data|assets)\/[a-z0-9_.-]+\/[a-z0-9_./-]+\.(json|mcmeta)$/;
const BIN = /^data\/[a-z0-9_.-]+\/structure\/[a-z0-9_./-]+\.nbt$/;
export const isAllowedPath = (p: string) => !p.includes('..') && !p.includes('//') && !p.startsWith('/') && (RES.test(p) || BIN.test(p));

export type Layout = 'mod' | 'datapack';
export interface PackageOp { op: 'add' | 'modify' | 'remove' | 'write'; path: string; sha256?: string; baseSha256?: string }
export interface Pkg { kind: 'worldforge-ai-context' | 'worldforge-delta'; dir: string; manifest: Record<string, unknown>; ops: PackageOp[]; projectSha256: string; baseProjectSha256?: string; namespace: string; dependencies: { id: string; kind: string; versionRange?: string }[] }
export type Action = 'create' | 'update' | 'delete' | 'skip';
export interface PlannedOp { path: string; target: string; action: Action; sha256?: string; beforeSha256?: string; binary?: boolean; bytes?: number }
export interface Conflict { path: string; reason: string }
export interface Plan {
  planSha256: string; package: { kind: string; projectSha256: string; baseProjectSha256?: string }; consumer: string; layout: Layout;
  ops: PlannedOp[]; conflicts: Conflict[]; warnings: string[]; needsAuthorization: string[];
  summary: { create: number; update: number; delete: number; skip: number };
}
export interface Ledger { formatVersion: 1; projectSha256?: string; namespace?: string; files: Record<string, string>; applies: string[] }

/** Lê e valida um pacote exportado (manifest.json + files/**): sha256 de cada arquivo de origem confere com o manifesto. */
export function readPackage(dir: string): Pkg {
  const mf = join(dir, 'manifest.json');
  if (!existsSync(mf)) throw new Error(`pacote sem manifest.json: ${dir}`);
  const m = JSON.parse(readFileSync(mf, 'utf8')) as Record<string, any>;
  if ((m.kind !== 'worldforge-ai-context' && m.kind !== 'worldforge-delta') || m.formatVersion !== 1) throw new Error(`pacote não suportado: ${m.kind} v${m.formatVersion}`);
  const ops: PackageOp[] = (m.operations ?? []).map((o: PackageOp) => ({ op: o.op, path: o.path, sha256: o.sha256, baseSha256: o.baseSha256 }));
  for (const o of ops) {
    if (!isAllowedPath(o.path)) throw new Error(`caminho não permitido no pacote: ${o.path}`);
    if (o.op === 'remove') continue;
    const f = join(dir, 'files', o.path);
    if (!existsSync(f)) throw new Error(`arquivo de origem ausente: files/${o.path}`);
    if (sha(readFileSync(f)) !== o.sha256) throw new Error(`sha256 de origem diverge do manifesto: files/${o.path}`);
  }
  return {
    kind: m.kind, dir, manifest: m, ops,
    projectSha256: m.kind === 'worldforge-delta' ? m.current?.sha256 : m.project?.sha256,
    baseProjectSha256: m.kind === 'worldforge-delta' ? m.base?.sha256 : undefined,
    namespace: m.namespace ?? m.project?.namespace ?? '', dependencies: m.dependencies ?? [],
  };
}

export function detectLayout(consumer: string): Layout | null {
  if (existsSync(join(consumer, 'src', 'main', 'resources'))) return 'mod';
  if (existsSync(join(consumer, 'pack.mcmeta'))) return 'datapack';
  return null;
}
const prefixOf = (layout: Layout) => (layout === 'mod' ? 'src/main/resources/' : '');

export function readLedger(consumer: string): Ledger {
  try { return JSON.parse(readFileSync(join(consumer, STATE_DIR, 'ledger.json'), 'utf8')); } catch { return { formatVersion: 1, files: {}, applies: [] }; }
}

/** Nenhum componente existente do caminho (a partir do consumidor) pode ser link simbólico. */
function linkFree(consumer: string, rel: string): boolean {
  let cur = resolve(consumer);
  for (const part of rel.split('/')) {
    cur = join(cur, part);
    if (!existsSync(cur)) return true;
    if (lstatSync(cur).isSymbolicLink()) return false;
  }
  return true;
}
const fileSha = (f: string) => (existsSync(f) && lstatSync(f).isFile() ? sha(readFileSync(f)) : null);

/** Dependências de mod do pacote declaradas no neoforge.mods.toml do consumidor (layout mod). */
function dependencyIssues(consumer: string, layout: Layout, pkg: Pkg): string[] {
  const mods = pkg.dependencies.filter((d) => d.kind === 'mod').map((d) => d.id);
  if (!mods.length) return [];
  if (layout !== 'mod') return [`datapack: confira manualmente que os mods ${mods.join(', ')} estão instalados no mundo.`];
  const toml = join(consumer, 'src', 'main', 'resources', 'META-INF', 'neoforge.mods.toml');
  const text = existsSync(toml) ? readFileSync(toml, 'utf8') : '';
  return mods.filter((id) => !new RegExp(`modId\\s*=\\s*"${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(text)).map((id) => `dependência ${id} não declarada em META-INF/neoforge.mods.toml`);
}

export interface PlanOptions { layout?: Layout; allowRemove?: boolean; allowMissingDeps?: boolean }
/** Plano determinístico (não escreve nada). */
export function planApply(pkg: Pkg, consumerDir: string, o: PlanOptions = {}): Plan {
  const consumer = resolve(consumerDir);
  if (!existsSync(consumer) || !lstatSync(consumer).isDirectory()) throw new Error(`projeto consumidor não encontrado: ${consumer}`);
  const layout = o.layout ?? detectLayout(consumer);
  if (!layout) throw new Error('layout do consumidor não detectado: use --layout mod|datapack (mod = src/main/resources; datapack = pack.mcmeta)');
  const ledger = readLedger(consumer);
  const ops: PlannedOp[] = [], conflicts: Conflict[] = [], warnings: string[] = [], needsAuthorization: string[] = [];
  if (pkg.baseProjectSha256 && ledger.projectSha256 && ledger.projectSha256 !== pkg.baseProjectSha256)
    conflicts.push({ path: '(projeto)', reason: `delta parte de ${pkg.baseProjectSha256.slice(0, 12)}, mas o consumidor está em ${ledger.projectSha256.slice(0, 12)}` });
  if (pkg.namespace && ledger.namespace && pkg.namespace !== ledger.namespace) conflicts.push({ path: '(projeto)', reason: `namespace ${pkg.namespace} ≠ ${ledger.namespace} já aplicado` });
  for (const d of dependencyIssues(consumer, layout, pkg)) { if (layout === 'datapack' || o.allowMissingDeps) warnings.push(d); else conflicts.push({ path: '(dependências)', reason: `${d} (--allow-missing-deps para prosseguir)` }); }
  for (const p of pkg.ops) {
    const rel = prefixOf(layout) + p.path;
    const target = resolve(consumer, rel);
    const binary = BIN.test(p.path);
    const add = (action: Action, extra: Partial<PlannedOp> = {}) => ops.push({ path: p.path, target: rel, action, ...(p.sha256 ? { sha256: p.sha256 } : {}), ...(binary ? { binary } : {}), ...extra });
    if (!target.startsWith(consumer + sep) || !linkFree(consumer, rel)) { conflicts.push({ path: p.path, reason: 'caminho fora do consumidor ou através de link simbólico' }); continue; }
    if (layout === 'datapack' && p.path.startsWith('assets/')) { conflicts.push({ path: p.path, reason: 'assets/ exige resourcepack ou mod (layout datapack)' }); continue; }
    if (existsSync(target) && !lstatSync(target).isFile()) { conflicts.push({ path: p.path, reason: 'destino existe e não é arquivo' }); continue; }
    const cur = fileSha(target);
    const known = ledger.files[rel];
    if (p.op === 'remove') {
      if (cur === null) { add('skip'); continue; }
      if (cur !== p.baseSha256 && cur !== known) { conflicts.push({ path: p.path, reason: `remoção: destino ${cur.slice(0, 12)} ≠ baseSha256 ${String(p.baseSha256).slice(0, 12)} (editado fora do WorldForge)` }); continue; }
      if (!o.allowRemove) needsAuthorization.push(p.path);
      add('delete', { beforeSha256: cur });
      continue;
    }
    if (cur === p.sha256) { add('skip'); continue; }
    if (cur === null) {
      if (p.op === 'modify') warnings.push(`${p.path}: MODIFY com destino ausente → será criado`);
      add('create', { bytes: lstatSync(join(pkg.dir, 'files', p.path)).size });
      continue;
    }
    // Existe e difere: só atualiza o que o WorldForge escreveu (ledger) ou a base declarada no Delta.
    const expected = p.op === 'modify' ? p.baseSha256 : known;
    if (cur === expected || cur === known) add('update', { beforeSha256: cur, bytes: lstatSync(join(pkg.dir, 'files', p.path)).size });
    else conflicts.push({ path: p.path, reason: known || p.baseSha256 ? `destino ${cur.slice(0, 12)} foi editado (esperado ${String(expected ?? known).slice(0, 12)})` : 'arquivo desconhecido no destino (não criado pelo WorldForge): não sobrescrito' });
  }
  const summary = { create: 0, update: 0, delete: 0, skip: 0 };
  for (const op of ops) summary[op.action]++;
  const core = { package: { kind: pkg.kind, projectSha256: pkg.projectSha256, ...(pkg.baseProjectSha256 ? { baseProjectSha256: pkg.baseProjectSha256 } : {}) }, consumer, layout, ops, conflicts, warnings, needsAuthorization: o.allowRemove ? [] : needsAuthorization, summary };
  return { planSha256: sha(JSON.stringify({ ...core, consumer: undefined })), ...core };
}

export interface ApplyResult { applyId: string; plan: Plan; report: string; backup: string; written: number; deleted: number }
export interface ApplyOptions extends PlanOptions { expectPlanSha256?: string }

/** Lock exclusivo por consumidor: impede aplicações/rollbacks concorrentes. */
function withLock<T>(consumer: string, f: () => T): T {
  const dir = join(consumer, STATE_DIR);
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, 'apply.lock');
  let fd: number;
  try { fd = openSync(lock, 'wx'); } catch { throw new Error(`outra aplicação em andamento (${lock}); se travou, apague o arquivo`); }
  try { writeFileSync(fd, String(process.pid)); return f(); } finally { closeSync(fd); unlinkSync(lock); }
}
function atomicWrite(f: string, b: Uint8Array) {
  mkdirSync(dirname(f), { recursive: true });
  const tmp = `${f}.wf-tmp-${randomBytes(4).toString('hex')}`;
  writeFileSync(tmp, b); renameSync(tmp, f);
}

export function apply(pkg: Pkg, consumerDir: string, o: ApplyOptions = {}): ApplyResult {
  const consumer = resolve(consumerDir);
  return withLock(consumer, () => {
    const plan = planApply(pkg, consumer, o);
    if (o.expectPlanSha256 && o.expectPlanSha256 !== plan.planSha256) throw new Error(`plano mudou desde a revisão (${o.expectPlanSha256.slice(0, 12)} → ${plan.planSha256.slice(0, 12)}): revise de novo`);
    if (plan.conflicts.length) throw Object.assign(new Error(`conflitos (${plan.conflicts.length}); nada foi escrito:\n${plan.conflicts.map((c) => `- ${c.path}: ${c.reason}`).join('\n')}`), { plan });
    if (plan.needsAuthorization.length) throw Object.assign(new Error(`remoções exigem autorização explícita (--allow-remove): ${plan.needsAuthorization.join(', ')}`), { plan });
    const applyId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`;
    const state = join(consumer, STATE_DIR), backup = join(state, 'backups', applyId);
    const ledger = readLedger(consumer), ledgerBefore = structuredClone(ledger);
    mkdirSync(backup, { recursive: true });
    // Backup antes de qualquer escrita.
    const done: { action: Action; target: string; beforeSha256?: string; afterSha256?: string }[] = [];
    for (const op of plan.ops) if (op.action === 'update' || op.action === 'delete') atomicWrite(join(backup, 'files', op.target), readFileSync(join(consumer, op.target)));
    writeFileSync(join(backup, 'backup.json'), JSON.stringify({ applyId, plan, ledgerBefore }, null, 2));
    let written = 0, deleted = 0;
    for (const op of plan.ops) {
      const t = join(consumer, op.target);
      if (op.action === 'create' || op.action === 'update') {
        atomicWrite(t, readFileSync(join(pkg.dir, 'files', op.path)));
        ledger.files[op.target] = op.sha256!; written++;
        done.push({ action: op.action, target: op.target, beforeSha256: op.beforeSha256, afterSha256: op.sha256 });
      } else if (op.action === 'delete') {
        rmSync(t); delete ledger.files[op.target]; deleted++;
        done.push({ action: 'delete', target: op.target, beforeSha256: op.beforeSha256 });
      } else if (op.sha256) ledger.files[op.target] = op.sha256;
    }
    ledger.projectSha256 = pkg.projectSha256; ledger.namespace = pkg.namespace || ledger.namespace; ledger.applies.push(applyId);
    writeFileSync(join(backup, 'done.json'), JSON.stringify(done, null, 2));
    atomicWrite(join(state, 'ledger.json'), new TextEncoder().encode(JSON.stringify(ledger, null, 2)));
    const report = join(state, 'reports', `${applyId}.json`);
    mkdirSync(dirname(report), { recursive: true });
    writeFileSync(report, JSON.stringify({ applyId, package: plan.package, layout: plan.layout, summary: plan.summary, warnings: plan.warnings, ops: done }, null, 2));
    return { applyId, plan, report, backup, written, deleted };
  });
}

/** Desfaz a última aplicação (ou `id`): confere que cada arquivo ainda é o que o WorldForge escreveu; senão interrompe sem escrever. */
export function rollback(consumerDir: string, id?: string): { applyId: string; restored: number; removed: number } {
  const consumer = resolve(consumerDir);
  return withLock(consumer, () => {
    const ledger = readLedger(consumer);
    const applyId = id ?? ledger.applies[ledger.applies.length - 1];
    if (!applyId) throw new Error('nenhuma aplicação registrada neste consumidor');
    if (ledger.applies[ledger.applies.length - 1] !== applyId) throw new Error(`só a última aplicação pode ser desfeita (${ledger.applies[ledger.applies.length - 1]})`);
    const backup = join(consumer, STATE_DIR, 'backups', applyId);
    const done = JSON.parse(readFileSync(join(backup, 'done.json'), 'utf8')) as { action: Action; target: string; beforeSha256?: string; afterSha256?: string }[];
    const { ledgerBefore } = JSON.parse(readFileSync(join(backup, 'backup.json'), 'utf8')) as { ledgerBefore: Ledger };
    const conflicts: string[] = [];
    for (const d of done) {
      const cur = fileSha(join(consumer, d.target));
      if (d.action === 'delete' ? cur !== null : cur !== d.afterSha256) conflicts.push(`${d.target}: alterado depois da aplicação`);
      if (d.action !== 'create' && !existsSync(join(backup, 'files', d.target))) conflicts.push(`${d.target}: backup ausente`);
      else if (d.action !== 'create' && sha(readFileSync(join(backup, 'files', d.target))) !== d.beforeSha256) conflicts.push(`${d.target}: backup corrompido`);
    }
    if (conflicts.length) throw new Error(`rollback interrompido; nada foi alterado:\n- ${conflicts.join('\n- ')}`);
    let restored = 0, removed = 0;
    for (const d of [...done].reverse()) {
      const t = join(consumer, d.target);
      if (d.action === 'create') { rmSync(t); removed++; } else { atomicWrite(t, readFileSync(join(backup, 'files', d.target))); restored++; }
    }
    atomicWrite(join(consumer, STATE_DIR, 'ledger.json'), new TextEncoder().encode(JSON.stringify({ ...ledgerBefore, applies: ledger.applies.slice(0, -1) }, null, 2)));
    renameSync(backup, `${backup}.rolled-back`);
    return { applyId, restored, removed };
  });
}

/** Formatação curta para humanos/agentes. */
export function planText(p: Plan): string {
  const L = [`plano ${p.planSha256.slice(0, 16)} · ${p.package.kind} → ${p.consumer} (${p.layout})`, `criar ${p.summary.create} · atualizar ${p.summary.update} · excluir ${p.summary.delete} · inalterados ${p.summary.skip}`];
  for (const o of p.ops) if (o.action !== 'skip') L.push(`  ${o.action.toUpperCase().padEnd(6)} ${o.target}${o.binary ? ' (binário)' : ''}`);
  for (const c of p.conflicts) L.push(`  CONFLITO ${c.path}: ${c.reason}`);
  for (const a of p.needsAuthorization) L.push(`  AUTORIZAR REMOÇÃO ${a} (--allow-remove)`);
  for (const w of p.warnings) L.push(`  aviso: ${w}`);
  return L.join('\n');
}
export const listBackups = (consumer: string) => { const d = join(resolve(consumer), STATE_DIR, 'backups'); return existsSync(d) ? readdirSync(d).sort() : []; };
