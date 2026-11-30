// Serviços de projeto no workspace (0.9.2) compartilhados pela API do editor e pelo servidor MCP.
// Só project-core determinístico; destinos de aplicação só da lista autorizada; binários nunca viram texto.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { aiContextExport, deltaExport, parseProject, serializeProject, type FileMap, type Project } from '@worldforge/project-core';
import { apply, planApply, readPackage, type Plan } from '../../../packages/project-core/src/node/apply';
import { authorizedConsumer, projectDir, shaHex } from './workspaceCore';

export interface Loaded { project: Project; text: string; sha256: string; bins: Record<string, Uint8Array>; dir: string }
export function loadProject(root: string, id: string): Loaded {
  const dir = projectDir(root, id), f = join(dir, 'worldforge.project.json');
  if (!existsSync(f)) throw new Error(`projeto não encontrado: ${id}`);
  const text = readFileSync(f, 'utf8');
  const project = parseProject(text);
  const bins: Record<string, Uint8Array> = {};
  for (const a of project.assets) {
    const b = resolve(dir, 'assets', a.path);
    if (a.stored && b.startsWith(resolve(dir, 'assets') + sep) && existsSync(b)) bins[a.path] = new Uint8Array(readFileSync(b));
  }
  return { project, text, sha256: shaHex(text), bins, dir };
}

export function writeFiles(out: string, files: FileMap) {
  rmSync(out, { recursive: true, force: true });
  for (const [rel, c] of Object.entries(files)) {
    const f = resolve(out, rel);
    if (!f.startsWith(resolve(out) + sep)) throw new Error(`caminho fora do export: ${rel}`);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, c);
  }
}

/** Gera o pacote (AI Context ou Delta contra delta-base.json) em exports/<id>/<kind> a partir do projeto SALVO. */
export function buildPackage(root: string, id: string, kind: 'ai' | 'delta'): { dir: string; files: FileMap; projectSha256: string } {
  const l = loadProject(root, id);
  let files: FileMap;
  if (kind === 'ai') files = aiContextExport(l.project, l.bins);
  else {
    const bf = join(l.dir, 'delta-base.json');
    if (!existsSync(bf)) throw new Error('sem base do Delta (delta-base.json): marque a base no editor (Exportar › Marcar estado atual como base)');
    files = deltaExport(parseProject(readFileSync(bf, 'utf8')), l.project, l.bins).files;
  }
  const dir = join(root, 'exports', id, kind);
  writeFiles(dir, files);
  return { dir, files, projectSha256: l.sha256 };
}

export interface ApplyRequest { project: string; kind: 'ai' | 'delta'; consumer: string; allowRemove?: boolean; allowMissingDeps?: boolean }
export function planFor(root: string, r: ApplyRequest): Plan {
  const c = authorizedConsumer(r.consumer);
  const pkg = buildPackage(root, r.project, r.kind);
  return planApply(readPackage(pkg.dir), c.path, { layout: c.layout, allowRemove: r.allowRemove, allowMissingDeps: r.allowMissingDeps });
}
export function applyFor(root: string, r: ApplyRequest & { planSha256: string }) {
  const c = authorizedConsumer(r.consumer);
  const pkg = buildPackage(root, r.project, r.kind);
  return apply(readPackage(pkg.dir), c.path, { layout: c.layout, allowRemove: r.allowRemove, allowMissingDeps: r.allowMissingDeps, expectPlanSha256: r.planSha256 });
}

/** Plano compacto para agentes/UI (sem conteúdo de arquivos). */
export const compactPlan = (p: Plan) => ({
  planSha256: p.planSha256, layout: p.layout, consumer: p.consumer, summary: p.summary,
  ops: p.ops.filter((o) => o.action !== 'skip').map((o) => ({ action: o.action, target: o.target, ...(o.binary ? { binary: true } : {}), sha256: o.sha256?.slice(0, 16) })),
  conflicts: p.conflicts, needsAuthorization: p.needsAuthorization, warnings: p.warnings,
});

export const relInside = (root: string, f: string) => { const r = relative(resolve(root), resolve(f)); return !r.startsWith('..') && !r.includes(`..${sep}`) && r !== '' ? r : null; };
export { serializeProject };
export { rollback, readLedger } from '../../../packages/project-core/src/node/apply';
