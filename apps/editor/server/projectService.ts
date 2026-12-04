// Serviços de projeto no workspace (0.9.2) compartilhados pela API do editor e pelo servidor MCP.
// Só project-core determinístico; destinos de aplicação só da lista autorizada; binários nunca viram texto.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { selectiveExport, aiContextExport, deltaExport, parseProject, serializeProject, type FileMap, type Project } from '@worldforge/project-core';
import { apply, checkedPath, planApply, readPackage, type Plan } from '../../../packages/project-core/src/node/apply';
import { authorizedConsumer, projectDir, shaHex } from './workspaceCore';

export interface Loaded { project: Project; text: string; sha256: string; bins: Record<string, Uint8Array>; dir: string }
export function loadProject(root: string, id: string): Loaded {
  const dir = projectDir(root, id), f = checkedPath(dir, 'worldforge.project.json');
  if (!existsSync(f)) throw new Error(`projeto não encontrado: ${id}`);
  const text = readFileSync(f, 'utf8');
  const project = parseProject(text);
  const bins: Record<string, Uint8Array> = {};
  for (const a of project.assets) {
    const b = checkedPath(dir, 'assets/' + a.path);
    if (!a.stored) continue;
    if (b.startsWith(resolve(dir, 'assets') + sep) && existsSync(b)) { const bytes = readFileSync(b); if (shaHex(bytes) === a.sha256) bins[a.path] = new Uint8Array(bytes); }
    if (!bins[a.path] && /^[a-f0-9]{64}$/.test(a.sha256)) { const old = checkedPath(dir, 'asset-history/' + a.sha256); if (existsSync(old)) bins[a.path] = new Uint8Array(readFileSync(old)); }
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
export type PackageKind = 'ai' | 'delta' | 'modified';
export function buildPackage(root: string, id: string, kind: PackageKind): { dir: string; files: FileMap; projectSha256: string } {
  const l = loadProject(root, id);
  let files: FileMap;
  if (kind === 'ai') files = aiContextExport(l.project, l.bins);
  else if (kind === 'modified') files = selectiveExport(l.project, 'modified', l.bins).files; // 1.3: só o modificado vs. original importado
  else {
    const bf = checkedPath(l.dir, 'delta-base.json');
    if (!existsSync(bf)) throw new Error('sem base do Delta (delta-base.json): marque a base no editor (Exportar › Marcar estado atual como base)');
    const base = parseProject(readFileSync(bf, 'utf8')), baseBins = { ...l.bins };
    for (const a of base.assets) {
      if (!a.stored || (baseBins[a.path] && shaHex(baseBins[a.path]) === a.sha256)) continue;
      if (!/^[a-f0-9]{64}$/.test(a.sha256)) continue;
      const historical = checkedPath(l.dir, 'asset-history/' + a.sha256);
      if (existsSync(historical)) baseBins[a.path] = new Uint8Array(readFileSync(historical));
    }
    files = deltaExport(base, l.project, l.bins, baseBins).files;
  }
  const dir = checkedPath(root, 'exports/' + id + '/' + kind);
  writeFiles(dir, files);
  return { dir, files, projectSha256: l.sha256 };
}

export interface ApplyRequest { project: string; kind: PackageKind; consumer: string; allowRemove?: boolean; allowMissingDeps?: boolean; adopt?: Record<string, string> }
export function planFor(root: string, r: ApplyRequest): Plan {
  const c = authorizedConsumer(r.consumer);
  const pkg = buildPackage(root, r.project, r.kind);
  return planApply(readPackage(pkg.dir), c.path, { layout: c.layout, allowRemove: r.allowRemove, allowMissingDeps: r.allowMissingDeps, adopt: r.adopt });
}
export function applyFor(root: string, r: ApplyRequest & { planSha256: string }) {
  const c = authorizedConsumer(r.consumer);
  const pkg = buildPackage(root, r.project, r.kind);
  return apply(readPackage(pkg.dir), c.path, { layout: c.layout, allowRemove: r.allowRemove, allowMissingDeps: r.allowMissingDeps, adopt: r.adopt, expectPlanSha256: r.planSha256 });
}

/** Plano compacto para agentes/UI (sem conteúdo de arquivos). */
export const compactPlan = (p: Plan) => ({
  planSha256: p.planSha256, layout: p.layout, consumer: p.consumer, summary: p.summary,
  ops: p.ops.filter((o) => o.action !== 'skip').map((o) => ({ action: o.action, target: o.target, ...(o.binary ? { binary: true } : {}), sha256: o.sha256, beforeSha256: o.beforeSha256 })),
  conflicts: p.conflicts, needsAuthorization: p.needsAuthorization, warnings: p.warnings,
});

export const relInside = (root: string, f: string) => { const r = relative(resolve(root), resolve(f)); return !r.startsWith('..') && !r.includes(`..${sep}`) && r !== '' ? r : null; };
export { serializeProject };
export { rollback, recover, readLedger } from '../../../packages/project-core/src/node/apply';

export {reviewCatalog} from './worldgenWorkflow';
