// Deterministic Apply (0.9.2): aplica um pacote AI Context/Delta a um projeto consumidor local (mod ou datapack).
// Só Node (fs). Regras: planejar antes de escrever; qualquer conflito interrompe ANTES da primeira escrita; nunca
// sobrescreve arquivo desconhecido; remoção só com autorização explícita; só recursos data/ e assets/ (nunca Java);
// backup + relatório + rollback verificado por sha256. Nunca faz commit/push.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, parse, relative, resolve, sep } from 'node:path';

export const STATE_DIR = '.worldforge';
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
/** Caminhos aceitos no pacote: recursos de pack. Binários: só Structure NBT (mesma regra do Bridge). */
const RES = /^(data|assets)\/[a-z0-9_.-]+\/[a-z0-9_./-]+\.(json|mcmeta)$/;
const BIN = /^data\/[a-z0-9_.-]+\/structure\/[a-z0-9_./-]+\.nbt$/;
export const isAllowedPath = (p: string) => typeof p === 'string' && p.split('/').every((part) => part !== '.' && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) && !p.includes('..') && !p.includes('//') && !p.startsWith('/') && (RES.test(p) || BIN.test(p));

export type Layout = 'mod' | 'datapack';
export interface PackageOp { op: 'add' | 'modify' | 'remove' | 'write'; path: string; sha256?: string; baseSha256?: string }
export interface Pkg { kind: 'worldforge-ai-context' | 'worldforge-delta'; dir: string; manifest: Record<string, unknown>; ops: PackageOp[]; projectSha256: string; baseProjectSha256?: string; namespace: string; dependencies: { id: string; kind: string; versionRange?: string }[] }
export type Action = 'create' | 'update' | 'delete' | 'skip';
export interface PlannedOp { path: string; target: string; action: Action; sha256?: string; beforeSha256?: string; binary?: boolean; bytes?: number }
export interface Conflict { path: string; reason: string; adoptSha256?: string }
export interface Plan {
  planSha256: string; package: { kind: string; projectSha256: string; baseProjectSha256?: string }; consumer: string; layout: Layout;
  ops: PlannedOp[]; conflicts: Conflict[]; warnings: string[]; needsAuthorization: string[];
  summary: { create: number; update: number; delete: number; skip: number };
}
export interface Ledger { formatVersion: 1; projectSha256?: string; namespace?: string; files: Record<string, string>; applies: string[] }

/** Lê e valida um pacote exportado (manifest.json + files/**): sha256 de cada arquivo de origem confere com o manifesto. */
export function readPackage(dir: string): Pkg {
  const mf = checkedPath(dir, 'manifest.json');
  if (!existsSync(mf)) throw new Error(`pacote sem manifest.json: ${dir}`);
  const m = JSON.parse(readFileSync(mf, 'utf8')) as Record<string, any>;
  if ((m.kind !== 'worldforge-ai-context' && m.kind !== 'worldforge-delta') || m.formatVersion !== 1) throw new Error(`pacote não suportado: ${m.kind} v${m.formatVersion}`);
  if (!Array.isArray(m.operations) || !validHash(m.kind === "worldforge-delta" ? m.current?.sha256 : m.project?.sha256) || (m.kind === "worldforge-delta" && !validHash(m.base?.sha256))) throw new Error("manifesto inválido");
  const ops: PackageOp[] = m.operations.map((o: PackageOp) => ({ op: o.op, path: o.path, sha256: o.sha256, baseSha256: o.baseSha256 }));
  const seen = new Set<string>();
  for (const o of ops) {
    if (!['add', 'modify', 'remove', 'write'].includes(o.op)) throw new Error('operacao invalida');
    if (seen.has(o.path)) throw new Error('caminho duplicado no pacote: ' + o.path);
    seen.add(o.path);
    if (o.op !== 'remove' && !validHash(o.sha256)) throw new Error('sha256 invalido: ' + o.path);
    if ((o.op === 'modify' || o.op === 'remove') && !validHash(o.baseSha256)) throw new Error('baseSha256 invalido: ' + o.path);
    if (!isAllowedPath(o.path)) throw new Error(`caminho não permitido no pacote: ${o.path}`);
    if (o.op === 'remove') { if (o.sha256 !== undefined) throw new Error('REMOVE não deve ter sha256 de saída'); continue; }
    const f = checkedPath(dir, 'files/' + o.path);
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

const validHash = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const validId = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9-]+$/.test(v);
const validTarget = (p: string) => isAllowedPath(p) || (p.startsWith("src/main/resources/") && isAllowedPath(p.slice(19)));
function stat(path: string) { try { return lstatSync(path); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; } }
/** Confere inclusive os ancestrais da raiz e junctions do Windows, mesmo links quebrados. */
export function checkedPath(root: string, rel = ""): string {
  const base = resolve(root), target = resolve(base, rel);
  if (target !== base && !target.startsWith(base + sep)) throw new Error("caminho fora da raiz: " + rel);
  if (rel && (relative(base, target).split(sep).join("/") !== rel || rel.includes("\\"))) throw new Error("caminho invalido: " + rel);
  const volume = parse(target).root; let current = volume;
  for (const part of target.slice(volume.length).split(sep).filter(Boolean)) {
    current = join(current, part); const st = stat(current);
    if (st?.isSymbolicLink() || (st && current !== target && !st.isDirectory())) throw new Error("link ou ancestral invalido: " + current);
    if (st?.isFile() && st.nlink > 1) throw new Error("hardlink recusado: " + current);
  }
  return target;
}
export function readLedger(consumer: string): Ledger {
  const path = checkedPath(consumer, STATE_DIR + "/ledger.json");
  if (!stat(path)) return { formatVersion: 1, files: {}, applies: [] };
  const ledger = JSON.parse(readFileSync(path, "utf8")) as Ledger;
  if (ledger.formatVersion !== 1 || !ledger.files || !Array.isArray(ledger.applies) || !ledger.applies.every(validId) || !Object.entries(ledger.files).every(([p,h]) => validTarget(p) && validHash(h))) throw new Error("ledger invalido: " + path);
  return ledger;
}
const fileSha = (f: string) => { const st = stat(f); if (!st) return null; if (!st.isFile()) throw new Error("destino nao e arquivo: " + f); return sha(readFileSync(f)); };

/** Dependências de mod do pacote declaradas no neoforge.mods.toml do consumidor (layout mod). */
function dependencyIssues(consumer: string, layout: Layout, pkg: Pkg): string[] {
  const mods = pkg.dependencies.filter((d) => d.kind === 'mod' && (d as { required?: boolean }).required !== false).map((d) => d.id);
  if (!mods.length) return [];
  if (layout !== 'mod') return [`datapack: confira manualmente que os mods ${mods.join(', ')} estão instalados no mundo.`];
  const toml = checkedPath(consumer, 'src/main/resources/META-INF/neoforge.mods.toml');
  const text = existsSync(toml) ? readFileSync(toml, 'utf8') : '';
  return mods.filter((id) => !new RegExp(`modId\\s*=\\s*"${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(text)).map((id) => `dependência ${id} não declarada em META-INF/neoforge.mods.toml`);
}

export interface PlanOptions { layout?: Layout; allowRemove?: boolean; allowMissingDeps?: boolean; adopt?: Record<string, string> }
/** Plano determinístico (não escreve nada). */
export function planApply(pkg: Pkg, consumerDir: string, o: PlanOptions = {}): Plan {
  const consumer = checkedPath(consumerDir);
  if (!existsSync(consumer) || !lstatSync(consumer).isDirectory()) throw new Error(`projeto consumidor não encontrado: ${consumer}`);
  const layout = o.layout ?? detectLayout(consumer);
  if (layout && layout !== 'mod' && layout !== 'datapack') throw new Error('layout invalido');
  if (!layout) throw new Error('layout do consumidor não detectado: use --layout mod|datapack (mod = src/main/resources; datapack = pack.mcmeta)');
  const ledger = readLedger(consumer);
  if (stat(checkedPath(consumer, STATE_DIR + '/journal.json'))) throw new Error('aplicacao interrompida: execute wf recover antes de planejar');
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
    try { checkedPath(consumer, rel); } catch (e) { conflicts.push({ path: p.path, reason: String((e as Error).message) }); continue; }
    if (layout === 'datapack' && p.path.startsWith('assets/')) { conflicts.push({ path: p.path, reason: 'assets/ exige resourcepack ou mod (layout datapack)' }); continue; }
    if (existsSync(target) && !lstatSync(target).isFile()) { conflicts.push({ path: p.path, reason: 'destino existe e não é arquivo' }); continue; }
    const cur = fileSha(target);
    const known = Object.hasOwn(ledger.files, rel) ? ledger.files[rel] : undefined;
    // 1.3: pacote "modified" (base = original importado deste consumidor): MODIFY cujo destino tem exatamente o sha dos
    // bytes originais é conhecido; a aprovação explícita continua sendo o plano revisado (--expect-plan).
    const nativeBase = (pkg.manifest as { base?: { source?: string } } | undefined)?.base?.source === 'native-baseline' && p.op !== 'add' && cur !== null && cur === p.baseSha256;
    if (cur !== null && !known && !nativeBase && o.adopt?.[p.path] !== cur) {
      conflicts.push({ path: p.path, reason: 'arquivo desconhecido: confirme a adocao pelo sha256 atual', adoptSha256: cur }); continue;
    }
    if (p.op === 'remove') {
      if (cur === null) { add('skip'); continue; }
      if (cur !== p.baseSha256 && cur !== known) { conflicts.push({ path: p.path, reason: `remoção: destino ${cur.slice(0, 12)} ≠ baseSha256 ${String(p.baseSha256).slice(0, 12)} (editado fora do WorldForge)` }); continue; }
      if (!o.allowRemove) needsAuthorization.push(p.path);
      add('delete', { beforeSha256: cur });
      continue;
    }
    if (cur === p.sha256) { add('skip', { beforeSha256: cur }); continue; }
    if (cur === null) {
      if (p.op === 'modify') warnings.push(`${p.path}: MODIFY com destino ausente → será criado`);
      add('create', { bytes: lstatSync(join(pkg.dir, 'files', p.path)).size });
      continue;
    }
    // Existe e difere: só atualiza o que o WorldForge escreveu (ledger) ou a base declarada no Delta.
    const expected = p.op === 'modify' ? p.baseSha256 : known ?? o.adopt?.[p.path];
    if (cur === expected || cur === known) add('update', { beforeSha256: cur, bytes: lstatSync(join(pkg.dir, 'files', p.path)).size });
    else conflicts.push({ path: p.path, reason: known || p.baseSha256 ? `destino ${cur.slice(0, 12)} foi editado (esperado ${String(expected ?? known).slice(0, 12)})` : 'arquivo desconhecido no destino (não criado pelo WorldForge): não sobrescrito' });
  }
  const summary = { create: 0, update: 0, delete: 0, skip: 0 };
  for (const op of ops) summary[op.action]++;
  const core = { package: { kind: pkg.kind, projectSha256: pkg.projectSha256, ...(pkg.baseProjectSha256 ? { baseProjectSha256: pkg.baseProjectSha256 } : {}) }, consumer, layout, ops, conflicts, warnings, needsAuthorization: o.allowRemove ? [] : needsAuthorization, summary };
  return { planSha256: sha(JSON.stringify(core)), ...core };
}

export interface ApplyResult { applyId: string; plan: Plan; report: string; backup: string; written: number; deleted: number }
export interface ApplyOptions extends PlanOptions { expectPlanSha256?: string }

interface Change { action: Action; target: string; beforeSha256?: string; afterSha256?: string }
interface Journal { version: 1; applyId: string; mode: "apply" | "rollback"; changes: Change[]; ledgerBefore: Ledger; ledgerAfter: Ledger }
const journalPath = (c: string) => checkedPath(c, STATE_DIR + "/journal.json");
const backupFile = (c: string, id: string, suffix: string) => { if (!validId(id)) throw new Error("applyId invalido"); return checkedPath(c, STATE_DIR + "/backups/" + id + "/" + suffix); };
function withLock<T>(consumer: string, f: () => T, recoverStale = false): T {
  const dir = checkedPath(consumer, STATE_DIR); mkdirSync(dir, { recursive: true });
  const lock = checkedPath(consumer, STATE_DIR + "/apply.lock");
  const reclaim = checkedPath(consumer, STATE_DIR + "/recover.lock");
  if (recoverStale && stat(lock)) {
    const reclaimFd = openSync(reclaim, "wx");
    try {
      if (stat(lock)) {
        const pid = Number(readFileSync(lock, "utf8"));
        if (!Number.isSafeInteger(pid) || pid < 1) throw new Error("lock invalido: verifique o processo manualmente");
        try { process.kill(pid, 0); throw new Error("outra aplicação em andamento"); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e; }
        unlinkSync(lock);
      }
    } finally { closeSync(reclaimFd); unlinkSync(reclaim); }
  }
  let fd: number; try { fd = openSync(lock, "wx"); } catch { throw new Error("outra aplicação em andamento: use wf recover se interrompida"); }
  try { writeFileSync(fd, String(process.pid)); fsyncSync(fd); return f(); } finally { closeSync(fd); unlinkSync(lock); }
}
function atomicWrite(f: string, b: Uint8Array | string, expected?: string | null) {
  checkedPath(dirname(f)); mkdirSync(dirname(f), { recursive: true });
  const tmp = f + ".wf-tmp-" + randomBytes(8).toString("hex");
  const fd = openSync(tmp, "wx");
  try {
    try { writeFileSync(fd, b); fsyncSync(fd); } finally { closeSync(fd); }
    checkedPath(dirname(f), parse(f).base);
    if (expected !== undefined) assertHash(f, expected ?? undefined);
    renameSync(tmp, f);
  } finally { if (stat(tmp)) unlinkSync(tmp); }
}
const writeJson = (f: string, data: unknown) => atomicWrite(f, JSON.stringify(data, null, 2));
function assertHash(f: string, expected?: string) { if (fileSha(f) !== (expected ?? null)) throw new Error("hash divergente: " + f); }
function verifyChange(d: Change) {
  if (!validTarget(d.target) || !["create", "update", "delete"].includes(d.action) || (d.beforeSha256 !== undefined && !validHash(d.beforeSha256)) || (d.afterSha256 !== undefined && !validHash(d.afterSha256))) throw new Error("journal/backup invalido");
}
/** Recuperacao idempotente: valida todo o estado antes de restaurar; nunca substitui edicoes externas. */
function recoverLocked(c: string): { applyId: string; restored: number; removed: number } | null {
  const path = journalPath(c); if (!stat(path)) return null;
  const j = JSON.parse(readFileSync(path, "utf8")) as Journal;
  if (j.version !== 1 || !validId(j.applyId) || !["apply", "rollback"].includes(j.mode) || !Array.isArray(j.changes)) throw new Error("journal invalido");
  const ledger = readLedger(c);
  if (JSON.stringify(ledger) !== JSON.stringify(j.ledgerBefore) && JSON.stringify(ledger) !== JSON.stringify(j.ledgerAfter)) throw new Error("recuperacao interrompida: ledger alterado");
  for (const d of j.changes) {
    verifyChange(d);
    const t = checkedPath(c, d.target), h = fileSha(t);
    if (h !== (d.beforeSha256 ?? null) && h !== (d.afterSha256 ?? null)) throw new Error("recuperacao interrompida: edicao externa em " + d.target);
    if (d.beforeSha256) assertHash(backupFile(c, j.applyId, "files/" + d.target), d.beforeSha256);
  }
  let restored = 0, removed = 0;
  for (const d of [...j.changes].reverse()) {
    const t = checkedPath(c, d.target); const current = fileSha(t);
    if (current === (d.beforeSha256 ?? null)) continue;
    assertHash(t, d.afterSha256);
    if (d.beforeSha256) { const b = readFileSync(backupFile(c, j.applyId, "files/" + d.target)); if (sha(b) !== d.beforeSha256) throw new Error("backup corrompido"); atomicWrite(t, b, d.afterSha256 ?? null); restored++; }
    else { unlinkSync(t); removed++; }
    assertHash(t, d.beforeSha256);
  }
  writeJson(checkedPath(c, STATE_DIR + "/ledger.json"), j.ledgerBefore);
  writeJson(checkedPath(c, STATE_DIR + "/reports/" + j.applyId + ".recovery.json"), { applyId: j.applyId, mode: j.mode, restored, removed, recovered: true });
  unlinkSync(path);
  return { applyId: j.applyId, restored, removed };
}
export function recover(consumerDir: string) { const c = checkedPath(consumerDir); return withLock(c, () => recoverLocked(c), true); }
export function apply(pkg: Pkg, consumerDir: string, o: ApplyOptions = {}): ApplyResult {
  const consumer = checkedPath(consumerDir);
  return withLock(consumer, () => {
    const plan = planApply(pkg, consumer, o);
    if (o.expectPlanSha256 && o.expectPlanSha256 !== plan.planSha256) throw new Error("plano mudou desde a revisao: revise de novo");
    if (plan.conflicts.length) throw Object.assign(new Error("conflitos: " + plan.conflicts.map(c => c.path + ": " + c.reason).join("\n")), { plan });
    if (plan.needsAuthorization.length) throw Object.assign(new Error("remoções exigem autorização explícita"), { plan });
    const applyId = new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomBytes(6).toString("hex");
    const backup = dirname(backupFile(consumer, applyId, "backup.json"));
    const ledgerBefore = readLedger(consumer), ledger = structuredClone(ledgerBefore);
    const done: Change[] = [], staged = new Map<string, Buffer>();
    for (const op of plan.ops) {
      const t = checkedPath(consumer, op.target); assertHash(t, op.beforeSha256);
      if (op.sha256) assertHash(checkedPath(pkg.dir, "files/" + op.path), op.sha256);
      if (op.action !== "skip") {
        done.push({ action: op.action, target: op.target, beforeSha256: op.beforeSha256, afterSha256: op.sha256 });
        if (op.beforeSha256) { const b = readFileSync(t); if (sha(b) !== op.beforeSha256) throw new Error("destino alterado: " + op.target); atomicWrite(backupFile(consumer, applyId, "files/" + op.target), b); }
        if (op.action !== "delete") { const b = readFileSync(checkedPath(pkg.dir, "files/" + op.path)); if (sha(b) !== op.sha256) throw new Error("origem alterada: " + op.path); staged.set(op.target, b); }
      }
      if (op.sha256) ledger.files[op.target] = op.sha256; else delete ledger.files[op.target];
    }
    ledger.projectSha256 = pkg.projectSha256; ledger.namespace = pkg.namespace || ledger.namespace; ledger.applies.push(applyId);
    writeJson(backupFile(consumer, applyId, "backup.json"), { applyId, plan, ledgerBefore });
    writeJson(backupFile(consumer, applyId, "done.json"), done);
    writeJson(journalPath(consumer), { version: 1, applyId, mode: "apply", changes: done, ledgerBefore, ledgerAfter: ledger } satisfies Journal);
    let written = 0, deleted = 0;
    try {
      for (const op of plan.ops) {
        const t = checkedPath(consumer, op.target); assertHash(t, op.beforeSha256);
        if (op.action === "skip") continue;
        if (op.action === "delete") { unlinkSync(t); deleted++; }
        else { atomicWrite(t, staged.get(op.target)!, op.beforeSha256 ?? null); written++; }
        assertHash(t, op.sha256);
      }
      writeJson(checkedPath(consumer, STATE_DIR + "/ledger.json"), ledger);
      const report = checkedPath(consumer, STATE_DIR + "/reports/" + applyId + ".json");
      writeJson(report, { applyId, package: plan.package, layout: plan.layout, summary: plan.summary, warnings: plan.warnings, ops: done });
      unlinkSync(journalPath(consumer));
      return { applyId, plan, report, backup, written, deleted };
    } catch (e) { try { recoverLocked(consumer); } catch { /* journal preservado para recuperacao explicita */ } throw e; }
  });
}
/** Rollback usa o mesmo journal e e retomavel apos interrupcao. */
export function rollback(consumerDir: string, id?: string): { applyId: string; restored: number; removed: number } {
  const c = checkedPath(consumerDir);
  return withLock(c, () => {
    if (stat(journalPath(c))) throw new Error("execute wf recover antes do rollback");
    const ledger = readLedger(c), applyId = id ?? ledger.applies.at(-1);
    if (!applyId || ledger.applies.at(-1) !== applyId) throw new Error("somente a ultima aplicacao pode ser desfeita");
    const done = JSON.parse(readFileSync(backupFile(c, applyId, "done.json"), "utf8")) as Change[];
    const { ledgerBefore } = JSON.parse(readFileSync(backupFile(c, applyId, "backup.json"), "utf8")) as { ledgerBefore: Ledger };
    try { for (const d of done) { verifyChange(d); assertHash(checkedPath(c, d.target), d.afterSha256); if (d.beforeSha256) assertHash(backupFile(c, applyId, "files/" + d.target), d.beforeSha256); } }
    catch (e) { throw new Error("rollback interrompido: " + (e as Error).message); }
    // Recuperar o journal de rollback sempre termina a restauracao planejada.
    writeJson(journalPath(c), { version: 1, applyId, mode: "rollback", changes: done, ledgerBefore, ledgerAfter: ledger } satisfies Journal);
    return recoverLocked(c)!;
  });
}

/** Formatação curta para humanos/agentes. */
export function planText(p: Plan): string {
  const L = [`plano ${p.planSha256.slice(0, 16)} · ${p.package.kind} → ${p.consumer} (${p.layout})`, `criar ${p.summary.create} · atualizar ${p.summary.update} · excluir ${p.summary.delete} · inalterados ${p.summary.skip}`];
  for (const o of p.ops) if (o.action !== 'skip') L.push(`  ${o.action.toUpperCase().padEnd(6)} ${o.target}${o.binary ? ' (binário)' : ''}`);
  for (const c of p.conflicts) L.push(`  CONFLITO ${c.path}: ${c.reason}`);
  for (const c of p.conflicts) if (c.adoptSha256) L.push('    SHA-256 para adoção: ' + c.adoptSha256);
  for (const a of p.needsAuthorization) L.push(`  AUTORIZAR REMOÇÃO ${a} (--allow-remove)`);
  for (const w of p.warnings) L.push(`  aviso: ${w}`);
  return L.join('\n');
}
export const listBackups = (consumer: string) => { const d = join(resolve(consumer), STATE_DIR, 'backups'); return existsSync(d) ? readdirSync(d).sort() : []; };
