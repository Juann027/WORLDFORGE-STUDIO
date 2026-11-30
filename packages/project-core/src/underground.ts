import { UNDERGROUND_PRESET_DATA, newVegetationId, type UndergroundPresetKind, type VegetationDef } from '@worldforge/worldgen';
import { biomePath, biomeTemplate } from './biomes';
import { isTerrainDimension } from './dimensions';
import { vegetationOf, withVegetation } from './vegetation';
import type { Project } from './schema';

/** Decorações de caverna (Vegetation kind 'cave') do projeto. */
export const caveDecorationsOf = (p: Project): VegetationDef[] => vegetationOf(p).filter((v) => v.kind === 'cave');

/**
 * Preset Underground (ponto de partida editável) numa dimensão de terreno: bioma de caverna do projeto
 * (<ns>:<kind>_cave), geradores de caverna, aquífero (se o preset usa), faixa de profundidade e decorações no bioma.
 */
export function applyUndergroundPreset(p: Project, dimensionId: string, kind: UndergroundPresetKind, minDepth = 24): { project: Project; biome: string } {
  const d = p.dimensions.find((x) => x.id === dimensionId);
  if (!d || !isTerrainDimension(d) || d.preset.type === 'worldforge:floating_islands') throw new Error('Preset Underground exige dimensão de terreno por altura.');
  const pr = UNDERGROUND_PRESET_DATA[kind], ns = p.meta.namespace;
  let biome = `${ns}:${kind}_cave`, n = 2;
  while (biomePath(biome) in p.resources) biome = `${ns}:${kind}_cave_${n++}`;
  const tpl = biomeTemplate();
  const json = { ...tpl, has_precipitation: false, temperature: kind === 'dry' ? 1.2 : 0.5, downfall: kind === 'flooded' || kind === 'lush' ? 0.8 : 0.2, effects: { ...(tpl.effects as object), ...pr.biomeEffects } };
  const params = structuredClone(d.preset.params);
  const lo = params.minY + 8, hi = params.seaLevel - 8;
  for (const g of pr.generators) {
    let i = 1; while (params.caveGenerators.some((x) => x.id === `${kind}_${g.shape}${i}`)) i++;
    params.caveGenerators.push({ ...g, id: `${kind}_${g.shape}${i}`, minY: lo, maxY: hi });
  }
  if (pr.aquifer) params.aquifer = { ...params.aquifer, ...pr.aquifer };
  params.undergroundBiomes.push({ biome, minDepth, temperature: pr.climate[0], humidity: pr.climate[1] });
  const items = [...vegetationOf(p)];
  for (const deco of pr.decorations) {
    const id = newVegetationId(items, `${kind}_${deco.id}`);
    items.push({ id, name: `${pr.label}: ${deco.name}`, enabled: true, kind: 'cave', biomes: [biome], count: deco.count, rarity: deco.rarity, altitude: { minY: lo, maxY: hi }, support: [...deco.support], cave: structuredClone(deco.cave) });
  }
  const project = withVegetation({ ...p, resources: { ...p.resources, [biomePath(biome)]: json }, dimensions: p.dimensions.map((x) => (x.id === dimensionId ? { ...x, preset: { ...d.preset, params } } : x)) }, items);
  return { project, biome };
}
