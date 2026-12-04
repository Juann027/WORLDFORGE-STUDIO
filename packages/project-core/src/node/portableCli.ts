import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { creationKit } from '../creationKit';
import { limits, reviewBlueprint, type Decisions } from '../blueprint';
import { readExchange } from '../portablePackage';
import { createProject, parseProject, serializeProject } from '../project';
import { effectiveDependencies, type FileMap } from '../exports';
import { sha256 } from '../sha256';
import { checkedPath } from './apply';
import { portableCatalog } from '../../../../apps/editor/server/catalog';
import { reviewCatalog } from '../../../../apps/editor/server/worldgenWorkflow';
import type { Kind } from '../blueprintSchema';

function publish(path: string, files: FileMap) {
  const target = checkedPath(resolve(path));
  if (existsSync(target)) throw new Error('Choose an unused output directory');
  mkdirSync(dirname(target), { recursive: true });
  const stage = mkdtempSync(join(dirname(target), '.wf-import-'));
  try {
    for (const [key, data] of Object.entries(files)) {
      const f = checkedPath(stage, key);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, data, { flag: 'wx' });
    }
    if (existsSync(target)) throw new Error('Output appeared during import');
    renameSync(stage, target);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
export async function portableCli(cmd: string, args: string[], root: string) {
  const opt = (key: string) => {
    const i = args.indexOf('--' + key);
    return i < 0 ? undefined : args[i + 1];
  };
  const csv = (key: string) => opt(key)?.split(',').filter(Boolean) ?? [];
  const source = opt('project'),
    ns = opt('ns') ?? 'demo';
  if (!source && !/^[a-z0-9_-]{1,64}$/.test(ns)) throw new Error('Invalid namespace');
  const base = source
    ? parseProject(readFileSync(source, 'utf8'))
    : createProject({ id: ns, name: ns, namespace: ns });
  const catalog =
    opt('catalog') ?? (typeof base.meta.contentCatalog === 'string' ? base.meta.contentCatalog : undefined);
  const out = opt('out');
  if (cmd === 'creation-kit') {
    if (!out) throw new Error('--out directory required');
    const snapshot = catalog
      ? portableCatalog(root, catalog, csv('mods'), csv('registries'), csv('dimensions'))
      : null;
    publish(
      out,
      creationKit(base, snapshot, {
        modules: csv('modules') as Kind[],
        dimensions: csv('dimensions'),
        context: args.includes('--context'),
        // 1.5: kit por tarefa (full|terrain|caves|biomes|vegetation|structures|population) ou --categories a,b
        composition: args.includes('--no-composition') ? false : { task: opt('task'), categories: csv('categories') },
      }),
    );
    return;
  }
  const file = args[0],
    zip = /\.zip$/i.test(file);
  if (statSync(file).size > (zip ? limits.archive : limits.json)) throw new Error('Input exceeds limit');
  const input = await readExchange(readFileSync(file), zip);
  const bins: Record<string, Uint8Array> = {};
  if (source)
    for (const a of base.assets.filter((a) => a.stored)) {
      for (const rel of ['assets/' + a.path, 'asset-history/' + a.sha256]) {
        const f = checkedPath(dirname(source), rel);
        if (existsSync(f)) {
          const b = readFileSync(f);
          if (sha256(b) === a.sha256) {
            bins[a.path] = b;
            break;
          }
        }
      }
    }
  const decisions: Decisions = Object.create(null);
  for (const action of ['keep', 'replace'] as const) for (const key of csv(action)) decisions[key] = action;
  const r = reviewBlueprint(base, input, bins, decisions);
  if (catalog) {
    try {
      const c = reviewCatalog(root, catalog, serializeProject(r.project));
      r.project.contentRefs = c.contentRefs;
      r.project.meta.contentCatalog = catalog;
      r.issues.push(...c.issues);
    } catch (e) {
      r.issues.push({ level: 'warning', path: 'catalog', message: String(e) });
    }
  } else
    r.issues.push({ level: 'warning', path: 'catalog', message: 'No snapshot; external references unverified' });
  const combined = { ...bins, ...r.binaries };
  for (const a of r.project.assets.filter((a) => a.stored && !combined[a.path]))
    r.issues.push({ level: 'error', path: a.path, message: 'Missing project asset' });
  console.log(
    JSON.stringify(
      {
        changes: r.changes,
        edits: r.edits,
        conflicts: r.conflicts,
        issues: r.issues,
        dependencies: effectiveDependencies(r.project),
      },
      null,
      2,
    ),
  );
  if (r.conflicts.length || r.issues.some((i) => i.level === 'error')) {
    process.exitCode = 2;
    return;
  }
  if (cmd === 'blueprint-import') {
    if (!out) throw new Error('--out <new project directory> required');
    publish(out, {
      'worldforge.project.json': serializeProject(r.project),
      ...Object.fromEntries(Object.entries(combined).map(([k, b]) => ['assets/' + k, b])),
    });
    console.log('Imported ' + basename(out));
  }
}
