import { isTerrainDimension, oresOf, piecesOf, poolsOf, structureSetsOf, structuresOf, vegetationOf, type Project } from '@worldforge/project-core';
import type { LivePreviewOptions, PreviewProfile } from './bridge';

export const DEFAULT_LIVE_PROFILES: Record<PreviewProfile, LivePreviewOptions> = {
  fast: { profile: 'fast', render: 3, simulation: 2, spawns: false, fluids: false },
  balanced: { profile: 'balanced', render: 6, simulation: 3, spawns: false, fluids: true },
  full: { profile: 'full', render: 12, simulation: 8, spawns: true, fluids: true },
};

const PREVIEW_SAVE_SUFFIXES = ['', '-fast', '-balanced', '-balanced-dry', '-full'];

export function matchesPreviewWorld(world: string | null | undefined, key: string | null): boolean {
  return !!world && !!key && PREVIEW_SAVE_SUFFIXES.some(suffix => world.endsWith(key + suffix));
}

export function loadLiveProfiles() {
  const defaults = structuredClone(DEFAULT_LIVE_PROFILES);
  try {
    const saved = JSON.parse(localStorage.getItem('wf.livePreviewProfiles') ?? '{}');
    for (const profile of Object.keys(defaults) as PreviewProfile[]) {
      const p = saved[profile];
      if (!p) continue;
      for (const key of ['render', 'simulation'] as const) {
        if (Number.isInteger(p[key]) && p[key] >= 2 && p[key] <= 32) defaults[profile][key] = p[key];
      }
      if (profile === 'balanced') {
        defaults[profile].spawns = p.spawns === true;
        defaults[profile].fluids = p.fluids !== false;
      }
    }
  } catch { /* Preferences can be unavailable or stale. */ }
  return defaults;
}

export function worldgenDiagnostics(project: Project, dimension: string): string[] {
  const warnings: string[] = [];
  const d = project.dimensions.find(x => x.id === dimension);
  if (d && isTerrainDimension(d)) {
    const p = d.preset.params;
    const caves = p.caveGenerators.filter(g => g.enabled);
    const canCarve = d.preset.type !== 'worldforge:floating_islands' && (p.caves || caves.length > 0);
    const seaDepth = p.seaLevel - p.minY;
    if (canCarve && !p.aquifer.enabled && seaDepth >= 64 && p.fluidBlock !== 'minecraft:air') {
      warnings.push('Cavidades abaixo do mar podem receber fluido em grande parte da coluna. Atualizações nas bordas podem esperar outros chunks. Compare a mesma seed com cavernas desligadas ou ajuste o aquífero na aba Underground.');
    }
    if (p.height > 384) warnings.push('Dimensão acima de 384 blocos. Mais seções verticais aumentam o custo de geração e iluminação.');
    if ((p.caves && p.caveThreshold >= 0.18) || caves.length >= 4 || caves.some(g => g.opening >= (g.shape === 'cheese' ? 0.5 : 0.18) && g.maxY - g.minY >= 96)) {
      warnings.push('Cavernas muito abertas ou sobrepostas. A densidade é avaliada ao gerar terreno e grandes cavidades podem ampliar fronteiras de fluidos.');
    }
    if (seaDepth > 160 || (canCarve && p.aquifer.enabled && (p.aquifer.floodedness > 0.65 || p.aquifer.spread > 2.5))) {
      warnings.push('Perfil de fluido de grande alcance. Observe MSPT e tempo do primeiro chunk em uma região com água ou lava.');
    }
  }
  const vegetation = vegetationOf(project).filter(v => v.enabled);
  if (vegetation.reduce((n, v) => n + v.count / Math.max(1, v.rarity), 0) > 96 ||
      vegetation.some(v => (v.patch?.tries ?? 0) * v.count > 2048 || (v.cave?.radius ?? 0) >= 12 && v.count >= 8) ||
      oresOf(project).some(o => o.enabled && !o.reuse && o.size * o.count / Math.max(1, o.rarity) > 1200)) {
    warnings.push('Muitas tentativas de features por chunk no projeto. Confira contagem, raridade e sobreposição de biomas para identificar as regras mais caras.');
  }
  if (structuresOf(project).some(s => s.enabled && s.assembly && (s.assembly.size > 10 || s.assembly.maxDistance > 96)) ||
      (structuresOf(project).some(s => s.enabled && s.assembly) && piecesOf(project).length + poolsOf(project).length > 24) ||
      structureSetsOf(project).some(s => s.enabled && s.spacing < 10 && s.frequency > 0.5)) {
    warnings.push('Estruturas com montagem extensa ou posicionamento frequente podem encarecer a preparação dos chunks vizinhos.');
  }
  return warnings;
}
