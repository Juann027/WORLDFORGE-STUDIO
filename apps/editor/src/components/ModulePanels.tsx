import { CALAMIDADE_ADAPTERS, CALAMIDADE_API, detectCalamidade } from '@worldforge/calamidade';
import { referencedIds } from '@worldforge/worldgen';
import type { ModuleId } from '@worldforge/project-core';
import { useEditor } from '../state/context';

const MODULES: { id: ModuleId; label: string; status: 'ativo' | 'leitura' | 'planejado' }[] = [
  { id: 'terrain', label: 'Terrain', status: 'ativo' },
  { id: 'biomes', label: 'Biomes', status: 'leitura' },
  { id: 'ores', label: 'Ores', status: 'planejado' },
  { id: 'structures', label: 'Structures', status: 'planejado' },
  { id: 'vegetation', label: 'Vegetation', status: 'planejado' },
  { id: 'mob_spawns', label: 'Mob Spawns', status: 'planejado' },
  { id: 'atmosphere', label: 'Atmosphere', status: 'planejado' },
  { id: 'calamidade', label: 'Calamidade', status: 'leitura' },
];

export function ModuleTabs() {
  const ed = useEditor();
  return (
    <nav className="tabs modules">
      {MODULES.map((m) => <button key={m.id} className={`${ed.module === m.id ? 'on' : ''} ${m.status}`} onClick={() => ed.setModule(m.id)} title={m.status}>{m.label}</button>)}
    </nav>
  );
}

export function ModulePanel() {
  const ed = useEditor();
  const m = MODULES.find((x) => x.id === ed.module)!;
  if (m.id === 'biomes') {
    const used = [...new Set(ed.project.dimensions.flatMap((d) => referencedIds(d.preset.params).biomes))];
    return (
      <div className="module-panel">
        <h2>Biomes <small>somente leitura na 0.1</small></h2>
        <p>Biomas usados pelo preset (editáveis no Inspector da dimensão): {used.map((b) => <code key={b}>{b}</code>)}</p>
        <p className="hint">Features, vegetação e spawns vêm dos biomas escolhidos (vanilla ou de mods). Edição de biomas próprios: etapa futura.</p>
        <h3>Biomas registrados no Minecraft conectado ({ed.bridge.biomes.length})</h3>
        <div className="mods">{ed.bridge.biomes.map((b) => <code key={b}>{b}</code>)}</div>
      </div>
    );
  }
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
