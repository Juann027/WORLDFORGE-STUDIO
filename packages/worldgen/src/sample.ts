/** Amostra compacta de terreno, comum ao preview local e ao Bridge. Arrays em ordem linha-maior (z, depois x). */
export interface TerrainSample {
  /** 'approximate' = preview local do WorldForge; 'native' = gerado pelo Minecraft via Bridge. */
  source: 'approximate' | 'native';
  dimension: string;
  originX: number;
  originZ: number;
  step: number;
  width: number;
  depth: number;
  seaLevel: number;
  /** Y do bloco sólido mais alto (sem fluidos). */
  heights: number[];
  /** 1 se a coluna tem fluido acima do terreno. */
  water: number[];
  biomePalette: string[];
  biomes: number[];
  surfacePalette: string[];
  surface: number[];
  /** Origem de cada bloco de superfície no nativo: 'loaded' (chunk real) ou 'base' (coluna base sem surface rules). */
  surfaceSource?: string;
  /** 0.8.3: mapas climáticos APROXIMADOS (só preview local com clima avançado). */
  climate?: Partial<Record<'temperature' | 'humidity' | 'continentalness' | 'erosion' | 'weirdness', number[]>>;
}

export interface SampleRequest { centerX: number; centerZ: number; size: number; step: number }

export const SAMPLE_LIMITS = { maxPoints: 128 * 128, maxSize: 4096, minStep: 1 } as const;

export function sampleGrid(req: SampleRequest): { originX: number; originZ: number; width: number; depth: number; step: number } {
  const integer = (v: number, fallback: number) => Number.isFinite(v) ? Math.floor(v) : fallback;
  const step = Math.min(SAMPLE_LIMITS.maxSize, Math.max(SAMPLE_LIMITS.minStep, integer(req.step, 4)));
  const size = Math.min(SAMPLE_LIMITS.maxSize, Math.max(step, integer(req.size, 512)));
  let n = Math.ceil(size / step);
  if (n * n > SAMPLE_LIMITS.maxPoints) n = Math.floor(Math.sqrt(SAMPLE_LIMITS.maxPoints));
  const half = Math.floor((n * step) / 2);
  return { originX: integer(req.centerX, 0) - half, originZ: integer(req.centerZ, 0) - half, width: n, depth: n, step };
}

export interface SampleComparison { points: number; meanAbsHeightDiff: number; maxAbsHeightDiff: number; landA: number; landB: number; waterAgreement: number }

export function compareSamples(a: TerrainSample, b: TerrainSample): SampleComparison | null {
  if (a.width !== b.width || a.depth !== b.depth || a.originX !== b.originX || a.originZ !== b.originZ || a.step !== b.step) return null;
  const n = a.heights.length;
  let sum = 0, max = 0, la = 0, lb = 0, agree = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(a.heights[i] - b.heights[i]);
    sum += d; if (d > max) max = d;
    if (!a.water[i]) la++; if (!b.water[i]) lb++;
    if (a.water[i] === b.water[i]) agree++;
  }
  return { points: n, meanAbsHeightDiff: sum / n, maxAbsHeightDiff: max, landA: la / n, landB: lb / n, waterAgreement: agree / n };
}
