// Adaptadores versionados para a futura integração com o Calamidade Awakening.
// NÃO reimplementa as APIs: só identifica dependências e reserva pontos de extensão.
// Referência: https://github.com/Juann027/Calamidade_Awakening-Mod-1.21.1 (API Java dev.calamidade_awakening.api.v1).

export const CALAMIDADE_MOD_ID = 'calamidade_awakening';
export const CALAMIDADE_API = 'dev.calamidade_awakening.api.v1';
/** Faixa testada como referência de API (0.14.0 era a versão atual na criação do adaptador). */
export const CALAMIDADE_VERSION_RANGE = '[0.14,0.15)';

export type AdapterStatus = 'reserved' | 'preview' | 'stable';

export interface CalamidadeAdapter {
  id: string;
  label: string;
  /** Classes da API v1 que o adaptador usará. */
  javaApi: string[];
  adapterVersion: number;
  status: AdapterStatus;
  /** Exige código Java no mod consumidor (o editor não gera Java). */
  requiresJava: boolean;
}

export const CALAMIDADE_ADAPTERS: readonly CalamidadeAdapter[] = [
  { id: 'sky', label: 'Custom Sky Engine', javaApi: ['Sky', 'SkyProfile', 'SkyProfiles', 'SkyBlend', 'StarField', 'Nebula'], adapterVersion: 0, status: 'reserved', requiresJava: true },
  { id: 'atmosphere', label: 'Atmosphere', javaApi: ['Atmosphere'], adapterVersion: 0, status: 'reserved', requiresJava: true },
  { id: 'light', label: 'Light Engine', javaApi: ['Light'], adapterVersion: 0, status: 'reserved', requiresJava: true },
  { id: 'effects', label: 'Effects', javaApi: ['Effects', 'EffectTriggers'], adapterVersion: 0, status: 'reserved', requiresJava: true },
  { id: 'timeline', label: 'Timeline', javaApi: ['Timeline'], adapterVersion: 0, status: 'reserved', requiresJava: true },
  { id: 'world_events', label: 'World Events', javaApi: ['WorldEvents'], adapterVersion: 0, status: 'reserved', requiresJava: true },
  { id: 'terrain', label: 'Terrain API', javaApi: ['TerrainEdit', 'TerrainShape', 'TerrainPalette'], adapterVersion: 0, status: 'reserved', requiresJava: true },
  { id: 'boss', label: 'Boss Engine', javaApi: ['Boss', 'Bosses'], adapterVersion: 0, status: 'reserved', requiresJava: true },
];

/** Bloco `modules.calamidade` do projeto. Campos desconhecidos são preservados pelo project-core. */
export interface CalamidadeModule {
  enabled: boolean;
  /** IDs de adaptadores que o projeto pretende usar. */
  adapters: string[];
  scenes?: import('./scene').Scene[];
  [k: string]: unknown;
}

export function defaultCalamidadeModule(): CalamidadeModule { return { enabled: false, adapters: [] }; }

export interface DetectedMod { id: string; version: string }

export function detectCalamidade(mods: readonly DetectedMod[]): { present: boolean; version?: string; inTestedRange: boolean } {
  const m = mods.find((x) => x.id === CALAMIDADE_MOD_ID);
  if (!m) return { present: false, inTestedRange: false };
  const [maj, min] = m.version.split('.').map((s) => parseInt(s, 10));
  return { present: true, version: m.version, inTestedRange: (maj === 0 && min === 14) || m.version === '0.17.1' };
}

/** Dependência e itens que exigem Java para o AI Context. */
export function calamidadeRequirements(mod: CalamidadeModule | undefined): { dependency?: { id: string; versionRange: string; required: boolean; reason: string }; unsupported: string[] } {
  if (mod?.enabled && mod.scenes?.length) return {
    dependency: {id: CALAMIDADE_MOD_ID, versionRange: '[0.17.1]', required: true, reason: 'WorldForge Scenes'},
    unsupported: (mod.adapters ?? []).map(id => 'Extensão Java declarada separadamente: ' + id),
  };
  if (!mod?.enabled || mod.adapters.length === 0) return { unsupported: [] };
  const used = CALAMIDADE_ADAPTERS.filter((a) => mod.adapters.includes(a.id));
  return {
    dependency: { id: CALAMIDADE_MOD_ID, versionRange: CALAMIDADE_VERSION_RANGE, required: true, reason: `Adaptadores: ${used.map((a) => a.id).join(', ')}` },
    unsupported: used.map((a) => `Calamidade ${a.label}: adaptador ${a.status} — requer código Java via ${CALAMIDADE_API}.{${a.javaApi.join(',')}}; não gerado pelo editor nesta versão.`),
  };
}

export * from './scene';
