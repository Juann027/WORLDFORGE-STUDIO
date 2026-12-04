// Cores aproximadas (constantes próprias, não extraídas de texturas vanilla).
const BASE: Record<string, string> = {
  'minecraft:grass_block': '#5f9e3a', 'minecraft:dirt': '#86603c', 'minecraft:stone': '#7d7d7d', 'minecraft:sand': '#dbcf9a',
  'minecraft:red_sand': '#bf6a2e', 'minecraft:gravel': '#857f7b', 'minecraft:water': '#2f5fd0', 'minecraft:snow_block': '#f1f7f7',
  'minecraft:podzol': '#5b4021', 'minecraft:mycelium': '#7a6b74', 'minecraft:clay': '#a1a6b3', 'minecraft:deepslate': '#4f4f53',
  'minecraft:sandstone': '#d8cb94', 'minecraft:terracotta': '#985e43', 'minecraft:moss_block': '#596e2d', 'minecraft:mud': '#3c3a3d',
  'minecraft:netherrack': '#6f3332', 'minecraft:end_stone': '#dbdea0', 'minecraft:basalt': '#4d4c51', 'minecraft:blackstone': '#2b2428',
  'minecraft:purple_terracotta': '#764656', 'minecraft:magenta_terracotta': '#96586c', 'minecraft:calcite': '#dfe0dc', 'minecraft:tuff': '#6c6d66',
  'minecraft:bedrock': '#3a3a3a', 'minecraft:lava': '#d4580f', 'minecraft:ice': '#91b7fd', 'minecraft:coarse_dirt': '#77553b',
};

export function hashColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 45% 50%)`;
}

export function blockColor(id: string, overrides: Record<string, string>): string {
  return overrides[id] ?? BASE[id] ?? hashColor(id);
}

export function parseColor(c: string): [number, number, number] {
  if (c.startsWith('#')) return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  const m = /hsl\((\d+) (\d+)% (\d+)%\)/.exec(c);
  if (!m) return [128, 128, 128];
  const h = +m[1] / 360, s = +m[2] / 100, l = +m[3] / 100;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t: number) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}
