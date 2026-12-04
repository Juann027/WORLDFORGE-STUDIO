import { createDimension, isTerrainDimension, presetLabel } from '@worldforge/project-core';
import { isValidRL } from '@worldforge/worldgen';
import { useEditor, type Selection } from '../state/context';

export function Hierarchy() {
  const ed = useEditor();
  const p = ed.project;
  const sel = ed.selection;
  const is = (s: Selection) => JSON.stringify(s) === JSON.stringify(sel);
  const node = (s: Selection, label: React.ReactNode, icon: string, depth = 0) => (
    <div key={JSON.stringify(s)} className={`node ${is(s) ? 'sel' : ''}`} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => ed.select(s)}>
      <span className="ico">{icon}</span>{label}
    </div>
  );
  const resources = Object.keys(p.resources);
  const addDim = () => {
    const id = prompt('ID da nova dimensão', `${p.meta.namespace}:islands_${p.dimensions.length + 1}`);
    if (!id) return;
    if (!isValidRL(id) || p.dimensions.some((d) => d.id === id)) return ed.notify('ID inválido ou repetido.', 'error');
    ed.apply(`Adicionar ${id}`, (q) => ({ ...q, dimensions: [...q.dimensions, createDimension(id)] }));
    ed.select({ kind: 'dimension', index: p.dimensions.length });
  };
  return (
    <section className="panel grow">
      <div className="panel-head">Hierarquia</div>
      <div className="tree">
        {node({ kind: 'project' }, <b>{p.meta.name}</b>, '📁')}
        <div className="node group" style={{ paddingLeft: 22 }}><span className="ico">🌐</span>Dimensões <button className="icon tiny" title="Adicionar dimensão" onClick={addDim}>＋</button></div>
        {p.dimensions.map((d, i) => node({ kind: 'dimension', index: i }, <>{d.id} <small>{presetLabel(d)}</small></>, isTerrainDimension(d) ? '🏝' : '📦', 2))}
        {node({ kind: 'dependencies' }, <>Dependências <small>{p.dependencies.length}</small></>, '🔗', 1)}
        <div className="node group" style={{ paddingLeft: 22 }}><span className="ico">🧾</span>JSON importado <small>{resources.length}</small></div>
        {resources.slice(0, 200).map((r) => node({ kind: 'resource', path: r }, <span className="path">{r}</span>, '·', 2))}
        <div className="node group" style={{ paddingLeft: 22 }}><span className="ico">🖼</span>Assets <small>{p.assets.length}</small></div>
      </div>
    </section>
  );
}
