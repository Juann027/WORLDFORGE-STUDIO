import { describe, expect, it } from 'vitest';
import { buildResources, createProject, parseProject, serializeProject, validateProject } from '../src';

describe('0.6.1a autosaves antigos', () => {
  it('0.1 mínimo (sem assets/modules, params parciais) migra e gera recursos', () => {
    const old = { format: 'worldforge-project', formatVersion: 1, meta: { id: 'a', name: 'A', namespace: 'wf_a', revision: 3 }, dimensions: [{ id: 'wf_a:islands', preset: { type: 'worldforge:ocean_islands', version: 1, params: { seed: '42', seaLevel: 63 } } }] };
    const p = parseProject(JSON.stringify(old));
    expect(p.assets).toEqual([]);
    expect(p.modules.calamidade).toBeDefined();
    expect(Object.keys(buildResources(p)).length).toBeGreaterThan(0);
    expect(validateProject(p).filter((i) => i.level === 'error')).toEqual([]);
  });
  it('módulos parciais (ores/structures sem listas) e params ausentes', () => {
    const p0 = createProject({ id: 'b', name: 'B', namespace: 'wf_b' }) as any;
    p0.modules.ores = {}; p0.modules.structures = { custom: 1 }; delete p0.dimensions[0].preset.params;
    const p = parseProject(JSON.stringify(p0)) as any;
    expect(p.modules.structures).toEqual({ custom: 1, structures: [], sets: [] });
    expect(p.modules.ores.ores).toEqual([]);
    expect(() => buildResources(p)).not.toThrow();
    expect(parseProject(serializeProject(p))).toEqual(p);
  });
  it('inválidos lançam erro (para preservar e recuperar), nunca retornam meio-projeto', () => {
    for (const t of ['{', '{"format":"x"}', '{"format":"worldforge-project"}', '{"format":"worldforge-project","meta":{"id":"a","namespace":"n"},"dimensions":[{"id":"x"}]}', '{"format":"worldforge-project","formatVersion":99,"meta":{"id":"a","namespace":"n"}}'])
      expect(() => parseProject(t)).toThrow();
  });
});
