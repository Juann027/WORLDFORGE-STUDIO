import { isTerrainDimension, type TerrainDimension } from '@worldforge/project-core';
import { TERRAIN_PRESETS, columnBands, newLayerId, normalizeBlockState, type MaterialLayer } from '@worldforge/worldgen';
import { useEditor } from '../state/context';
import { IdStatus, PropsHint } from './Inspector';

/** Camadas de material personalizadas (ordem = precedência) + vista lateral simplificada com cores representativas. */
export function LayersEditor({ index }: { index: number }) {
  const ed = useEditor();
  const d = ed.project.dimensions[index] as TerrainDimension;
  const p = d.preset.params;
  const layers = p.layers;
  const setLayers = (label: string, next: MaterialLayer[]) => ed.apply(`${d.id}: ${label}`, (q) => ({ ...q, dimensions: q.dimensions.map((x, i) => (i === index && isTerrainDimension(x) ? { ...x, preset: { ...x.preset, params: { ...x.preset.params, layers: next } } } : x)) }));
  const upd = (i: number, patch: Partial<MaterialLayer>, label = `camada ${layers[i].name}`) => setLayers(label, layers.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const move = (i: number, dir: -1 | 1) => { const j = i + dir; if (j < 0 || j >= layers.length) return; const n = [...layers]; [n[i], n[j]] = [n[j], n[i]]; setLayers(`mover camada ${layers[i].name}`, n); };
  const add = () => {
    const id = newLayerId(layers);
    setLayers('adicionar camada', [...layers, { id, name: `Camada ${layers.length + 1}`, block: 'minecraft:andesite', enabled: true, mode: 'absolute', offset: 0, thickness: 4, fromY: p.seaLevel - 24, toY: p.seaLevel - 16 }]);
  };
  const dup = (i: number) => { const n = [...layers]; n.splice(i + 1, 0, { ...layers[i], id: newLayerId(layers), name: `${layers[i].name} (cópia)` }); setLayers(`duplicar camada ${layers[i].name}`, n); };
  const maxY = p.minY + p.height - 1;
  return (
    <fieldset><legend>Camadas personalizadas</legend>
      {layers.map((l, i) => {
        const field = `layer:${l.id}`;
        return (
          <div key={l.id} className={`layer-row ${l.enabled ? '' : 'off'} ${ed.activeBlockField === field ? 'active' : ''}`}>
            <div className="row">
              <input type="checkbox" title="Ativada" checked={l.enabled} onChange={(e) => upd(i, { enabled: e.target.checked })} />
              <input className="name" value={l.name} onChange={(e) => upd(i, { name: e.target.value })} title={`ID estável: ${l.id}`} />
              <button className="icon tiny" title="Subir (mais prioridade)" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button className="icon tiny" title="Descer" disabled={i === layers.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button className="icon tiny" title="Duplicar" onClick={() => dup(i)}>⧉</button>
              <button className="icon tiny" title="Remover" onClick={() => setLayers(`remover camada ${l.name}`, layers.filter((_, j) => j !== i))}>✕</button>
            </div>
            <label className="inline small"><span className="lbl">Bloco</span>
              <input list="dl-blocks" value={l.block} onFocus={() => ed.setActiveBlockField(field)} onChange={(e) => upd(i, { block: e.target.value })}
                onBlur={(e) => { try { const v = normalizeBlockState(e.target.value); if (v !== l.block) upd(i, { block: v }); } catch { /* sinalizado */ } }} />
              <IdStatus id={l.block} registry="block" /><PropsHint value={l.block} />
            </label>
            <label className="inline small"><span className="lbl">Modo</span>
              <select value={l.mode} onChange={(e) => upd(i, { mode: e.target.value as MaterialLayer['mode'] })}>
                <option value="surface">relativa à superfície</option><option value="absolute">Y absoluto (estrato)</option>
              </select>
              {l.mode === 'surface'
                ? <><span title="Blocos abaixo da superfície (0 = topo)">início</span><input type="number" min={0} value={l.offset} onChange={(e) => upd(i, { offset: Math.max(0, Math.round(Number(e.target.value))) })} />
                  <span>espessura</span><input type="number" min={1} value={l.thickness} onChange={(e) => upd(i, { thickness: Math.max(1, Math.round(Number(e.target.value))) })} /></>
                : <><span>Y</span><input type="number" min={p.minY} max={maxY} value={l.fromY} onChange={(e) => upd(i, { fromY: Math.round(Number(e.target.value)) })} />
                  <span>até</span><input type="number" min={p.minY} max={maxY} value={l.toY} onChange={(e) => upd(i, { toY: Math.round(Number(e.target.value)) })} /></>}
            </label>
          </div>
        );
      })}
      <button onClick={add}>＋ Camada</button>
      <p className="hint">Precedência: bedrock › praia/fundo do oceano › camadas (de cima para baixo) › superfície/subsuperfície › profunda › subterrâneo padrão. Relativas acompanham o relevo; absolutas formam estratos. Cavernas e ar nunca são preenchidos.</p>
      <SideView dim={d} />
    </fieldset>
  );
}

/** Corte lateral: colunas representativas (terra alta, litoral, fundo do mar) com cores dos blocos. Apenas visual. */
function SideView({ dim }: { dim: TerrainDimension }) {
  const ed = useEditor();
  const { type, params: p } = dim.preset;
  const info = TERRAIN_PRESETS[type];
  const color = (b: string) => ed.blockColors[b] ?? `hsl(${[...b].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 360} 30% 45%)`;
  const land = info.shape === 'floating' ? p.floatingAltitude + Math.round(p.floatingThickness / 2) : p.seaLevel + p.baseHeight + Math.max(6, Math.round(p.islandHeight * 0.6));
  const cols: [string, number][] = info.hasOcean
    ? [['terra', land], ['litoral', p.seaLevel + Math.max(0, p.beachHeight - 1)], ['oceano', p.seaLevel - Math.round(p.oceanDepth * 0.7)]]
    : [['terreno', land]];
  const top = Math.max(...cols.map((c) => c[1])) + 4, span = top - p.minY + 1, H = 220;
  return (
    <div className="sideview" title="Vista lateral simplificada (sem cavernas nem pontilhado de bedrock/profunda)">
      <div className="axis"><span>Y {top}</span><span>Y {p.minY}</span></div>
      {cols.map(([name, t]) => (
        <div key={name} className="col">
          <div className="stack" style={{ height: H }}>
            {info.hasOcean && t < p.seaLevel && <div style={{ height: ((p.seaLevel - 1 - t) / span) * H, marginTop: ((top - p.seaLevel + 1) / span) * H, background: color('minecraft:water'), opacity: 0.6 }} title="água" />}
            {!(info.hasOcean && t < p.seaLevel) && <div style={{ height: ((top - t) / span) * H }} />}
            {columnBands(type, p, t).map((b) => <div key={b.toY} style={{ height: Math.max(1, ((b.toY - b.fromY + 1) / span) * H), background: color(b.block) }} title={`${b.block} · Y ${b.fromY}..${b.toY}`} />)}
          </div>
          <small>{name}</small>
        </div>
      ))}
    </div>
  );
}
