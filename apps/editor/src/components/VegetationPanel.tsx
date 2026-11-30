import { useState } from 'react';
import { biomeIdOfPath, buildResources, dimensionReferencedIds, isTerrainDimension, validateVegetationModule, vegetationOf, vegetationPlans, withVegetation } from '@worldforge/project-core';
import { FOLIAGE_HEIGHT_FIELD, FOLIAGE_PLACERS, TRUNK_PLACERS, blockIdOf, newVegetation, newVegetationId, treeHeightRange, vegAttemptsPerChunk, type VegKind, type VegetationDef } from '@worldforge/worldgen';
import { useEditor } from '../state/context';
import { BiomeStatus, IdStatus, biomeOptions } from './Inspector';

const KIND_LABEL: Record<VegKind, string> = { tree: 'Árvore', plant: 'Plantas', mushroom: 'Cogumelos', aquatic: 'Aquática', reuse: 'Reuso de feature', cave: 'Caverna (painel Underground)' };

/** Aba Vegetation: configured/placed features nativas na etapa VEGETAL_DECORATION. */
export function VegetationPanel() {
  const ed = useEditor();
  const items = vegetationOf(ed.project);
  const [sel, setSel] = useState<string | null>(null);
  const cur = items.find((v) => v.id === sel) ?? items[0];
  const set = (label: string, next: VegetationDef[]) => ed.apply(`Vegetation: ${label}`, (q) => withVegetation(q, next));
  const own = Object.keys(ed.project.resources).map(biomeIdOfPath).filter(Boolean) as string[];
  const add = (kind: VegKind) => {
    const name = prompt(`Nome (${KIND_LABEL[kind]})`, KIND_LABEL[kind]);
    if (!name) return;
    const v = newVegetation(kind, newVegetationId(items, name), name);
    if (kind === 'reuse') { const r = prompt('placed_feature existente', v.reuse); if (!r) return; v.reuse = r; }
    v.biomes = [...new Set(ed.project.dimensions.flatMap((d) => dimensionReferencedIds(d).biomes))].filter((b) => own.includes(b));
    set(`adicionar ${name}`, [...items, v]); setSel(v.id);
  };
  const plans = vegetationPlans(ed.project, new Set(Object.keys(buildResources(ed.project))));
  return (
    <div className="module-panel">
      <h2>Vegetation <small>configured_feature + placed_feature nativas · etapa VEGETAL_DECORATION</small></h2>
      <div className="row">
        {(Object.keys(KIND_LABEL) as VegKind[]).map((k) => <button key={k} onClick={() => add(k)}>＋ {KIND_LABEL[k]}</button>)}
        <button disabled={!cur} onClick={() => { if (!cur) return; const id = newVegetationId(items, cur.id); set(`duplicar ${cur.name}`, [...items, { ...structuredClone(cur), id, name: `${cur.name} (cópia)` }]); setSel(id); }}>Duplicar</button>
        {cur && <button className="danger" onClick={() => { set(`remover ${cur.name}`, items.filter((v) => v.id !== cur.id)); setSel(null); }}>Remover</button>}
      </div>
      <div className="biome-layout">
        <div className="biome-list">
          {!items.length && <p className="hint">Nenhuma vegetação. Biomas vanilla/de mods mantêm a vegetação que já têm.</p>}
          {items.map((v) => {
            const pl = plans.find((x) => x.veg.id === v.id);
            return (
              <div key={v.id} className={`node ${cur?.id === v.id ? 'sel' : ''} ${v.enabled ? '' : 'off'}`} onClick={() => setSel(v.id)}>
                <input type="checkbox" checked={v.enabled} onClick={(e) => e.stopPropagation()} onChange={(e) => set(`${v.name}: ativo`, items.map((x) => (x.id === v.id ? { ...x, enabled: e.target.checked } : x)))} />
                <span className="swatch" style={{ background: ed.blockColors[blockIdOf(v.tree?.foliage ?? v.patch?.materials[0]?.state ?? 'minecraft:grass_block')] ?? '#4a7' }} />{v.name} <small>· {KIND_LABEL[v.kind]}</small>
                {pl?.global.length ? <span className="badge warn" title={`Alcance global: ${pl.global.join(', ')}`}>global</span> : null}
              </div>
            );
          })}
        </div>
        {cur && <VegEditor key={cur.id} v={cur} onChange={(patch, label) => set(`${cur.name}: ${label}`, items.map((x) => (x.id === cur.id ? { ...x, ...patch } : x)))} />}
      </div>
    </div>
  );
}

function VegEditor({ v, onChange }: { v: VegetationDef; onChange(patch: Partial<VegetationDef>, label: string): void }) {
  const ed = useEditor();
  const issues = validateVegetationModule(ed.project).filter((i) => i.path.startsWith(`modules.vegetation.items[${vegetationOf(ed.project).indexOf(v)}]`));
  const own = new Set(Object.keys(ed.project.resources).map(biomeIdOfPath).filter(Boolean));
  const field = (k: string) => `veg:${v.id}:${k}`;
  const focus = (k: string) => ({ onFocus: () => ed.setActiveBlockField(field(k)), className: ed.activeBlockField === field(k) ? 'active' : '', list: 'dl-blocks-veg' });
  const intIn = (label: string, val: number, set: (n: number) => void, tip = '', min?: number, max?: number) => (
    <label className="inline small" title={tip}><span className="lbl">{label}</span><input type="number" min={min} max={max} value={val} onChange={(e) => set(Math.round(Number(e.target.value)))} /></label>
  );
  const sub = <K extends 'tree' | 'patch' | 'mushroom' | 'aquatic'>(k: K, patch: Partial<NonNullable<VegetationDef[K]>>, label: string) => onChange({ [k]: { ...v[k], ...patch } } as Partial<VegetationDef>, label);
  const terrainBiomes = [...new Set(ed.project.dimensions.filter(isTerrainDimension).flatMap((d) => dimensionReferencedIds(d).biomes))];
  const t = v.tree, p = v.patch, m = v.mushroom, a = v.aquatic;
  return (
    <div className="biome-editor">
      <h3>{v.name} <small><code>{v.kind === 'reuse' ? v.reuse : `${ed.project.meta.namespace}:veg_${v.id}`}</code></small></h3>
      {issues.map((i) => <p key={i.path + i.message} className={i.level === 'error' ? 'err small' : 'warn small'}>{i.message}</p>)}
      <label className="inline small"><span className="lbl">Nome</span><input value={v.name} onChange={(e) => onChange({ name: e.target.value }, 'nome')} /></label>
      <datalist id="dl-biomes-veg">{biomeOptions(ed).map((b) => <option key={b} value={b} />)}</datalist>
      <datalist id="dl-blocks-veg">{[...ed.bridge.blocks].slice(0, 3000).map((b) => <option key={b} value={b} />)}</datalist>
      {v.kind === 'reuse' ? (
        <label className="inline small" title="placed_feature existente (vanilla/mod): só a associação aos biomas."><span className="lbl">Feature reutilizada</span>
          <input {...focus('reuse')} value={v.reuse ?? ''} onChange={(e) => onChange({ reuse: e.target.value }, 'reuso')} /></label>
      ) : (<>
        {t && <fieldset><legend>Árvore (minecraft:tree)</legend>
          {(['trunk', 'foliage', 'dirt'] as const).map((k) => (
            <label key={k} className="inline small"><span className="lbl">{{ trunk: 'Tronco', foliage: 'Folhagem', dirt: 'Bloco sob o tronco' }[k]}</span>
              <input {...focus(`tree:${k}`)} value={t[k]} onChange={(e) => sub('tree', { [k]: e.target.value }, k)} /><IdStatus id={t[k]} registry="block" /></label>
          ))}
          <label className="inline small"><span className="lbl">Trunk placer</span><select value={t.trunkPlacer} onChange={(e) => sub('tree', { trunkPlacer: e.target.value as typeof t.trunkPlacer }, 'trunk placer')}>{TRUNK_PLACERS.map((x) => <option key={x}>{x}</option>)}</select></label>
          {intIn('Altura base', t.baseHeight, (n) => sub('tree', { baseHeight: n }, 'altura'), 'base_height 0..32', 0, 32)}
          {intIn('Variação A', t.heightRandA, (n) => sub('tree', { heightRandA: n }, 'variação'), 'height_rand_a 0..24', 0, 24)}
          {intIn('Variação B', t.heightRandB, (n) => sub('tree', { heightRandB: n }, 'variação'), 'height_rand_b 0..24', 0, 24)}
          <label className="inline small"><span className="lbl">Foliage placer</span><select value={t.foliagePlacer} onChange={(e) => sub('tree', { foliagePlacer: e.target.value as typeof t.foliagePlacer }, 'foliage placer')}>{FOLIAGE_PLACERS.map((x) => <option key={x}>{x}</option>)}</select></label>
          {intIn('Raio da copa', t.foliageRadius, (n) => sub('tree', { foliageRadius: n }, 'raio'), 'radius 0..16', 0, 16)}
          {intIn('Deslocamento da copa', t.foliageOffset, (n) => sub('tree', { foliageOffset: n }, 'offset'), 'offset 0..16', 0, 16)}
          {FOLIAGE_HEIGHT_FIELD[t.foliagePlacer] && intIn(`Altura da copa (${FOLIAGE_HEIGHT_FIELD[t.foliagePlacer]!.key})`, t.foliageHeight, (n) => sub('tree', { foliageHeight: n }, 'altura da copa'), '', 0, FOLIAGE_HEIGHT_FIELD[t.foliagePlacer]!.max)}
          <TreePreview v={v} />
        </fieldset>}
        {m && <fieldset><legend>Cogumelos</legend>
          <label className="inline small"><span className="lbl">Forma</span><select value={m.form} onChange={(e) => { const form = e.target.value as typeof m.form; sub('mushroom', { form, ...(form === 'huge_brown' ? { cap: 'minecraft:brown_mushroom_block[down=false]' } : form === 'huge_red' ? { cap: 'minecraft:red_mushroom_block[down=false]' } : {}) }, 'forma'); }}>
            <option value="patch">grupo de cogumelos pequenos (random_patch)</option><option value="huge_red">gigante vermelho</option><option value="huge_brown">gigante marrom</option></select></label>
          {m.form !== 'patch' && <>
            <label className="inline small"><span className="lbl">Chapéu</span><input {...focus('mushroom:cap')} value={m.cap} onChange={(e) => sub('mushroom', { cap: e.target.value }, 'chapéu')} /></label>
            <label className="inline small"><span className="lbl">Caule</span><input {...focus('mushroom:stem')} value={m.stem} onChange={(e) => sub('mushroom', { stem: e.target.value }, 'caule')} /></label>
            {intIn('Raio do chapéu', m.radius, (n) => sub('mushroom', { radius: n }, 'raio'), 'foliage_radius', 0, 8)}
          </>}
        </fieldset>}
        {p && (v.kind === 'plant' || m?.form === 'patch') && <fieldset><legend>Materiais e agrupamento (random_patch + simple_block)</legend>
          {p.materials.map((x, j) => (
            <div key={j} className="inline small"><input {...focus(`mat:${j}`)} value={x.state} onChange={(e) => sub('patch', { materials: p.materials.map((y, k) => (k === j ? { ...y, state: e.target.value } : y)) }, 'material')} /><IdStatus id={x.state} registry="block" />
              peso <input type="number" min={1} value={x.weight} onChange={(e) => sub('patch', { materials: p.materials.map((y, k) => (k === j ? { ...y, weight: Math.max(1, Math.round(Number(e.target.value))) } : y)) }, 'peso')} />
              <button className="icon tiny" onClick={() => sub('patch', { materials: p.materials.filter((_, k) => k !== j) }, 'remover material')}>✕</button></div>
          ))}
          <button onClick={() => sub('patch', { materials: [...p.materials, { state: 'minecraft:dandelion', weight: 1 }] }, 'material')}>＋ material</button>
          {intIn('Tentativas do grupo', p.tries, (n) => sub('patch', { tries: n }, 'tries'), 'tries', 1, 1024)}
          {intIn('Espalhamento XZ', p.xzSpread, (n) => sub('patch', { xzSpread: n }, 'xz'), 'xz_spread', 0, 16)}
          {intIn('Espalhamento Y', p.ySpread, (n) => sub('patch', { ySpread: n }, 'y'), 'y_spread', 0, 16)}
          <p className="hint">Plantas só ficam onde sobrevivem (simple_block confere o bloco; plantas altas ocupam 2 blocos).</p>
        </fieldset>}
        {a && <fieldset><legend>Aquática</legend>
          <label className="inline small"><span className="lbl">Tipo</span><select value={a.form} onChange={(e) => sub('aquatic', { form: e.target.value as typeof a.form }, 'tipo')}><option value="seagrass">capim marinho</option><option value="kelp">alga (kelp)</option><option value="sea_pickle">pepino-do-mar</option></select></label>
          {a.form === 'seagrass' && <label className="inline small"><span className="lbl">Chance de capim alto</span><input type="number" step={0.05} min={0} max={1} value={a.probability} onChange={(e) => sub('aquatic', { probability: Number(e.target.value) }, 'probabilidade')} /></label>}
          {a.form === 'sea_pickle' && intIn('Pepinos por grupo', a.pickles, (n) => sub('aquatic', { pickles: n }, 'quantidade'), 'count', 0, 256)}
        </fieldset>}
        <fieldset><legend>Distribuição</legend>
          {intIn('Tentativas por chunk', v.count, (n) => onChange({ count: n }, 'count'), 'count', 0, 256)}
          {intIn('Raridade (1 a cada N chunks)', v.rarity, (n) => onChange({ rarity: Math.max(1, n) }, 'raridade'), 'rarity_filter', 1)}
          <label className="inline small" title="Superfície: heightmap. Faixa: a partir de um Y aleatório, procura o chão até 32 blocos abaixo (inclui cavernas)."><span className="lbl">Altitude</span>
            <select value={v.altitude ? 'range' : 'surface'} onChange={(e) => onChange({ altitude: e.target.value === 'range' ? { minY: 60, maxY: 120 } : null }, 'altitude')}><option value="surface">superfície</option><option value="range">faixa de Y</option></select></label>
          {v.altitude && <>{intIn('Y mínimo', v.altitude.minY, (n) => onChange({ altitude: { ...v.altitude!, minY: n } }, 'Y mín'))}{intIn('Y máximo', v.altitude.maxY, (n) => onChange({ altitude: { ...v.altitude!, maxY: n } }, 'Y máx'))}</>}
          <p className="hint">≈ {vegAttemptsPerChunk(v).toFixed(2)} tentativas/chunk {v.kind === 'plant' || m?.form === 'patch' ? `× ${p?.tries} plantas por grupo ` : ''}(antes de suporte, espaço e bioma).</p>
          <div className="small">Blocos de suporte (abaixo):</div>
          {v.support.map((s, j) => <div key={j} className="inline small"><input {...focus(`support:${j}`)} value={s} onChange={(e) => onChange({ support: v.support.map((x, k) => (k === j ? e.target.value : x)) }, 'suporte')} />
            <button className="icon tiny" onClick={() => onChange({ support: v.support.filter((_, k) => k !== j) }, 'remover suporte')}>✕</button></div>)}
          <input {...focus('support')} placeholder="+ bloco ou #tag (Enter ou paleta)" onKeyDown={(e) => { const x = (e.target as HTMLInputElement).value.trim(); if (e.key === 'Enter' && x && !v.support.includes(x)) { onChange({ support: [...v.support, x] }, 'suporte'); (e.target as HTMLInputElement).value = ''; } }} />
        </fieldset>
      </>)}
      <fieldset><legend>Biomas</legend>
        {v.biomes.map((b) => <div key={b} className="inline small"><code>{b}</code><BiomeStatus id={b} />{!own.has(b) && <span className="badge warn" title="Bioma externo: biome modifier NeoForge vale em TODAS as dimensões que usam este bioma.">global</span>}
          <button className="icon tiny" onClick={() => onChange({ biomes: v.biomes.filter((x) => x !== b) }, 'remover bioma')}>✕</button></div>)}
        <input onFocus={() => ed.setActiveBlockField(field('biome'))} className={ed.activeBlockField === field('biome') ? 'active' : ''} list="dl-biomes-veg" placeholder="+ bioma (Enter ou paleta)" onKeyDown={(e) => { const x = (e.target as HTMLInputElement).value.trim(); if (e.key === 'Enter' && x && !v.biomes.includes(x)) { onChange({ biomes: [...v.biomes, x] }, 'bioma'); (e.target as HTMLInputElement).value = ''; } }} />
        <button onClick={() => onChange({ biomes: [...new Set([...v.biomes, ...terrainBiomes])] }, 'biomas das dimensões')}>+ biomas das dimensões</button>
        <p className="hint">Biomas do projeto recebem a feature em VEGETAL_DECORATION (features existentes preservadas). Externos: biome modifier, alcance global.</p>
      </fieldset>
    </div>
  );
}

/** Silhueta lateral aproximada (Lightweight Rendering): tronco até a altura máxima + copa pelo raio/altura. Não é o formato exato do placer. */
function TreePreview({ v }: { v: VegetationDef }) {
  const ed = useEditor();
  const t = v.tree!;
  const [lo, hi] = treeHeightRange(t);
  const giant = ['giant_trunk_placer', 'mega_jungle_trunk_placer', 'dark_oak_trunk_placer'].includes(t.trunkPlacer) ? 2 : 1;
  const ch = Math.max(1, Math.min(t.foliageHeight || 2, 12)), r = t.foliageRadius + (giant - 1);
  const W = (r * 2 + giant + 2), H = hi + 3, s = Math.min(10, 160 / Math.max(W, H));
  const cx = Math.floor(W / 2), leaf = ed.blockColors[blockIdOf(t.foliage)] ?? '#3f8f3f', log = ed.blockColors[blockIdOf(t.trunk)] ?? '#7a5a32';
  const cells: { x: number; y: number; c: string; o: number }[] = [];
  for (let dy = 0; dy < ch; dy++) { const rr = t.foliagePlacer.includes('pine') || t.foliagePlacer.includes('spruce') ? Math.round(r * (dy + 1) / ch) : r - (dy === ch - 1 ? 1 : 0); for (let dx = -rr; dx < rr + giant; dx++) cells.push({ x: cx + dx, y: hi - dy + t.foliageOffset, c: leaf, o: 0.8 }); }
  for (let y = 0; y < hi; y++) for (let g = 0; g < giant; g++) cells.push({ x: cx + g, y, c: log, o: y < lo ? 1 : 0.5 });
  return (
    <div className="row" style={{ alignItems: 'flex-end', gap: 12 }} title="Silhueta aproximada; o formato real é do foliage/trunk placer do Minecraft.">
      <svg width={W * s} height={(H + t.foliageOffset) * s} style={{ background: '#0002' }}>
        {cells.map((q, i) => <rect key={i} x={q.x * s} y={(H + t.foliageOffset - 1 - q.y) * s} width={s} height={s} fill={q.c} opacity={q.o} />)}
      </svg>
      <small className="hint">tronco {lo}–{hi} blocos (translúcido = variação) · copa raio {t.foliageRadius}</small>
    </div>
  );
}
