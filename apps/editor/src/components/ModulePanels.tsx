import { CalamidadePanel } from './CalamidadePanel';
import { useState } from 'react';
import type { ModuleId } from '@worldforge/project-core';
import { BiomesPanel } from './BiomesPanel';
import { OresPanel } from './OresPanel';
import { StructuresPanel } from './StructuresPanel';
import { VegetationPanel } from './VegetationPanel';
import { MobSpawnsPanel } from './MobSpawnsPanel';
import { UndergroundPanel } from './UndergroundPanel';
import { WorldgenPanel } from './WorldgenPanel';
import { CompositionPanel } from './CompositionPanel';
import { useEditor } from '../state/context';

const MODULES: { id: ModuleId; label: string; status: 'ativo' | 'leitura' | 'planejado'; tip: string; keys: string }[] = [
  { id: 'composition', label: 'Modules', status: 'ativo', tip: 'Biblioteca de módulos e composição semântica: monte uma dimensão com módulos e parâmetros; o compilador gera o worldgen nativo.', keys: 'módulos modulos biblioteca composição receita recipe ilhas cavernas floresta cristal ruínas habitat semântico' },
  { id: 'terrain', label: 'Terrain', status: 'ativo', tip: 'Viewport do relevo: preview aproximado, amostra nativa e Preview in Minecraft. Parâmetros no Inspector.', keys: 'terreno relevo preview viewport dimensão dimension properties clima camadas materiais' },
  { id: 'worldgen', label: 'Worldgen', status: 'ativo', tip: 'Composição modular do terreno, corte vertical, density functions, surface rules, carvers e recursos nativos (original × atual).', keys: 'density function noise router composição ilhas flutuantes faixa surface rule teto carver canyon nativo importado diff json avançado' },
  { id: 'biomes', label: 'Biomes', status: 'ativo', tip: 'Biomas do projeto (JSON 1.21.1) e distribuição por zona/clima.', keys: 'bioma clima temperatura umidade erosão weirdness multi_noise' },
  { id: 'ores', label: 'Ores', status: 'ativo', tip: 'Geração de minérios (configured/placed features).', keys: 'minério minerio ore veio' },
  { id: 'structures', label: 'Structures', status: 'ativo', tip: 'Estruturas NBT, conjuntos e Structure Assembly (jigsaw).', keys: 'estrutura nbt jigsaw assembly vila pool' },
  { id: 'vegetation', label: 'Vegetation', status: 'ativo', tip: 'Árvores, plantas, cogumelos e vegetação aquática.', keys: 'vegetação árvore arvore planta flor cogumelo' },
  { id: 'mob_spawns', label: 'Mob Spawns', status: 'ativo', tip: 'Spawns de mobs por bioma (spawners, spawn_costs, biome modifiers).', keys: 'mob spawn entidade criatura' },
  { id: 'underground', label: 'Underground', status: 'ativo', tip: 'Cavernas, aquíferos, biomas subterrâneos e decoração.', keys: 'caverna aquífero aquifero subterrâneo lush dripstone' },
  { id: 'atmosphere', label: 'Atmosphere', status: 'planejado', tip: 'Reservado (sem editor nesta versão).', keys: 'atmosfera céu névoa' },
  { id: 'calamidade', label: 'Calamidade', status: 'ativo', tip: 'Cenas, céu por dimensão e exportação de addon NeoForge.', keys: 'calamidade addon' },
];
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function ModuleTabs() {
  const ed = useEditor();
  const [q, setQ] = useState('');
  const match = (m: (typeof MODULES)[number]) => !q || norm(`${m.label} ${m.keys} ${m.tip}`).includes(norm(q));
  return (
    <nav className="tabs modules">
      <input className="module-search" placeholder="🔎 módulo…" value={q} onChange={(e) => setQ(e.target.value)} title="Filtra os módulos por nome ou assunto (ex.: caverna, clima, nbt)"
        onKeyDown={(e) => { const f = MODULES.find(match); if (e.key === 'Enter' && f) { ed.setModule(f.id); setQ(''); } if (e.key === 'Escape') setQ(''); }} />
      {MODULES.map((m) => <button key={m.id} className={`${ed.module === m.id ? 'on' : ''} ${m.status} ${match(m) ? '' : 'hidden'}`} onClick={() => ed.setModule(m.id)} title={`${m.tip} (${m.status})`}>{m.label}</button>)}
    </nav>
  );
}

export function ModulePanel() {
  const ed = useEditor();
  const m = MODULES.find((x) => x.id === ed.module)!;
  if (m.id === 'composition') return <CompositionPanel />;
  if (m.id === 'worldgen') return <WorldgenPanel />;
  if (m.id === 'biomes') return <BiomesPanel />;
  if (m.id === 'ores') return <OresPanel />;
  if (m.id === 'structures') return <StructuresPanel />;
  if (m.id === 'vegetation') return <VegetationPanel />;
  if (m.id === 'mob_spawns') return <MobSpawnsPanel />;
  if (m.id === 'underground') return <UndergroundPanel />;
  if (m.id === 'calamidade') return <CalamidadePanel />;
  return (
    <div className="module-panel">
      <h2>{m.label} <small>planejado</small></h2>
      <p className="hint">Módulo reservado no formato do projeto (<code>modules.{m.id}</code>, campos preservados na importação). Sem editor nesta etapa; os biomas escolhidos mantêm suas próprias features.</p>
    </div>
  );
}
