import { useState } from 'react';
import { biomeIdOfPath, buildResources, dimensionReferencedIds, isTerrainDimension, orePlans, oresOf, validateOres, type Project } from '@worldforge/project-core';
import { ORE_DEFAULTS, blockIdOf, newOreId, oreAttemptProfile, type OreDef } from '@worldforge/worldgen';
import { useEditor } from '../state/context';
import { BiomeStatus, IdStatus, biomeOptions } from './Inspector';

const withOres = (q: Project, ores: OreDef[]): Project => ({ ...q, modules: { ...q.modules, ores: { ...(q.modules.ores ?? {}), ores } } });

/** Aba Ores: minérios como configured/placed features nativas, associados aos biomas (UNDERGROUND_ORES). */
export function OresPanel() {
  const ed = useEditor();
  const ores = oresOf(ed.project);
  const [sel, setSel] = useState<string | null>(null);
  const cur = ores.find((o) => o.id === sel) ?? ores[0];
  const set = (label: string, next: OreDef[]) => ed.apply(`Ores: ${label}`, (q) => withOres(q, next));
  const add = () => {
    const name = prompt('Nome do minério', 'Novo minério');
    if (!name) return;
    const id = newOreId(ores, name);
    const terrainBiomes = [...new Set(ed.project.dimensions.flatMap((d) => dimensionReferencedIds(d).biomes))];
    const own = Object.keys(ed.project.resources).map(biomeIdOfPath).filter(Boolean) as string[];
    set(`adicionar ${name}`, [...ores, { id, name, ...structuredClone(ORE_DEFAULTS), biomes: terrainBiomes.filter((b) => own.includes(b)) }]);
    setSel(id);
  };
  const plans = orePlans(ed.project, new Set(Object.keys(buildResources(ed.project))));
  return (
    <div className="module-panel">
      <h2>Ores <small>configured_feature + placed_feature nativas · etapa UNDERGROUND_ORES</small></h2>
      <div className="row">
        <button onClick={add}>＋ Minério</button>
        <button disabled={!cur} onClick={() => { if (!cur) return; const id = newOreId(ores, cur.id); set(`duplicar ${cur.name}`, [...ores, { ...structuredClone(cur), id, name: `${cur.name} (cópia)` }]); setSel(id); }}>Duplicar</button>
        <button disabled={!cur} onClick={() => { const name = prompt('placed_feature existente a reutilizar', 'minecraft:ore_diamond'); if (!name) return; const id = newOreId(ores, name.split(':')[1] ?? 'reuso'); set(`reutilizar ${name}`, [...ores, { id, name, ...structuredClone(ORE_DEFAULTS), reuse: name, biomes: cur?.biomes ?? [] }]); setSel(id); }}>Reutilizar feature…</button>
        {cur && <button className="danger" onClick={() => { set(`remover ${cur.name}`, ores.filter((o) => o.id !== cur.id)); setSel(null); }}>Remover</button>}
      </div>
      <div className="biome-layout">
        <div className="biome-list">
          {!ores.length && <p className="hint">Nenhum minério. Biomas vanilla/de mods mantêm os minérios que já têm.</p>}
          {ores.map((o) => {
            const pl = plans.find((x) => x.ore.id === o.id);
            return (
              <div key={o.id} className={`node ${cur?.id === o.id ? 'sel' : ''} ${o.enabled ? '' : 'off'}`} onClick={() => setSel(o.id)}>
                <input type="checkbox" checked={o.enabled} onClick={(e) => e.stopPropagation()} onChange={(e) => set(`${o.name}: ativo`, ores.map((x) => (x.id === o.id ? { ...x, enabled: e.target.checked } : x)))} />
                <span className="swatch" style={{ background: ed.blockColors[blockIdOf(o.targets[0]?.state ?? 'minecraft:stone')] ?? '#888' }} />{o.name}
                {o.reuse && <small> · reuso</small>}{pl?.global.length ? <span className="badge warn" title={`Alcance global: ${pl.global.join(', ')}`}>global</span> : null}
              </div>
            );
          })}
        </div>
        {cur && <OreEditor key={cur.id} ore={cur} onChange={(patch, label) => set(`${cur.name}: ${label}`, ores.map((x) => (x.id === cur.id ? { ...x, ...patch } : x)))} />}
      </div>
    </div>
  );
}

function OreEditor({ ore: o, onChange }: { ore: OreDef; onChange(patch: Partial<OreDef>, label: string): void }) {
  const ed = useEditor();
  const issues = validateOres(ed.project).filter((i) => i.path.includes(`ores[${oresOf(ed.project).indexOf(o)}]`));
  const own = new Set(Object.keys(ed.project.resources).map(biomeIdOfPath).filter(Boolean));
  const field = (k: string) => `ore:${o.id}:${k}`;
  const focus = (k: string) => ({ onFocus: () => ed.setActiveBlockField(field(k)), className: ed.activeBlockField === field(k) ? 'active' : '' });
  const num = (k: keyof OreDef, label: string, tip: string, step = 1, min?: number, max?: number) => (
    <label className="inline small" title={tip}><span className="lbl">{label}</span>
      <input type="number" step={step} min={min} max={max} value={o[k] as number} onChange={(e) => onChange({ [k]: step < 1 ? Number(e.target.value) : Math.round(Number(e.target.value)) } as Partial<OreDef>, label)} /></label>
  );
  const terrainBiomes = [...new Set(ed.project.dimensions.filter(isTerrainDimension).flatMap((d) => dimensionReferencedIds(d).biomes))];
  return (
    <div className="biome-editor">
      <h3>{o.name} <small><code>{o.reuse || `${ed.project.meta.namespace}:ore_${o.id}`}</code></small></h3>
      {issues.map((i) => <p key={i.path + i.message} className={i.level === 'error' ? 'err small' : 'warn small'}>{i.message}</p>)}
      <label className="inline small"><span className="lbl">Nome</span><input value={o.name} onChange={(e) => onChange({ name: e.target.value }, 'nome')} /></label>
      <datalist id="dl-biomes-ores">{biomeOptions(ed).map((b) => <option key={b} value={b} />)}</datalist>
      <datalist id="dl-blocks-ores">{[...ed.bridge.blocks].slice(0, 3000).map((b) => <option key={b} value={b} />)}</datalist>
      {o.reuse !== undefined ? (
        <label className="inline small" title="placed_feature existente (vanilla/mod): nada é gerado, só a associação aos biomas."><span className="lbl">Feature reutilizada</span>
          <input {...focus('reuse')} value={o.reuse} onChange={(e) => onChange({ reuse: e.target.value }, 'reuso')} /></label>
      ) : (<>
        <fieldset><legend>Targets (substituível → minério)</legend>
          {o.targets.map((t, j) => (
            <div key={j} className="inline small">
              <input {...focus(`target:${j}`)} list="dl-blocks-ores" title="Bloco ou #tag substituível" value={t.target} onChange={(e) => onChange({ targets: o.targets.map((x, k) => (k === j ? { ...x, target: e.target.value } : x)) }, 'target')} />→
              <input {...focus(`state:${j}`)} list="dl-blocks-ores" title="Blockstate do minério" value={t.state} onChange={(e) => onChange({ targets: o.targets.map((x, k) => (k === j ? { ...x, state: e.target.value } : x)) }, 'minério')} />
              <IdStatus id={t.state} registry="block" />
              <button className="icon tiny" onClick={() => onChange({ targets: o.targets.filter((_, k) => k !== j) }, 'remover target')}>✕</button>
            </div>
          ))}
          <button onClick={() => onChange({ targets: [...o.targets, { target: 'minecraft:stone', state: 'minecraft:stone' }] }, 'target')}>＋ target</button>
          <p className="hint">Clique num campo e escolha na paleta (Conteúdo: blocos, tags e biomas de qualquer mod).</p>
        </fieldset>
        <fieldset><legend>Distribuição</legend>
          {num('minY', 'Altitude mínima', 'Y mínimo das tentativas')}
          {num('maxY', 'Altitude máxima', 'Y máximo das tentativas')}
          <label className="inline small"><span className="lbl">Forma</span><select value={o.distribution} onChange={(e) => onChange({ distribution: e.target.value as OreDef['distribution'] }, 'distribuição')}><option value="uniform">uniforme</option><option value="triangle">triangular (pico no meio)</option></select></label>
          {num('size', 'Tamanho do veio', 'Parâmetro size do ore (forma do veio), não é contagem de blocos', 1, 0, 64)}
          {num('count', 'Tentativas por chunk', 'Tentativas de posicionar um veio; nem toda tentativa gera blocos', 1, 0, 256)}
          {num('rarity', 'Raridade (1 a cada N chunks)', '1 = todo chunk; rarity_filter', 1, 1)}
          {num('discardOnAir', 'Descarte exposto ao ar', '0 = nunca, 1 = sempre descarta blocos encostados no ar', 0.05, 0, 1)}
        </fieldset>
        <OreChart ore={o} />
      </>)}
      <fieldset><legend>Biomas</legend>
        {o.biomes.map((b) => <div key={b} className="inline small"><code>{b}</code><BiomeStatus id={b} />{!own.has(b) && <span className="badge warn" title="Bioma externo: biome modifier NeoForge vale em TODAS as dimensões que usam este bioma (ex.: Overworld). Prefira um bioma exclusivo do projeto (aba Biomes → Duplicar/Novo).">global</span>}
          <button className="icon tiny" onClick={() => onChange({ biomes: o.biomes.filter((x) => x !== b) }, 'remover bioma')}>✕</button></div>)}
        <input {...focus('biome')} list="dl-biomes-ores" placeholder="+ bioma (Enter ou paleta)" onKeyDown={(e) => { const v = (e.target as HTMLInputElement).value.trim(); if (e.key === 'Enter' && v && !o.biomes.includes(v)) { onChange({ biomes: [...o.biomes, v] }, 'bioma'); (e.target as HTMLInputElement).value = ''; } }} />
        <button onClick={() => onChange({ biomes: [...new Set([...o.biomes, ...terrainBiomes])] }, 'biomas das dimensões')}>+ biomas das dimensões</button>
        <p className="hint">Biomas do projeto recebem a feature direto em UNDERGROUND_ORES (sem duplicar). Biomas externos usam biome modifier NeoForge: alcance global.</p>
      </fieldset>
    </div>
  );
}

/** Gráfico vertical leve: tentativas esperadas por Y (aproximado; não é quantidade de blocos). */
function OreChart({ ore }: { ore: OreDef }) {
  const ed = useEditor();
  const dims = ed.project.dimensions.filter(isTerrainDimension);
  const lo = Math.min(ore.minY, ...dims.map((d) => d.preset.params.minY)), hi = Math.max(ore.maxY, ...dims.map((d) => d.preset.params.minY + d.preset.params.height - 1));
  const prof = oreAttemptProfile(ore, lo, hi);
  const bins = 48, per = Math.ceil(prof.length / bins);
  const rows: { y0: number; y1: number; w: number }[] = [];
  for (let i = 0; i < prof.length; i += per) { const s = prof.slice(i, i + per); rows.push({ y0: s[0].y, y1: s[s.length - 1].y, w: s.reduce((n, x) => n + x.w, 0) }); }
  const max = Math.max(1e-9, ...rows.map((r) => r.w));
  const sea = dims[0]?.preset.params.seaLevel;
  return (
    <div className="ore-chart" title="Distribuição APROXIMADA das tentativas por altura. Blocos reais dependem dos targets, cavernas e descarte.">
      {[...rows].reverse().map((r) => (
        <div key={r.y0} className="ore-row"><small>{r.y1 >= (sea ?? 1e9) && r.y0 <= (sea ?? -1e9) ? '≈ mar' : ''}{r.y0 % 64 === 0 || rows.length < 20 ? r.y0 : ''}</small>
          <span style={{ width: `${(r.w / max) * 100}%`, background: ed.blockColors[blockIdOf(ore.targets[0]?.state ?? 'minecraft:stone')] ?? '#c8a050' }} /></div>
      ))}
      <small className="hint">Y {hi} (topo) → {lo} · ≈ {(ore.count / Math.max(1, ore.rarity)).toFixed(1)} tentativas/chunk em média (não é contagem de blocos)</small>
    </div>
  );
}
