// Ruído local APROXIMADO para preview. Não reproduz o NormalNoise do Minecraft;
// a geração nativa vem do Bridge. Determinístico por seed.

function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Perlin2D {
  private readonly p = new Uint8Array(512);
  private readonly ox: number;
  private readonly oz: number;
  constructor(seed: string | number) {
    const rnd = mulberry32(typeof seed === 'number' ? seed >>> 0 : hashSeed(seed));
    const perm = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    for (let i = 0; i < 512; i++) this.p[i] = perm[i & 255];
    this.ox = rnd() * 256; this.oz = rnd() * 256;
  }
  private static fade(t: number) { return t * t * t * (t * (t * 6 - 15) + 10); }
  private static grad(h: number, x: number, z: number) {
    switch (h & 7) {
      case 0: return x + z; case 1: return -x + z; case 2: return x - z; case 3: return -x - z;
      case 4: return x; case 5: return -x; case 6: return z; default: return -z;
    }
  }
  /** ~[-1, 1] */
  sample(x: number, z: number): number {
    x += this.ox; z += this.oz;
    const xi = Math.floor(x), zi = Math.floor(z);
    const xf = x - xi, zf = z - zi;
    const X = xi & 255, Z = zi & 255;
    const u = Perlin2D.fade(xf), v = Perlin2D.fade(zf);
    const p = this.p;
    const aa = p[p[X] + Z], ab = p[p[X] + Z + 1], ba = p[p[X + 1] + Z], bb = p[p[X + 1] + Z + 1];
    const l1 = Perlin2D.grad(aa, xf, zf) + u * (Perlin2D.grad(ba, xf - 1, zf) - Perlin2D.grad(aa, xf, zf));
    const l2 = Perlin2D.grad(ab, xf, zf - 1) + u * (Perlin2D.grad(bb, xf - 1, zf - 1) - Perlin2D.grad(ab, xf, zf - 1));
    return l1 + v * (l2 - l1);
  }
}

/**
 * Imita a ESTRUTURA do NormalNoise do Minecraft (duas PerlinNoise somadas, fator por oitava 2^(n-1)/(2^n-1) decaindo
 * pela metade, valueFactor = (1/6)/expectedDeviation). O Perlin base é próprio, então a forma difere do nativo;
 * a distribuição de valores foi calibrada contra amostras nativas (ver docs/LIMITATIONS.md).
 */
export class Fbm2D {
  private readonly a: Perlin2D[];
  private readonly b: Perlin2D[];
  private readonly valueFactor: number;
  private readonly lowest: number;
  constructor(seed: string, private readonly amplitudes: readonly number[]) {
    this.a = amplitudes.map((_, i) => new Perlin2D(`${seed}#a${i}`));
    this.b = amplitudes.map((_, i) => new Perlin2D(`${seed}#b${i}`));
    let first = amplitudes.findIndex((x) => x !== 0), last = amplitudes.length - 1;
    while (last > 0 && amplitudes[last] === 0) last--;
    if (first < 0) first = 0;
    const span = last - first;
    this.valueFactor = (1 / 6) / (0.1 * (1 + 1 / (span + 1)));
    const n = amplitudes.length;
    this.lowest = 2 ** (n - 1) / (2 ** n - 1);
  }
  private perlin(oct: Perlin2D[], x: number, z: number, baseFreq: number): number {
    let sum = 0, f = baseFreq, vf = this.lowest;
    for (let i = 0; i < oct.length; i++) {
      const amp = this.amplitudes[i];
      if (amp !== 0) sum += amp * oct[i].sample(x * f, z * f) * vf;
      f *= 2; vf /= 2;
    }
    return sum;
  }
  sample(x: number, z: number, baseFreq: number): number {
    const k = 1.0181268882175227;
    return (this.perlin(this.a, x, z, baseFreq) + this.perlin(this.b, x * k, z * k, baseFreq)) * this.valueFactor * CALIBRATION;
  }
}

/** Ajuste empírico da variância do Perlin 2D próprio em relação ao ImprovedNoise do Minecraft. */
export const CALIBRATION = 1.06;
