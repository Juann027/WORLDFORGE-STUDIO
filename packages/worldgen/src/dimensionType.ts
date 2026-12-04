/**
 * Dimension Properties (0.8.4): campos nativos do `dimension_type` 1.21.1 com os limites dos codecs reais
 * (DimensionType.DIRECT_CODEC + guardY). Nada aqui exige Java: gravidade, velocidade do tempo ou efeitos de ambiente
 * personalizados NÃO existem no dimension_type vanilla e não são oferecidos.
 */
export type DimTypeFieldType = 'bool' | 'int' | 'number' | 'long' | 'tag' | 'rl' | 'light';
export interface DimTypeField {
  key: string; label: string; type: DimTypeFieldType; group: 'Tempo e luz' | 'Altura' | 'Mundo' | 'Mobs' | 'Visual';
  /** Campo opcional (pode ficar ausente no JSON). */
  optional?: boolean;
  min?: number; max?: number;
  /** Consequência no jogo (tooltip / dica). */
  tip: string;
}
export const DIMENSION_TYPE_FIELDS: readonly DimTypeField[] = [
  { key: 'fixed_time', label: 'Hora fixa', type: 'long', group: 'Tempo e luz', optional: true, tip: 'Congela o sol/lua neste tick do dia (6000 = meio-dia, 18000 = meia-noite). Ausente = ciclo normal. Camas só pulam a noite com ciclo normal.' },
  { key: 'has_skylight', label: 'Luz do céu', type: 'bool', group: 'Tempo e luz', tip: 'Desligado: sem luz do céu (escuro sem tochas, como Nether/End), sem clima visível.' },
  { key: 'ambient_light', label: 'Luz ambiente', type: 'number', group: 'Tempo e luz', tip: 'Brilho mínimo de todos os blocos (0 = Overworld, 0.1 = Nether). Valores altos deixam tudo claro.' },
  { key: 'min_y', label: 'min_y', type: 'int', group: 'Altura', min: -2032, max: 2031, tip: 'Base do mundo (múltiplo de 16). Sincronizado com noise_settings.' },
  { key: 'height', label: 'height', type: 'int', group: 'Altura', min: 16, max: 4064, tip: 'Altura total construível (múltiplo de 16, min_y+height ≤ 2032). Sincronizado com noise_settings.' },
  { key: 'logical_height', label: 'Altura lógica', type: 'int', group: 'Altura', min: 0, max: 4064, tip: 'Limite para teleporte de chorus/portais (≤ height). Nether usa 128 para não sair acima do teto.' },
  { key: 'has_ceiling', label: 'Teto', type: 'bool', group: 'Mundo', tip: 'Dimensão com teto: afeta mapas (padrão do Nether), spawn de phantoms e cálculo de spawn do jogador.' },
  { key: 'natural', label: 'Natural', type: 'bool', group: 'Mundo', tip: 'Bússolas/relógios funcionam; zombified piglins não surgem de portais. Desligado = bússola gira.' },
  { key: 'ultrawarm', label: 'Ultraquente', type: 'bool', group: 'Mundo', tip: 'Água evapora ao ser colocada, esponjas molhadas secam, lava flui mais rápido e mais longe.' },
  { key: 'coordinate_scale', label: 'Escala de coordenadas', type: 'number', group: 'Mundo', min: 1e-5, max: 3e7, tip: 'Multiplicador de coordenadas ao viajar por portal (Nether = 8).' },
  { key: 'bed_works', label: 'Cama funciona', type: 'bool', group: 'Mundo', tip: 'Desligado: camas EXPLODEM ao serem usadas.' },
  { key: 'respawn_anchor_works', label: 'Âncora funciona', type: 'bool', group: 'Mundo', tip: 'Desligado: âncoras de renascimento EXPLODEM ao serem usadas.' },
  { key: 'piglin_safe', label: 'Piglin seguro', type: 'bool', group: 'Mobs', tip: 'Desligado: piglins e hoglins zumbificam após alguns segundos.' },
  { key: 'has_raids', label: 'Raids', type: 'bool', group: 'Mobs', tip: 'Jogadores com Bad Omen podem iniciar raids.' },
  { key: 'monster_spawn_light_level', label: 'Luz p/ spawn de monstros', type: 'light', group: 'Mobs', min: 0, max: 15, tip: 'Monstros surgem só com luz total ≤ este valor (int ou faixa uniforme 0..15). Overworld = 0..7.' },
  { key: 'monster_spawn_block_light_limit', label: 'Limite de luz de bloco', type: 'int', group: 'Mobs', min: 0, max: 15, tip: 'Luz de BLOCO máxima onde monstros surgem (Overworld 0, Nether 15).' },
  { key: 'infiniburn', label: 'Fogo eterno', type: 'tag', group: 'Visual', tip: '#tag de blocos onde o fogo nunca apaga (ex.: #minecraft:infiniburn_overworld).' },
  { key: 'effects', label: 'Efeitos (céu)', type: 'rl', group: 'Visual', optional: true, tip: 'Renderização do céu/névoa no cliente: minecraft:overworld, the_nether ou the_end. IDs de mod exigem o mod no cliente; desconhecido = overworld.' },
];
/** Campos que o preset de propriedades/override nunca tocam (vêm do terreno). */
export const DIMENSION_TYPE_LOCKED = ['min_y', 'height'] as const;

const OVERWORLD = {
  ultrawarm: false, natural: true, coordinate_scale: 1.0, has_skylight: true, has_ceiling: false, ambient_light: 0.0,
  monster_spawn_light_level: { type: 'minecraft:uniform', min_inclusive: 0, max_inclusive: 7 }, monster_spawn_block_light_limit: 0,
  piglin_safe: false, bed_works: true, respawn_anchor_works: false, has_raids: true,
  infiniburn: '#minecraft:infiniburn_overworld', effects: 'minecraft:overworld',
};
export interface DimTypePreset { label: string; tip: string; values: Record<string, unknown> }
/** Presets editáveis (valores próprios do WorldForge, iguais aos vanilla). Não alteram terreno, biomas, materiais nem altura. */
export const DIMENSION_TYPE_PRESETS: Readonly<Record<string, DimTypePreset>> = {
  overworld: { label: 'Overworld', tip: 'Ciclo dia/noite, céu, camas.', values: { ...OVERWORLD } },
  nether: { label: 'Nether', tip: 'Ultraquente, teto, escala 8, camas explodem, céu do Nether.', values: {
    fixed_time: 18000, ultrawarm: true, natural: false, coordinate_scale: 8.0, has_skylight: false, has_ceiling: true, ambient_light: 0.1,
    monster_spawn_light_level: 7, monster_spawn_block_light_limit: 15, piglin_safe: true, bed_works: false, respawn_anchor_works: true, has_raids: false,
    infiniburn: '#minecraft:infiniburn_nether', effects: 'minecraft:the_nether' } },
  end: { label: 'End', tip: 'Sem luz do céu, hora fixa, camas explodem, céu do End.', values: {
    fixed_time: 6000, ultrawarm: false, natural: false, coordinate_scale: 1.0, has_skylight: false, has_ceiling: false, ambient_light: 0.0,
    monster_spawn_light_level: { type: 'minecraft:uniform', min_inclusive: 0, max_inclusive: 7 }, monster_spawn_block_light_limit: 0,
    piglin_safe: false, bed_works: false, respawn_anchor_works: false, has_raids: true, infiniburn: '#minecraft:infiniburn_end', effects: 'minecraft:the_end' } },
  eternal_night: { label: 'Noite eterna', tip: 'Overworld com hora fixa 18000 (meia-noite).', values: { ...OVERWORLD, fixed_time: 18000 } },
  eternal_day: { label: 'Dia eterno', tip: 'Overworld com hora fixa 6000 (meio-dia).', values: { ...OVERWORLD, fixed_time: 6000 } },
};

/** dimension_type de um preset de terreno: legado (mesma ordem de chaves) ⊕ overrides; min_y/height sempre do terreno. */
export function buildDimensionType(minY: number, height: number, overrides: Record<string, unknown> | undefined): Record<string, unknown> {
  const base: Record<string, unknown> = {
    ultrawarm: false, natural: true, coordinate_scale: 1.0, has_skylight: true, has_ceiling: false, ambient_light: 0.0,
    monster_spawn_light_level: { type: 'minecraft:uniform', min_inclusive: 0, max_inclusive: 7 }, monster_spawn_block_light_limit: 0,
    piglin_safe: false, bed_works: true, respawn_anchor_works: false, has_raids: true,
    logical_height: height, min_y: minY, height,
    infiniburn: '#minecraft:infiniburn_overworld', effects: 'minecraft:overworld',
  };
  const o = overrides ?? {};
  if (!Object.keys(o).length) return base;
  const out: Record<string, unknown> = 'fixed_time' in o ? { fixed_time: o.fixed_time } : {};
  for (const [k, v] of Object.entries(base)) out[k] = (DIMENSION_TYPE_LOCKED as readonly string[]).includes(k) || !(k in o) ? v : o[k];
  return out;
}

const RL = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
/** Mesmas regras do codec real (tipos, faixas, guardY). Retorna mensagens; vazio = o codec aceita. */
export function validateDimensionTypeJson(j: unknown): string[] {
  const out: string[] = [];
  if (typeof j !== 'object' || j === null || Array.isArray(j)) return ['dimension_type não é um objeto'];
  const o = j as Record<string, unknown>;
  for (const f of DIMENSION_TYPE_FIELDS) {
    const v = o[f.key];
    if (v === undefined) { if (!f.optional) out.push(`${f.key}: obrigatório`); continue; }
    const rng = (n: number) => (f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max);
    switch (f.type) {
      case 'bool': if (typeof v !== 'boolean') out.push(`${f.key}: deve ser true/false`); break;
      case 'int': if (!isInt(v) || rng(v)) out.push(`${f.key}: inteiro ${f.min}..${f.max}`); break;
      case 'long': if (!isInt(v)) out.push(`${f.key}: inteiro (long)`); break;
      case 'number': if (typeof v !== 'number' || !Number.isFinite(v) || rng(v)) out.push(`${f.key}: número${f.min !== undefined ? ` ${f.min}..${f.max}` : ''}`); break;
      case 'tag': if (typeof v !== 'string' || !v.startsWith('#') || !RL.test(v.slice(1).includes(':') ? v.slice(1) : `minecraft:${v.slice(1)}`)) out.push(`${f.key}: #tag de blocos`); break;
      case 'rl': break; // codec real: effects inválido cai em overworld (orElse) → só aviso (dimensionTypeWarnings)
      case 'light': {
        // Outros IntProviders (clamped, biased_to_bottom, weighted_list…) passam: só uniform/int são verificados aqui.
        const other = typeof v === 'object' && v !== null && typeof (v as { type?: unknown }).type === 'string' && (v as { type: string }).type !== 'minecraft:uniform' && (v as { type: string }).type !== 'uniform';
        const ok = other || (isInt(v) ? v >= 0 && v <= 15
          : typeof v === 'object' && v !== null && (v as { type?: unknown }).type === 'minecraft:uniform' && isInt((v as { min_inclusive?: unknown }).min_inclusive) && isInt((v as { max_inclusive?: unknown }).max_inclusive)
            && (v as { min_inclusive: number }).min_inclusive >= 0 && (v as { max_inclusive: number }).max_inclusive <= 15 && (v as { min_inclusive: number }).min_inclusive <= (v as { max_inclusive: number }).max_inclusive);
        if (!ok) out.push(`${f.key}: inteiro 0..15 ou {type: minecraft:uniform, min_inclusive ≤ max_inclusive em 0..15}`);
      }
    }
  }
  const { min_y: y, height: h, logical_height: lh } = o;
  if (isInt(y) && isInt(h)) {
    if (h % 16 !== 0) out.push('height deve ser múltiplo de 16');
    if (y % 16 !== 0) out.push('min_y deve ser múltiplo de 16');
    if (y + h > 2032) out.push('min_y + height deve ser ≤ 2032');
    if (isInt(lh) && lh > h) out.push('logical_height não pode ser maior que height');
  }
  return out;
}

/** Valores que o codec aceita mas que não fazem o esperado (avisos, não erros). */
export function dimensionTypeWarnings(j: unknown): string[] {
  const o = (typeof j === 'object' && j !== null ? j : {}) as Record<string, unknown>;
  const out: string[] = [];
  if (o.effects !== undefined && (typeof o.effects !== 'string' || !RL.test(o.effects.includes(':') ? o.effects : `minecraft:${o.effects}`))) out.push(`effects "${String(o.effects)}" inválido: o jogo usa minecraft:overworld.`);
  else if (typeof o.effects === 'string' && !['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end', 'overworld', 'the_nether', 'the_end'].includes(o.effects)) out.push(`effects ${o.effects}: exige o mod que o registra no cliente (senão, céu do overworld).`);
  if (typeof o.ambient_light === 'number' && (o.ambient_light < 0 || o.ambient_light > 1)) out.push('ambient_light fora de 0..1: aceito pelo codec, resultado visual imprevisível.');
  return out;
}
