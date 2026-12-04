import type { TerrainSample } from '@worldforge/worldgen';
import { blockColor, hashColor, parseColor } from '../lib/colors';

export type ViewMode = 'surface' | 'height' | 'biome' | ClimateView;
export const CLIMATE_VIEWS = ['temperature', 'humidity', 'continentalness', 'erosion', 'weirdness'] as const;
export type ClimateView = (typeof CLIMATE_VIEWS)[number];

/** Pinta a amostra em pixels (1 pixel = 1 ponto). Relevo sombreado; água tingida pela profundidade. */
export function paintSample(canvas: HTMLCanvasElement, s: TerrainSample, mode: ViewMode, colors: Record<string, string>) {
  canvas.width = s.width; canvas.height = s.depth;
  const g = canvas.getContext('2d')!;
  const img = g.createImageData(s.width, s.depth);
  const surf = s.surfacePalette.map((b) => parseColor(blockColor(b, colors)));
  const bio = s.biomePalette.map((b) => parseColor(hashColor(b)));
  let min = Infinity, max = -Infinity;
  for (const h of s.heights) { if (h < min) min = h; if (h > max) max = h; }
  const water = parseColor(blockColor('minecraft:water', colors));
  for (let j = 0; j < s.depth; j++) for (let i = 0; i < s.width; i++) {
    const k = j * s.width + i, h = s.heights[k];
    let c: number[];
    const cm = mode !== 'surface' && mode !== 'height' && mode !== 'biome' ? s.climate?.[mode] : undefined;
    if (cm) { const t = Math.max(-1, Math.min(1, cm[k])); c = t < 0 ? [60 + 60 * (1 + t), 110 + 80 * (1 + t), 230] : [230, 200 - 140 * t, 190 - 150 * t]; }
    else if (mode === 'height') { const t = (h - min) / Math.max(1, max - min); c = [t * 255, t * 255, t * 255]; }
    else {
      c = mode === 'biome' ? bio[s.biomes[k]] : surf[s.surface[k]] ?? [128, 128, 128];
      const hl = i > 0 ? s.heights[k - 1] : h, hu = j > 0 ? s.heights[k - s.width] : h;
      const shade = Math.max(0.6, Math.min(1.35, 1 + ((h - hl) + (h - hu)) * 0.08 / Math.max(1, s.step / 2)));
      c = c.map((v) => v * shade);
      if (s.water[k] && mode === 'surface') { const d = Math.min(1, (s.seaLevel - h) / 30); const a = 0.45 + 0.45 * d; c = c.map((v, n) => v * (1 - a) + water[n] * a); }
    }
    img.data.set([c[0], c[1], c[2], 255], k * 4);
  }
  g.putImageData(img, 0, 0);
}
