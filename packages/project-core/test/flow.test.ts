import { describe, expect, it } from 'vitest';
import type { TerrainDimension } from '../src';
import { aiContextExport, createProject, deltaExport, duplicateProject, importEntries, minecraftExport, parseProject, serializeProject, sha256, validateProject } from '../src';

const enc = new TextEncoder();
const base = () => createProject({ id: 'demo', name: 'Demo', namespace: 'wf_demo', goal: 'Ilhas' });

describe('fluxo do projeto', () => {
  it('sha256 confere com vetor conhecido', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('salva, abre e duplica de forma determinística preservando campos desconhecidos', () => {
    const p = base() as any;
    p.futureField = { a: 1 };
    const text = serializeProject(p);
    const q = parseProject(text);
    expect(serializeProject(q)).toBe(text);
    expect((q as any).futureField).toEqual({ a: 1 });
    const d = duplicateProject(q, 'copia', 'Cópia');
    expect(d.meta.id).toBe('copia');
    expect(validateProject(q)).toEqual([]);
  });

  it('importa JSON de datapack e reexporta mantendo campos desconhecidos', () => {
    const path = 'data/wf_demo/worldgen/noise_settings/islands.json';
    const original = { modded_extra: { x: 1 }, sea_level: 10 };
    const r = importEntries(base(), [
      { path, bytes: enc.encode(JSON.stringify(original)) },
      { path: 'com/evil/Payload.class', bytes: new Uint8Array([0xca, 0xfe]) },
    ], 'pack.zip', 'zip');
    expect(r.ignored).toContain('com/evil/Payload.class');
    const out = JSON.parse(minecraftExport(r.project)[`datapack/${path}`] as string);
    expect(out.modded_extra).toEqual({ x: 1 });
    expect(out.sea_level).toBe(63);
    expect(Object.keys(out)[0]).toBe('modded_extra');
  });

  it('JAR: indexa assets como dados, associa blocos, nunca exporta binários', () => {
    const r = importEntries(base(), [
      { path: 'META-INF/neoforge.mods.toml', bytes: enc.encode('[[mods]]\nmodId="coolmod"\nversion="1.2.0"\n') },
      { path: 'assets/coolmod/textures/block/ruby_ore.png', bytes: new Uint8Array([137, 80, 78, 71]) },
      { path: 'assets/coolmod/blockstates/ruby_ore.json', bytes: enc.encode('{"variants":{}}') },
    ], 'coolmod.jar', 'jar');
    expect(r.origin).toBe('mod-jar');
    expect(r.project.assets.map((a) => a.blockId)).toEqual(['coolmod:ruby_ore', 'coolmod:ruby_ore']);
    expect(r.project.dependencies.find((d) => d.id === 'coolmod')?.required).toBe(false);
    expect(Object.keys(r.project.resources)).toEqual([]);
    const ai = aiContextExport(r.project);
    expect(Object.keys(ai).some((k) => k.endsWith('.png'))).toBe(false);
  });

  it('AI Context contém manifest, AI_APPLY e recursos aplicáveis', () => {
    const ai = aiContextExport(base());
    const m = JSON.parse(ai['manifest.json'] as string);
    expect(m.target.minecraft).toBe('1.21.1');
    expect(m.filesToChange).toContain('data/wf_demo/dimension/islands.json');
    expect(ai['files/data/wf_demo/dimension/islands.json']).toBeTruthy();
    expect(ai['AI_APPLY.md']).toContain('## Não suportado');
  });

  it('Delta exporta só mudanças com hashes da base', () => {
    const a = base();
    const b = structuredClone(a);
    b.meta.revision = 1;
    (b.dimensions[0] as TerrainDimension).preset.params.seaLevel = 70;
    const d = deltaExport(a, b);
    expect(d.changes).toEqual([{ op: 'modify', path: 'dimensions[id=wf_demo:islands].preset.params.seaLevel', before: 63, after: 70 }]);
    expect(d.operations.map((o) => o.op + ' ' + o.path)).toEqual(['modify data/wf_demo/worldgen/noise_settings/islands.json']);
    expect(d.operations[0].baseSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(d.files).sort()).toEqual(['AI_APPLY.md', 'files/data/wf_demo/worldgen/noise_settings/islands.json', 'manifest.json']);
    const c = structuredClone(b);
    c.dimensions = [];
    expect(deltaExport(b, c).operations.filter((o) => o.op === 'remove')).toHaveLength(4);
  });
});
