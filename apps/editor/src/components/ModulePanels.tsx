import { CALAMIDADE_ADAPTERS, CALAMIDADE_API, detectCalamidade } from '@worldforge/calamidade';
import { useState } from 'react';
import type { ModuleId } from '@worldforge/project-core';
import { BiomesPanel } from './BiomesPanel';
import { OresPanel } from './OresPanel';
import { StructuresPanel } from './StructuresPanel';
import { VegetationPanel } from './VegetationPanel';
import { MobSpawnsPanel } from './MobSpawnsPanel';
import { UndergroundPanel } from './UndergroundPanel';
import { useEditor } from '../state/context';

const MODULES: { id: ModuleId; label: string; status: 'ativo' | 'leitura' | 'planejado'; tip: string; keys: string }[] = [
  { id: 'terrain', label: 'Terrain', status: 'ativo', tip: 'Viewport do relevo: preview aproximado, amostra nativa e Preview in Minecraft. Parâmetros no Inspector.', keys: 'terreno relevo preview viewport dimensão dimension properties clima camadas materiais' },
  { id: 'biomes', label: 'Biomes', status: 'ativo', tip: 'Biomas do projeto (JSON 1.21.1) e distribuição por zona/clima.', keys: 'bioma clima temperatura umidade erosão weirdness multi_noise' },
  { id: 'ores', label: 'Ores', status: 'ativo', tip: 'Geração de minérios (configured/placed features).', keys: 'minério minerio ore veio' },
  { id: 'structures', label: 'Structures', status: 'ativo', tip: 'Estruturas NBT, conjuntos e Structure Assembly (jigsaw).', keys: 'estrutura nbt jigsaw assembly vila pool' },
  { id: 'vegetation', label: 'Vegetation', status: 'ativo', tip: 'Árvores, plantas, cogumelos e vegetação aquática.', keys: 'vegetação árvore arvore planta flor cogumelo' },
  { id: 'mob_spawns', label: 'Mob Spawns', status: 'ativo', tip: 'Spawns de mobs por bioma (spawners, spawn_costs, biome modifiers).', keys: 'mob spawn entidade criatura' },
  { id: 'underground', label: 'Underground', status: 'ativo', tip: 'Cavernas, aquíferos, biomas subterrâneos e decoração.', keys: 'caverna aquífero aquifero subterrâneo lush dripstone' },
  { id: 'atmosphere', label: 'Atmosphere', status: 'planejado', tip: 'Reservado (sem editor nesta versão).', keys: 'atmosfera céu névoa' },
  { id: 'calamidade', label: 'Calamidade', status: 'leitura', tip: 'Ponto de extensão Calamidade Awakening (só detecção/adaptadores).', keys: 'calamidade addon' },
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
  if (m.id === 'biomes') return <BiomesPanel />;
  if (m.id === 'ores') return <OresPanel />;
  if (m.id === 'structures') return <StructuresPanel />;
  if (m.id === 'vegetation') return <VegetationPanel />;
  if (m.id === 'mob_spawns') return <MobSpawnsPanel />;
  if (m.id === 'underground') return <UndergroundPanel />;
  if (m.id === 'calamidade') {
    const det = ed.bridge.hello ? detectCalamidade(ed.bridge.hello.mods) : null;
    return (
      <div className="module-panel">
        <h2>Calamidade Awakening <small>ponto de extensão</small></h2>
        <p>Detecção: {det === null ? 'conecte o Bridge' : det.present ? `instalado ${det.version}${det.inTestedRange ? '' : ' (fora da faixa testada)'}` : 'não instalado na instância'}.</p>
        <p className="hint">O editor não reimplementa as APIs do Calamidade. Os adaptadores abaixo estão reservados e versionados; marcar um adaptador no Inspector do Projeto declara a dependência e o lista como "exige Java" no AI Context. Previews nativos futuros rodarão no Bridge com o próprio Calamidade ({CALAMIDADE_API}).</p>
        <table className="tbl"><thead><tr><th>Adaptador</th><th>API Java</th><th>Versão</th><th>Status</th><th>No projeto</th></tr></thead><tbody>
          {CALAMIDADE_ADAPTERS.map((a) => <tr key={a.id}><td>{a.label}</td><td><code>{a.javaApi.join(', ')}</code></td><td>{a.adapterVersion}</td><td>{a.status}</td><td>{ed.project.modules.calamidade.enabled && ed.project.modules.calamidade.adapters.includes(a.id) ? '✓' : '—'}</td></tr>)}
        </tbody></table>
      </div>
    );
  }
  return (
    <div className="module-panel">
      <h2>{m.label} <small>planejado</small></h2>
      <p className="hint">Módulo reservado no formato do projeto (<code>modules.{m.id}</code>, campos preservados na importação). Sem editor nesta etapa; os biomas escolhidos mantêm suas próprias features.</p>
    </div>
  );
}
