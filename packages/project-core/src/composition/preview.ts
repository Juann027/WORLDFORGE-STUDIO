// Resumo visual de uma composição compilada (APROXIMADO; o preview nativo do Minecraft é a referência).
// Usado igualmente pelo editor (painel Módulos) e pela API (preview_composition): faixas de altitude,
// distribuição de biomas, materiais, estruturas e população — sem JSON gerado.
import { getAt, isTerrainPreset, previewTerrain, type TerrainParams, type TerrainPresetType } from '@worldforge/worldgen';
import type { Project } from '../schema';
import { compositionStore, registryFor } from './compiler';

type Json = Record<string, unknown>;
export interface PreviewBand { id: string; instance: string; kind: string; yMin: number; yMax: number; color: string }
export interface CompositionPreview {
  source: 'approximate';
  dimension: string; kind: 'generated' | 'imported';
  bounds: [number, number]; seaLevel: number;
  bands: PreviewBand[];
  height?: { min: number; max: number; mean: number; profile: number[] };
  biomes: { id: string; instance: string; place: string }[];
  layers: { id: string; instance: string; block: string; where: string }[];
  structures: { id: string; instance: string; spacing: number; separation: number }[];
  population: { id: string; instance: string; entity: string; category: string; weight: number; biomes: number }[];
  vegetation: { id: string; instance: string; kind: string; count: number; rarity: number }[];
}


export function compositionPreview(p: Project, compositionId?: string): CompositionPreview {
  const list = compositionStore(p).compositions;
  const s = compositionId ? list.find((c) => c.id === compositionId) : list[0];
  if (!s?.owned) throw new Error('composição inexistente ou não compilada');
  const o = s.owned;
  const reg = registryFor(p);
  const colorOf = (inst: string) => {
    const mid = o.modules?.[inst];
    try { return (mid && reg.module(mid).visual?.color) || '#888888'; } catch { return '#888888'; }
  };
  const instOf = (id: string) => o.byId?.[id] ?? o.byId?.[`${p.meta.namespace}:${id}`] ?? '';
  const d = p.dimensions.find((x) => x.id === s.dimension)!;
  const out: CompositionPreview = { source: 'approximate', dimension: s.dimension, kind: 'imported', bounds: [0, 256], seaLevel: 63, bands: [], biomes: [], layers: [], structures: [], population: [], vegetation: [] };
  if (d && isTerrainPreset(d.preset.type)) {
    const pr = (d.preset as { params: TerrainParams }).params;
    out.kind = 'generated'; out.bounds = [pr.minY, pr.minY + pr.height]; out.seaLevel = pr.seaLevel;
    for (const c of pr.components) if (o.components.includes(c.id)) out.bands.push({ id: c.id, instance: instOf(c.id), kind: c.kind, yMin: c.yMin, yMax: c.yMax, color: colorOf(instOf(c.id)) });
    for (const c of pr.caveGenerators) if (o.caveGenerators.includes(c.id)) out.bands.push({ id: c.id, instance: instOf(c.id), kind: `cave:${c.shape}`, yMin: c.minY, yMax: c.maxY, color: colorOf(instOf(c.id)) });
    for (const l of pr.layers) if (o.layers.includes(l.id)) out.layers.push({ id: l.id, instance: instOf(l.id), block: l.block, where: l.mode === 'absolute' ? `Y${l.fromY}–${l.toY}` : `surface+${l.offset}×${l.thickness}${l.conditions?.length ? ' if ' + l.conditions.map((c) => c.type).join('&') : ''}` });
    for (const b of pr.extraBiomes) if (o.extraBiomes.includes(b.biome)) out.biomes.push({ id: b.biome, instance: instOf(b.biome), place: `clima t=${b.temperature} u=${b.humidity}` });
    for (const b of pr.undergroundBiomes) if (o.undergroundBiomes.includes(b.biome)) out.biomes.push({ id: b.biome, instance: instOf(b.biome), place: `profundidade ≥ ${b.minDepth}` });
    if (o.params.islandBiome) {
      const b = out.biomes.find((x) => x.id === pr.islandBiome);
      if (b) b.place += ' · principal (terra)'; else out.biomes.push({ id: String(pr.islandBiome), instance: instOf(String(pr.islandBiome)), place: 'principal (terra)' });
    }
    try {
      const t = previewTerrain(d.preset.type as TerrainPresetType, d.id, pr, { centerX: 0, centerZ: 0, size: 512, step: 16 });
      const hs = Array.from(t.heights as ArrayLike<number>);
      const row = Math.floor(Math.sqrt(hs.length) / 2), w = Math.round(Math.sqrt(hs.length));
      out.height = { min: Math.min(...hs), max: Math.max(...hs), mean: Math.round(hs.reduce((a, b) => a + b, 0) / hs.length), profile: hs.slice(row * w, row * w + w).map((h) => Math.round(h)) };
    } catch { /* preview indisponível para o preset */ }
  } else {
    const ns = Object.keys(o.resources).find((k) => k.includes('/worldgen/noise_settings/'));
    const n = ns ? getAt(p.resources[ns], ['noise']) as Json : undefined;
    if (n) out.bounds = [Number(n.min_y), Number(n.min_y) + Number(n.height)];
    out.seaLevel = Number(ns ? getAt(p.resources[ns], ['sea_level']) : 63);
  }
  for (const path of Object.keys(o.resources)) {
    const m = /^data\/[^/]+\/worldgen\/biome\/(.+)\.json$/.exec(path);
    if (m && !out.biomes.some((b) => b.id.endsWith(':' + m[1]))) out.biomes.push({ id: `${path.split('/')[1]}:${m[1]}`, instance: instOf(m[1]), place: out.kind === 'imported' ? 'biome_source nativo' : 'sem posição' });
    const st = /^data\/[^/]+\/worldgen\/structure_set\/(.+)\.json$/.exec(path);
    if (st) { const pl = getAt(p.resources[path], ['placement']) as Json; out.structures.push({ id: st[1], instance: instOf(st[1]), spacing: Number(pl?.spacing), separation: Number(pl?.separation) }); }
  }
  const mod = (k: string, l: string) => (((p.modules[k] as Json | undefined)?.[l] ?? []) as Json[]);
  for (const x of mod('structures', 'sets')) if (o.items.structure_set.includes(String(x.id))) out.structures.push({ id: String(x.id), instance: instOf(String(x.id)), spacing: Number(x.spacing), separation: Number(x.separation) });
  for (const x of mod('mob_spawns', 'rules')) if (o.items.spawn.includes(String(x.id))) out.population.push({ id: String(x.id), instance: instOf(String(x.id)), entity: String(x.entity), category: String(x.category), weight: Number(x.weight), biomes: (x.biomes as unknown[]).length });
  for (const x of mod('vegetation', 'items')) if (o.items.vegetation.includes(String(x.id))) {
    out.vegetation.push({ id: String(x.id), instance: instOf(String(x.id)), kind: String(x.kind), count: Number(x.count), rarity: Number(x.rarity) });
    const alt = x.altitude as { minY: number; maxY: number } | null;
    if (alt) out.bands.push({ id: String(x.id), instance: instOf(String(x.id)), kind: `veg:${String(x.kind)}`, yMin: alt.minY, yMax: alt.maxY, color: colorOf(instOf(String(x.id))) });
  }
  return out;
}
