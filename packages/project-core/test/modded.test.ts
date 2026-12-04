import { describe, expect, it } from 'vitest';
import type { TerrainDimension } from '../src';
import { aiContextExport, createProject, deltaExport, effectiveDependencies, minecraftExport, validateProject } from '../src';

const base = () => createProject({ id: 'demo', name: 'Demo', namespace: 'wf_demo' });

describe('conteúdo modded', () => {
  it('preserva ID, propriedades e dependência do mod nos exports', () => {
    const p = base();
    (p.dimensions[0] as TerrainDimension).preset.params.stoneBlock = 'coolmod:marble[axis=y]';
    (p.dimensions[0] as TerrainDimension).preset.params.islandBiome = 'coolmod:jungle';
    p.contentRefs = { 'coolmod:marble': { kind: 'block', mod: 'coolmod', modVersion: '1.2.0', properties: { axis: ['x', 'y', 'z'] } } };
    expect(validateProject(p)).toEqual([]);
    const ns = JSON.parse(minecraftExport(p)['datapack/data/wf_demo/worldgen/noise_settings/islands.json'] as string);
    expect(ns.default_block).toEqual({ Name: 'coolmod:marble', Properties: { axis: 'y' } });
    const dep = effectiveDependencies(p).find((d) => d.id === 'coolmod')!;
    expect(dep.versionRange).toBe('[1.2.0,)');
    expect(dep.reason).toContain('coolmod:marble');
    const ai = JSON.parse(aiContextExport(p)['manifest.json'] as string);
    expect(ai.ids.modded).toEqual([{ id: 'coolmod:jungle', kind: 'biome', mod: 'coolmod' }, { id: 'coolmod:marble', kind: 'block', mod: 'coolmod' }]);
    expect(ai.ids.blocksUsed).toContain('coolmod:marble');
    const d = JSON.parse(deltaExport(base(), p).files['manifest.json'] as string);
    expect(d.moddedRefs).toHaveLength(2);
    expect(d.dependencies.some((x: { id: string }) => x.id === 'coolmod')).toBe(true);
  });

  it('projeto vanilla continua sem refs modded', () => {
    const ai = JSON.parse(aiContextExport(base())['manifest.json'] as string);
    expect(ai.ids.modded).toBeUndefined();
    expect(effectiveDependencies(base()).map((d) => d.id)).toEqual(['minecraft', 'neoforge']);
  });

  it('rejeita blockstate malformado', () => {
    const p = base();
    (p.dimensions[0] as TerrainDimension).preset.params.surfaceBlock = 'coolmod:x[axis]';
    expect(validateProject(p).some((i) => i.path.endsWith('surfaceBlock'))).toBe(true);
  });
});

describe('sincronia com o Minecraft', async () => {
  const { previewWorldKey } = await import('../src');
  it('chave do mundo muda com parâmetros e seed, e é estável', () => {
    const p = base();
    const k = previewWorldKey(p, 'wf_demo:islands')!;
    expect(k).toMatch(/^wf_demo-[0-9a-f]{8}$/);
    expect(previewWorldKey(structuredClone(p), 'wf_demo:islands')).toBe(k);
    const q = structuredClone(p); (q.dimensions[0] as TerrainDimension).preset.params.islandHeight += 1;
    expect(previewWorldKey(q, 'wf_demo:islands')).not.toBe(k);
    const r = structuredClone(p); r.meta.goal = 'outro objetivo';
    expect(previewWorldKey(r, 'wf_demo:islands')).toBe(k);
  });
});
