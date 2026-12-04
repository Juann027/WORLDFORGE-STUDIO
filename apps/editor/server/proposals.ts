// 1.4: propostas de patch (fluxo humano–IA). A IA PROPÕE um worldforge-patch; nada muda no projeto até o usuário aprovar
// (no editor: aplicado no histórico → desfazível, salvo manualmente; via MCP/CLI: só com escrita habilitada).
// Arquivos: <projeto>/proposals/<id>.json. Determinístico; a validação é a mesma do apply_worldgen_patch.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { applyWorldgenPatch, validateProject, type PatchChange, type Project } from '@worldforge/project-core';
import { checkedPath } from '../../../packages/project-core/src/node/apply';

export type ProposalStatus = 'pending' | 'approved' | 'rejected';
export interface Proposal {
  id: string; title: string; author: string; created: string; status: ProposalStatus; decided?: string; note?: string;
  baseSha256: string; patch: unknown; touched: string[]; changes: { op: string; resource: string; path: string; before: string; after: string }[]; warnings: string[];
}
const PID = /^[a-z0-9-]{1,64}$/;

/** Mudanças compactas (≤120 caracteres por valor): é o que a IA e o usuário leem. */
export const compactChanges = (cs: PatchChange[], max = 40) => cs.slice(0, max).map((c) => ({ op: c.op, resource: c.resource, path: c.path.join('.'), before: JSON.stringify(c.before ?? null).slice(0, 120), after: JSON.stringify(c.after ?? null).slice(0, 120) }));

/** Aplica o patch numa cópia e recusa novos erros de validação. Usado por proposta, aprovação, MCP e CLI. */
export function checkPatch(project: Project, patch: unknown) {
  const r = applyWorldgenPatch(project, patch);
  const errs = (p: Project) => validateProject(p).filter((i) => i.level === 'error').map((i) => `${i.path}: ${i.message}`);
  const before = new Set(errs(project)), added = errs(r.project).filter((e) => !before.has(e));
  if (added.length) throw new Error(`patch criaria erros de validação:\n- ${added.slice(0, 10).join('\n- ')}`);
  return r;
}

const dirOf = (projectDir: string) => checkedPath(projectDir, 'proposals');
export function listProposals(projectDir: string, status?: ProposalStatus): Omit<Proposal, 'patch' | 'changes'>[] {
  const d = dirOf(projectDir);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => /^[a-z0-9-]+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(join(d, f), 'utf8')) as Proposal)
    .filter((p) => !status || p.status === status).sort((a, b) => (a.created < b.created ? -1 : 1))
    .map(({ patch: _p, changes, ...rest }) => ({ ...rest, changeCount: changes.length } as never));
}
export function getProposal(projectDir: string, id: string): Proposal {
  if (!PID.test(id)) throw new Error('id de proposta inválido');
  const f = checkedPath(dirOf(projectDir), `${id}.json`);
  if (!existsSync(f)) throw new Error(`proposta inexistente: ${id}`);
  return JSON.parse(readFileSync(f, 'utf8'));
}
function write(projectDir: string, p: Proposal) {
  const d = dirOf(projectDir); mkdirSync(d, { recursive: true });
  const f = checkedPath(d, `${p.id}.json`), tmp = `${f}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(p, null, 2), { flag: 'wx' }); renameSync(tmp, f);
}

/** Registra a proposta (o projeto não muda). Patch inválido ou que cria erros é recusado já aqui. */
export function propose(projectDir: string, project: Project, sha256: string, patch: unknown, o: { title?: string; author?: string } = {}): Proposal {
  const r = checkPatch(project, patch);
  const desc = (patch as { description?: unknown }).description;
  const p: Proposal = {
    id: `${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`, title: (o.title ?? (typeof desc === 'string' ? desc : 'Patch de worldgen')).slice(0, 200),
    author: (o.author ?? 'ai').slice(0, 64), created: new Date().toISOString(), status: 'pending', baseSha256: sha256, patch,
    touched: r.touched, changes: compactChanges(r.changes), warnings: r.warnings,
  };
  write(projectDir, p);
  return p;
}

/** Marca a decisão. Aprovar NÃO grava o projeto aqui: quem aprova aplica (editor → histórico; MCP/CLI → writeProjectChecked). */
export function decide(projectDir: string, id: string, status: 'approved' | 'rejected', note?: string): Proposal {
  const p = getProposal(projectDir, id);
  if (p.status !== 'pending') throw new Error(`proposta já ${p.status}`);
  const next = { ...p, status, decided: new Date().toISOString(), ...(note ? { note: note.slice(0, 500) } : {}) };
  write(projectDir, next);
  return next;
}
