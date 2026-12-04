import { isTerrainDimension, type TerrainDimension } from '@worldforge/project-core';
import { useEffect, useRef } from 'react';
import { LAYER_CONDITION_TYPES, NOISE_SCALES, TERRAIN_PRESETS, UNAVAILABLE_CONDITIONS, blockIdOf, columnBands, layerNoiseApprox, newLayerId, normalizeBlockState, type LayerCondition, type LayerConditionType, type MaterialLayer, type TerrainParams } from '@worldforge/worldgen';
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
            <LayerRules layer={l} p={p} onChange={(patch, label) => upd(i, patch, label)} />
          </div>
        );
      })}
      <button onClick={add}>＋ Camada</button>
      <p className="hint">Condições de cada camada combinam por E (AND); camada cujas condições falham deixa o bloco para as regras seguintes. Precedência: bedrock › praia/fundo do oceano › camadas (de cima para baixo) › superfície/subsuperfície › profunda › subterrâneo padrão. Relativas acompanham o relevo; absolutas formam estratos. Cavernas e ar nunca são preenchidos.</p>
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

const COND_LABEL: Record<LayerConditionType, string> = { y_range: 'Altitude Y', biome: 'Biomas', noise: 'Ruído', steep: 'Encosta íngreme (steep)', cold: 'Frio (neva)' };
const newCondId = (cs: LayerCondition[]) => { let n = 1; while (cs.some((c) => c.id === `c${n}`)) n++; return `c${n}`; };
const color = (ed: ReturnType<typeof useEditor>, b: string) => ed.blockColors[blockIdOf(b)] ?? `hsl(${[...b].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 360} 35% 50%)`;

/** Condições procedurais (surface rules nativas) e mistura de materiais por ruído de uma camada. */
function LayerRules({ layer: l, p, onChange }: { layer: MaterialLayer; p: TerrainParams; onChange(patch: Partial<MaterialLayer>, label: string): void }) {
  const ed = useEditor();
  const conds = l.conditions ?? [];
  const setC = (j: number, patch: Partial<LayerCondition> | null) => onChange({ conditions: patch === null ? conds.filter((_, k) => k !== j) : conds.map((c, k) => (k === j ? { ...c, ...patch } : c)) }, `condições ${l.name}`);
  const addC = (type: LayerConditionType) => onChange({ conditions: [...conds, {
    id: newCondId(conds), type,
    ...(type === 'y_range' ? { fromY: p.seaLevel, toY: p.seaLevel + 32 } : type === 'biome' ? { biomes: [p.islandBiome] } : type === 'noise' ? { scale: 32, min: 0, max: 1 } : {}),
  }] }, `condição ${COND_LABEL[type]} em ${l.name}`);
  const mats = l.mix?.materials ?? [];
  const setMix = (mix: MaterialLayer['mix'], label: string) => onChange({ mix }, label);
  const showMap = conds.some((c) => c.type === 'noise') || mats.length > 0;
  return (
    <details className="layer-rules" open={conds.length > 0 || mats.length > 0}>
      <summary>Condições ({conds.length}) · Materiais ({mats.length + 1})</summary>
      {conds.map((c, j) => (
        <div key={c.id} className="inline small cond">
          <b>{COND_LABEL[c.type]}</b>
          <label title="Inverte a condição (minecraft:not)"><input type="checkbox" checked={!!c.negate} onChange={(e) => setC(j, { negate: e.target.checked })} />não</label>
          {c.type === 'y_range' && <><input type="number" value={c.fromY} onChange={(e) => setC(j, { fromY: Math.round(Number(e.target.value)) })} />até<input type="number" value={c.toY} onChange={(e) => setC(j, { toY: Math.round(Number(e.target.value)) })} /></>}
          {c.type === 'biome' && <span className="chips">
            {(c.biomes ?? []).map((b) => <code key={b}>{b} <button className="icon tiny" onClick={() => setC(j, { biomes: c.biomes!.filter((x) => x !== b) })}>✕</button></code>)}
            <input list="dl-biomes" placeholder="+ bioma (Enter)" onKeyDown={(e) => { const v = (e.target as HTMLInputElement).value.trim(); if (e.key === 'Enter' && v && !(c.biomes ?? []).includes(v)) { setC(j, { biomes: [...(c.biomes ?? []), v] }); (e.target as HTMLInputElement).value = ''; } }} />
          </span>}
          {c.type === 'noise' && <>
            <select value={c.scale} title="Tamanho típico das manchas (blocos)" onChange={(e) => setC(j, { scale: Number(e.target.value) })}>{NOISE_SCALES.map((s) => <option key={s} value={s}>~{s} blocos</option>)}</select>
            <span title="Valor do ruído (≈ -1..1). Não é porcentagem: a área coberta é aproximada — veja o mapa.">valor</span>
            <input type="number" step={0.05} value={c.min} onChange={(e) => setC(j, { min: Number(e.target.value) })} />…<input type="number" step={0.05} value={c.max} onChange={(e) => setC(j, { max: Number(e.target.value) })} />
          </>}
          {(c.type === 'steep' || c.type === 'cold') && <small>{c.type === 'steep' ? 'limiar fixo do vanilla' : 'temperatura do bioma na altura (neve)'}</small>}
          <button className="icon tiny" title="Remover condição" onClick={() => setC(j, null)}>✕</button>
        </div>
      ))}
      <label className="inline small">+ condição
        <select value="" onChange={(e) => e.target.value && addC(e.target.value as LayerConditionType)}>
          <option value="">—</option>
          {LAYER_CONDITION_TYPES.map((t) => <option key={t} value={t}>{COND_LABEL[t]}</option>)}
          {UNAVAILABLE_CONDITIONS.map((u) => <option key={u.id} disabled title={u.reason}>{u.label} (indisponível: exige Java)</option>)}
        </select>
      </label>
      <div className="small"><b>Materiais</b> {mats.length > 0 && <select value={l.mix!.scale} title="Escala do ruído da mistura" onChange={(e) => setMix({ ...l.mix!, scale: Number(e.target.value) }, `escala da mistura ${l.name}`)}>{NOISE_SCALES.map((s) => <option key={s} value={s}>~{s} blocos</option>)}</select>}</div>
      {mats.map((m, j) => {
        const field = `layer:${l.id}:mix:${j}`;
        const upM = (patch: Partial<typeof m>) => setMix({ ...l.mix!, materials: mats.map((x, k) => (k === j ? { ...x, ...patch } : x)) }, `material ${j + 1} de ${l.name}`);
        return (
          <div key={j} className={`inline small cond ${ed.activeBlockField === field ? 'active' : ''}`}>
            <span className="swatch" style={{ background: color(ed, m.block) }} />
            <input list="dl-blocks" value={m.block} onFocus={() => ed.setActiveBlockField(field)} onChange={(e) => upM({ block: e.target.value })} />
            <IdStatus id={m.block} registry="block" />
            <span title="Faixa do ruído da mistura (≈ -1..1); faixas anteriores vencem">valor</span>
            <input type="number" step={0.05} value={m.min} onChange={(e) => upM({ min: Number(e.target.value) })} />…<input type="number" step={0.05} value={m.max} onChange={(e) => upM({ max: Number(e.target.value) })} />
            <button className="icon tiny" onClick={() => setMix(mats.length > 1 ? { ...l.mix!, materials: mats.filter((_, k) => k !== j) } : undefined, `remover material de ${l.name}`)}>✕</button>
          </div>
        );
      })}
      <div className="inline small"><span className="swatch" style={{ background: color(ed, l.block) }} />fallback: <code>{l.block}</code>
        <button className="icon tiny" onClick={() => setMix({ scale: l.mix?.scale ?? 16, materials: [...mats, { block: 'minecraft:cobblestone', min: 0.2, max: 2 }] }, `material em ${l.name}`)}>＋ material</button>
      </div>
      {showMap && <DistributionMap layer={l} seed={p.seed} />}
    </details>
  );
}

/** Mapa aproximado 512×512 blocos: material escolhido onde as condições de ruído passam; cinza = camada não se aplica. */
function DistributionMap({ layer: l, seed }: { layer: MaterialLayer; seed: string }) {
  const ed = useEditor();
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const g = cv.getContext('2d')!; const N = 64, S = 8;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = (i - N / 2) * S, z = (j - N / 2) * S;
      let ok = true;
      for (const c of l.conditions ?? []) if (c.type === 'noise') { const v = layerNoiseApprox(seed, `${l.id}_${c.id}`, c.scale ?? 64, x, z); const pass = v >= (c.min ?? 0) && v <= (c.max ?? 1); if (pass === !!c.negate) ok = false; }
      let b = l.block;
      if (ok && l.mix?.materials.length) { const v = layerNoiseApprox(seed, `${l.id}_mix`, l.mix.scale, x, z); b = l.mix.materials.find((m) => v >= m.min && v <= m.max)?.block ?? l.block; }
      g.fillStyle = ok ? color(ed, b) : '#2a2d33';
      g.fillRect(i, j, 1, 1);
    }
  }, [l, seed, ed.blockColors]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="distmap"><canvas ref={ref} width={64} height={64} /><small>APROXIMADO · 512×512 blocos ao redor de 0,0 · forma do ruído difere do nativo; condições de bioma/steep/frio não aparecem aqui</small></div>;
}
