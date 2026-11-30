import { useState } from 'react';
import { MOB_CATEGORIES, SPAWN_DEFAULTS, biomeIdOfPath, biomeSpawners, buildResources, dimensionReferencedIds, newSpawnId, projectBiomes, removeBiomeSpawn, spawnPlans, spawnRulesOf, validateSpawns, withSpawnRules, type MobCategory, type SpawnRule } from '@worldforge/project-core';
import { useEditor } from '../state/context';
import { BiomeStatus, biomeOptions } from './Inspector';

const CAT_COLOR: Record<string, string> = { monster: '#c0504d', creature: '#6aa84f', ambient: '#8e7cc3', axolotls: '#e69ad1', underground_water_creature: '#3d85c6', water_creature: '#4fa3d8', water_ambient: '#76d7ea', misc: '#999' };

/** Aba Mob Spawns: spawners/spawn_costs dos biomas do projeto + add_spawns/remove_spawns NeoForge para externos. */
export function MobSpawnsPanel() {
  const ed = useEditor();
  const rules = spawnRulesOf(ed.project);
  const [sel, setSel] = useState<string | null>(null);
  const cur = rules.find((r) => r.id === sel) ?? rules[0];
  const set = (label: string, next: SpawnRule[]) => ed.apply(`Mob Spawns: ${label}`, (q) => withSpawnRules(q, next));
  const own = Object.keys(ed.project.resources).map(biomeIdOfPath).filter(Boolean) as string[];
  const add = (mode: SpawnRule['mode']) => {
    const entity = prompt(mode === 'add' ? 'EntityType (vanilla ou mod; ou escolha depois na paleta › Conteúdo › entity)' : 'EntityType a remover', 'minecraft:fox');
    if (!entity) return;
    const id = newSpawnId(rules, `${mode === 'remove' ? 'no_' : ''}${entity.split(':')[1] ?? 'spawn'}`);
    const cat = ed.project.contentRefs?.[entity]?.category;
    const biomes = [...new Set(ed.project.dimensions.flatMap((d) => dimensionReferencedIds(d).biomes))].filter((b) => own.includes(b));
    set(`adicionar ${id}`, [...rules, { id, name: entity, entity, ...structuredClone(SPAWN_DEFAULTS), mode, biomes, ...(typeof cat === 'string' && (MOB_CATEGORIES as readonly string[]).includes(cat.toLowerCase()) ? { category: cat.toLowerCase() as MobCategory } : {}) }]);
    setSel(id);
  };
  const plans = spawnPlans(ed.project, new Set(Object.keys(buildResources(ed.project))));
  return (
    <div className="module-panel">
      <h2>Mob Spawns <small>spawners · spawn_costs · NeoForge add_spawns/remove_spawns</small></h2>
      <div className="row">
        <button onClick={() => add('add')}>＋ Spawn</button>
        <button onClick={() => add('remove')}>＋ Remoção</button>
        <button disabled={!cur} onClick={() => { if (!cur) return; const id = newSpawnId(rules, cur.id); set(`duplicar ${cur.name}`, [...rules, { ...structuredClone(cur), id, name: `${cur.name} (cópia)` }]); setSel(id); }}>Duplicar</button>
        {cur && <button className="danger" onClick={() => { set(`remover ${cur.name}`, rules.filter((r) => r.id !== cur.id)); setSel(null); }}>Remover</button>}
      </div>
      <div className="biome-layout">
        <div className="biome-list">
          {!rules.length && <p className="hint">Nenhuma regra. Biomas mantêm os spawns que já têm.</p>}
          {[...MOB_CATEGORIES, 'remove' as const].map((cat) => {
            const list = rules.filter((r) => (cat === 'remove' ? r.mode === 'remove' : r.mode === 'add' && r.category === cat));
            if (!list.length) return null;
            return (
              <div key={cat}>
                <small className="hint">{cat === 'remove' ? 'remoções' : cat}</small>
                {list.map((r) => {
                  const pl = plans.find((x) => x.rule.id === r.id);
                  return (
                    <div key={r.id} className={`node ${cur?.id === r.id ? 'sel' : ''} ${r.enabled ? '' : 'off'}`} onClick={() => setSel(r.id)}>
                      <input type="checkbox" checked={r.enabled} onClick={(e) => e.stopPropagation()} onChange={(e) => set(`${r.name}: ativo`, rules.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)))} />
                      <span className="swatch" style={{ background: r.mode === 'remove' ? '#555' : CAT_COLOR[r.category] }} />{r.mode === 'remove' ? '− ' : ''}{r.name}
                      {r.mode === 'add' && <small> · {r.weight} · {r.minCount}–{r.maxCount}</small>}
                      {pl?.global.length ? <span className="badge warn" title={`Alcance global: ${pl.global.join(', ')}`}>global</span> : null}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
        {cur && <SpawnEditor key={cur.id} r={cur} onChange={(patch, label) => set(`${cur.name}: ${label}`, rules.map((x) => (x.id === cur.id ? { ...x, ...patch } : x)))} />}
      </div>
      <BiomeSpawnTable />
    </div>
  );
}

/** Placeholder leve: caixa com a largura/altura reportadas pelo Bridge (sem modelo). */
function EntityBox({ id }: { id: string }) {
  const ed = useEditor();
  const ref = ed.project.contentRefs?.[id];
  const w = typeof ref?.width === 'number' ? ref.width : null, h = typeof ref?.height === 'number' ? ref.height : null;
  const s = 24 / Math.max(1, w ?? 1, h ?? 1);
  return (
    <div className="row" style={{ alignItems: 'flex-end', gap: 8 }} title="Placeholder: dimensões da hitbox (Bridge). O modelo real fica a cargo do Minecraft.">
      <svg width={52} height={52} style={{ background: '#0002' }}>
        <rect x={26 - ((w ?? 0.6) * s) / 2} y={50 - (h ?? 1.8) * s} width={(w ?? 0.6) * s} height={(h ?? 1.8) * s} fill="none" stroke="#c8a050" strokeDasharray={w ? undefined : '3 2'} />
        <line x1={0} y1={50} x2={52} y2={50} stroke="#fff4" />
      </svg>
      <small className="hint">{id}{w && h ? ` · ${w}×${h} blocos` : ' · dimensões desconhecidas (escolha pela paleta com o Bridge)'}{typeof ref?.mod === 'string' ? ` · mod ${ref.mod}` : ''}{typeof ref?.category === 'string' ? ` · categoria natural ${String(ref.category).toLowerCase()}` : ''}</small>
    </div>
  );
}

function SpawnEditor({ r, onChange }: { r: SpawnRule; onChange(patch: Partial<SpawnRule>, label: string): void }) {
  const ed = useEditor();
  const issues = validateSpawns(ed.project).filter((i) => i.path === `modules.mob_spawns.rules[${spawnRulesOf(ed.project).indexOf(r)}]` || i.path.startsWith(`modules.mob_spawns.rules[${spawnRulesOf(ed.project).indexOf(r)}].`));
  const own = new Set(Object.keys(ed.project.resources).map(biomeIdOfPath).filter(Boolean));
  const field = (k: string) => `spawn:${r.id}:${k}`;
  const focus = (k: string) => ({ onFocus: () => ed.setActiveBlockField(field(k)), className: ed.activeBlockField === field(k) ? 'active' : '' });
  const num = (k: 'weight' | 'minCount' | 'maxCount', label: string, tip: string) => (
    <label className="inline small" title={tip}><span className="lbl">{label}</span><input type="number" min={1} value={r[k]} onChange={(e) => onChange({ [k]: Math.round(Number(e.target.value)) }, label)} /></label>
  );
  return (
    <div className="biome-editor">
      <h3>{r.name} <small>{r.mode === 'add' ? 'adicionar' : 'remover de todas as categorias'}</small></h3>
      {issues.map((i) => <p key={i.path + i.message} className={i.level === 'error' ? 'err small' : 'warn small'}>{i.message}</p>)}
      <label className="inline small"><span className="lbl">Nome</span><input value={r.name} onChange={(e) => onChange({ name: e.target.value }, 'nome')} /></label>
      <label className="inline small" title="Clique e escolha na paleta › Conteúdo › entity"><span className="lbl">EntityType</span><input {...focus('entity')} value={r.entity} onChange={(e) => onChange({ entity: e.target.value }, 'entidade')} /></label>
      <EntityBox id={r.entity} />
      {r.mode === 'add' && <fieldset><legend>Spawn</legend>
        <label className="inline small" title="Em biomas externos o NeoForge usa a categoria natural da entidade."><span className="lbl">Categoria</span>
          <select value={r.category} onChange={(e) => onChange({ category: e.target.value as MobCategory }, 'categoria')}>{MOB_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        {num('weight', 'Peso', 'Chance relativa dentro da categoria do bioma')}
        {num('minCount', 'Grupo mínimo', 'minCount')}
        {num('maxCount', 'Grupo máximo', 'maxCount')}
        <label className="inline small" title="spawn_costs: limita a densidade pelo potencial de spawn (como endermen/esqueletos no vale das almas)."><span className="lbl">Spawn cost</span>
          <input type="checkbox" checked={!!r.cost} onChange={(e) => onChange({ cost: e.target.checked ? { energyBudget: 0.12, charge: 1 } : null }, 'spawn cost')} /></label>
        {r.cost && <>
          <label className="inline small"><span className="lbl">energy_budget</span><input type="number" step={0.01} value={r.cost.energyBudget} onChange={(e) => onChange({ cost: { ...r.cost!, energyBudget: Number(e.target.value) } }, 'energy_budget')} /></label>
          <label className="inline small"><span className="lbl">charge</span><input type="number" step={0.1} value={r.cost.charge} onChange={(e) => onChange({ cost: { ...r.cost!, charge: Number(e.target.value) } }, 'charge')} /></label>
        </>}
        <p className="hint">Mesmo listada, a entidade só aparece se tiver spawn placement compatível (chão, água, escuridão etc.), dentro do limite da categoria. Entidades sem regra de spawn (ou não-Mob) não aparecem naturalmente.</p>
      </fieldset>}
      <fieldset><legend>Biomas</legend>
        <datalist id="dl-biomes-spawn">{biomeOptions(ed).map((b) => <option key={b} value={b} />)}</datalist>
        {r.biomes.map((b) => <div key={b} className="inline small"><code>{b}</code><BiomeStatus id={b} />{!own.has(b) && <span className="badge warn" title={`Bioma externo: biome modifier ${r.mode === 'add' ? 'add_spawns' : 'remove_spawns'} vale em TODAS as dimensões que usam este bioma (ex.: Overworld).`}>global</span>}
          <button className="icon tiny" onClick={() => onChange({ biomes: r.biomes.filter((x) => x !== b) }, 'remover bioma')}>✕</button></div>)}
        <input {...focus('biome')} list="dl-biomes-spawn" placeholder="+ bioma (Enter ou paleta)" onKeyDown={(e) => { const x = (e.target as HTMLInputElement).value.trim(); if (e.key === 'Enter' && x && !r.biomes.includes(x)) { onChange({ biomes: [...r.biomes, x] }, 'bioma'); (e.target as HTMLInputElement).value = ''; } }} />
        <p className="hint">Biomas do projeto: a entrada é gravada no JSON exportado (mesma entidade na categoria é substituída; demais preservadas). Externos: biome modifier NeoForge, alcance global.</p>
      </fieldset>
    </div>
  );
}

/** Spawns efetivos (após as regras) dos biomas do projeto, por categoria, com barras de peso relativo; ✕ remove do JSON do bioma. */
function BiomeSpawnTable() {
  const ed = useEditor();
  const res = buildResources(ed.project);
  const biomes = projectBiomes(ed.project);
  if (!biomes.length) return <p className="hint">Sem biomas do projeto. Crie/duplique na aba Biomes para editar spawns sem alcance global.</p>;
  return (
    <div>
      <h3>Spawns efetivos dos biomas do projeto</h3>
      {biomes.map((b) => {
        const eff = biomeSpawners(JSON.parse(res[b.path] ?? '{}'));
        const raw = biomeSpawners(b.json);
        const cats = Object.entries(eff).filter(([, l]) => l && l.length);
        return (
          <fieldset key={b.id}><legend>{b.id}</legend>
            {!cats.length && <small className="hint">sem spawns</small>}
            {cats.map(([cat, list]) => {
              const total = list!.reduce((n, e) => n + (Number(e.weight) || 0), 0) || 1;
              return (
                <div key={cat} className="small"><b style={{ color: CAT_COLOR[cat] }}>{cat}</b>
                  {list!.map((e, i) => {
                    const ri = (raw[cat] ?? []).findIndex((x) => x.type === e.type);
                    return (
                      <div key={e.type + i} className="ore-row" title={`${e.type}: peso ${e.weight}, grupo ${e.minCount}–${e.maxCount}`}>
                        <small style={{ minWidth: 220 }}>{e.type} <span className="hint">{e.minCount}–{e.maxCount}</span>{ri < 0 && <span className="badge">regra</span>}</small>
                        <span style={{ width: `${(Number(e.weight) / total) * 60}%`, background: CAT_COLOR[cat] }} />
                        <small>{((Number(e.weight) / total) * 100).toFixed(0)}%</small>
                        {ri >= 0 && <button className="icon tiny" title="Remover do JSON do bioma (desfazível)" onClick={() => ed.apply(`Mob Spawns: remover ${e.type} de ${b.id}`, (q) => removeBiomeSpawn(q, b.id, cat, ri))}>✕</button>}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </fieldset>
        );
      })}
    </div>
  );
}
