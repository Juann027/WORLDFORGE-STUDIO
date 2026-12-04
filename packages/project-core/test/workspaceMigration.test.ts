import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { encodeStructureNbt, STRUCTURE_DEFAULTS, STRUCTURE_SET_DEFAULTS } from '@worldforge/worldgen';
import { binaryResources, createProject, importEntries, minecraftExport, parseProject, serializeProject, sha256, withStructures, addBiome } from '../src';
import { migrate, migrationPlan, readUserConfig, resolveWorkspace, writeUserConfig } from '../../../apps/editor/server/workspaceCore';

const env = { ...process.env };
afterEach(() => { process.env = { ...env }; });

function oldWorkspace(dir: string) {
  const bytes = new Uint8Array(gzipSync(encodeStructureNbt({ size: [2, 1, 1], palette: [{ Name: 'minecraft:gold_block' }], blocks: [{ pos: [0, 0, 0], state: 0 }] })));
  let p = addBiome(createProject({ id: 'old', name: 'Old', namespace: 'wf_o' }), 'wf_o:ash');
  const r = importEntries(p, [{ path: 'data/wf_o/structure/tower.nbt', bytes }], 'tower.nbt', 'file');
  p = withStructures(r.project, { structures: [{ id: 'tower', name: 'T', template: 'wf_o:tower', ...structuredClone(STRUCTURE_DEFAULTS), biomes: ['wf_o:ash'] }], sets: [{ id: 's', name: 'S', structures: [{ structure: 'tower', weight: 1 }], ...STRUCTURE_SET_DEFAULTS, salt: 1 }] });
  p = { ...p, assets: p.assets.map((a) => ({ ...a, stored: true })) };
  const pd = join(dir, 'projects', 'old');
  mkdirSync(pd, { recursive: true });
  writeFileSync(join(pd, 'worldforge.project.json'), serializeProject(p));
  writeFileSync(join(pd, 'autosave.json'), serializeProject(p));
  for (const a of p.assets) { const f = join(pd, 'assets', a.path); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, r.binaries[a.path] ?? bytes); }
  mkdirSync(join(dir, 'projects', 'taken'), { recursive: true });
  writeFileSync(join(dir, 'projects', 'taken', 'worldforge.project.json'), serializeProject(createProject({ id: 'taken', name: 'Velho', namespace: 'wf_t' })));
  return { p, bytes };
}

describe('Workspace 0.9.1', () => {
  it('pasta persistente: WF_WORKSPACE > config do usuário > legado; config exige caminho absoluto', () => {
    const home = mkdtempSync(join(tmpdir(), 'wfh-'));
    process.env.WF_HOME = home; delete process.env.WF_WORKSPACE;
    expect(resolveWorkspace('/repo').source).toBe('legacy');
    expect(() => writeUserConfig({ workspace: 'relativo' })).toThrow();
    writeUserConfig({ workspace: join(home, 'ws'), mcInstance: join(home, 'mc') });
    expect(resolveWorkspace('/repo')).toMatchObject({ root: join(home, 'ws'), source: 'config' });
    expect(readUserConfig().mcInstance).toBe(join(home, 'mc'));
    process.env.WF_WORKSPACE = join(home, 'env');
    expect(resolveWorkspace('/repo').source).toBe('env');
  });

  it('migração explícita: copia sem mover/sobrescrever, confere sha256 e preserva NBT e projeto antigo', () => {
    const base = mkdtempSync(join(tmpdir(), 'wfm-')), from = join(base, 'old'), to = join(base, 'new');
    const { p, bytes } = oldWorkspace(from);
    mkdirSync(join(to, 'projects', 'taken'), { recursive: true });
    writeFileSync(join(to, 'projects', 'taken', 'worldforge.project.json'), 'ATUAL');
    symlinkSync(join(from, 'projects', 'old', 'autosave.json'), join(from, 'projects', 'old', 'link.json'));
    const plan = migrationPlan(from, to);
    expect(plan.find((x) => x.id === 'taken')?.conflict).toBe(true);
    const r = migrate(from, to);
    expect(r.copied).toEqual(['old']);
    expect(r.skipped.map((s) => s.id)).toEqual(['taken']);
    expect(r.assetsChecked).toBe(1);
    expect(r.warnings).toEqual([]);
    expect(readFileSync(join(to, 'projects', 'taken', 'worldforge.project.json'), 'utf8')).toBe('ATUAL');
    expect(existsSync(join(from, 'projects', 'old', 'worldforge.project.json'))).toBe(true);
    expect(existsSync(join(to, 'projects', 'old', 'link.json'))).toBe(false);
    expect(existsSync(r.report)).toBe(true);
    // projeto migrado abre, os binários conferem e o export leva o NBT byte a byte
    const q = parseProject(readFileSync(join(to, 'projects', 'old', 'worldforge.project.json'), 'utf8'));
    expect(q).toEqual(parseProject(serializeProject(p)));
    const bins = Object.fromEntries(q.assets.map((a) => [a.path, new Uint8Array(readFileSync(join(to, 'projects', 'old', 'assets', a.path)))]));
    expect(binaryResources(q, bins).missing).toEqual([]);
    const out = minecraftExport(q, bins);
    const nbt = Object.entries(out).find(([k]) => k.endsWith('tower.nbt'))![1] as Uint8Array;
    expect(sha256(nbt)).toBe(sha256(bytes));
    // repetir não sobrescreve nada (agora tudo é conflito)
    const again = migrate(from, to);
    expect(again.copied).toEqual([]);
  });
});
