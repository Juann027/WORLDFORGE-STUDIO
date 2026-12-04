// 1.5 Biblioteca de módulos e editor de composição. Mesmas funções da API (applyCompositionOp, compileComposition,
// compositionPreview): o que o usuário faz aqui é idêntico ao que um agente faz por MCP/HTTP/CLI ou offline.
import { useMemo, useRef, useState } from 'react';
import {
  applyCompositionOp, biomeIdOfPath, compileComposition, compositionDoc, compositionPreview, compositionStore, configuredModule, exportRecipe, importLibrary,
  MODULE_CATEGORIES, recipeFromComposition, registryFor, type CompositionOp, type CompositionPreview, type ModuleDef, type ParamSpec, type Project,
} from '@worldforge/project-core';
import { TERRAIN_PRESET_TYPES } from '@worldforge/worldgen';
import { useEditor } from '../state/context';

const CAT_LABEL: Record<string, string> = { terrain: 'Terreno', underground: 'Subterrâneo', environment: 'Biomas', surface: 'Superfície', vegetation: 'Vegetação', structures: 'Estruturas', population: 'População' };
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
function download(name: string, data: unknown) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function CompositionPanel() {
  const ed = useEditor();
  const reg = useMemo(() => registryFor(ed.project), [ed.project.modules]);
  const store = compositionStore(ed.project);
  const [compId, setCompId] = useState<string | null>(store.compositions[0]?.id ?? null);
  const comp = store.compositions.find((c) => c.id === compId) ?? store.compositions[0];
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>('');
  const [libSel, setLibSel] = useState<string | null>(null);
  const [instSel, setInstSel] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [raw, setRaw] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const run = (label: string, op: CompositionOp, after?: (p: Project) => void) => {
    try {
      const r = applyCompositionOp(ed.project, { composition: comp?.id, ...op });
      ed.apply(`Módulos: ${label}`, () => r.project);
      after?.(r.project);
      const w = r.diagnostics.filter((d) => d.level === 'warning');
      if (w.length) ed.notify(`⚠ ${w[0].path}: ${w[0].message}${w.length > 1 ? ` (+${w.length - 1})` : ''}`);
    } catch (e) { ed.notify(String((e as Error).message), 'error'); }
  };

  // estado compilado atual: instâncias expandidas (receitas) e diagnósticos
  const compiled = useMemo(() => (comp ? compileComposition(ed.project, comp) : null), [ed.project, comp]);
  const preview = useMemo<CompositionPreview | null>(() => { try { return comp ? compositionPreview(ed.project, comp.id) : null; } catch { return null; } }, [ed.project, comp]);
  const mods = reg.modules().filter((m) => (!cat || m.category === cat) && (!q || norm([m.id, m.title, m.ai, ...(m.tags ?? [])].join(' ')).includes(norm(q))));
  const recipes = reg.recipes().filter((r) => !cat && (!q || norm(`${r.id} ${r.title} ${r.ai ?? ''}`).includes(norm(q))));
  const libModule = libSel && reg.has(libSel) ? reg.module(libSel) : null;
  const inst = compiled?.instances.find((i) => i.id === instSel);
  const instDoc = comp?.modules.find((m) => m.id === instSel);
  const instModule = inst ? reg.module(inst.module) : null;
  const ownParams = instDoc ? (instDoc.params ?? {}) : (comp?.overrides?.[instSel ?? ''] ?? {});
  const projectBiomes = Object.keys(ed.project.resources).map(biomeIdOfPath).filter(Boolean) as string[];

  const newComposition = () => {
    const dims = ed.project.dimensions.map((d) => d.id).join(', ');
    const dim = prompt(`Dimensão alvo (existente: ${dims || 'nenhuma'}; novo ID cria uma dimensão)`, ed.project.dimensions[0]?.id ?? 'realm');
    if (!dim) return;
    const exists = ed.project.dimensions.some((d) => d.id === dim || d.id === `${ed.project.meta.namespace}:${dim}`);
    const preset = exists ? undefined : prompt(`Preset base (${TERRAIN_PRESET_TYPES.join(', ')})`, 'worldforge:continents') ?? undefined;
    const id = dim.split(':').pop()!.replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z]+/, '') || 'composition';
    run(`nova composição ${id}`, { op: 'composition.set', value: { format: 'worldforge-composition', version: 1, id, dimension: dim, ...(preset ? { create: { preset } } : {}), modules: [] } }, () => setCompId(id));
  };
  const addModule = (m: ModuleDef) => {
    if (!comp) { ed.notify('Crie uma composição primeiro (＋ Composição).', 'error'); return; }
    run(`adicionar ${m.title}`, { op: 'module.add', module: m.id }, (p) => { const s = compositionStore(p).compositions.find((c) => c.id === comp.id); setInstSel(s?.modules.at(-1)?.id ?? null); });
  };
  const applyRecipe = (id: string) => {
    const dim = comp?.dimension ?? prompt('Dimensão alvo (novo ID cria a dimensão pelo preset da receita)', 'realm');
    if (!dim) return;
    const cid = comp?.id ?? dim.split(':').pop()!.replace(/[^a-z0-9_]/g, '_');
    if (comp && !confirm(`Usar ${id} como base de ${comp.id}? As instâncias atuais são mantidas.`)) return;
    run(`receita ${id}`, { op: 'composition.set', value: { ...(comp ? compositionDoc(comp) : { format: 'worldforge-composition', version: 1, id: cid, dimension: dim }), recipe: id } }, () => setCompId(cid));
  };
  const setParam = (k: string, v: unknown) => instSel && run(`${instSel}.${k}`, { op: 'module.set', id: instSel, params: { [k]: v } });
  const importFile = async (f: File) => {
    try {
      const json = JSON.parse(await f.text());
      if (json.format === 'worldforge-composition') { run(`importar composição ${f.name}`, { op: 'composition.set', value: json }, () => setCompId(json.id ?? null)); return; }
      const r = importLibrary(ed.project, json);
      ed.apply(`Módulos: importar ${f.name}`, () => r.project);
      ed.notify(`Importado: ${[...r.modules, ...r.recipes].join(', ')}${r.remapped ? ` (namespace ${r.remapped} → ${ed.project.meta.namespace})` : ''}`);
    } catch (e) { ed.notify(String((e as Error).message), 'error'); }
  };

  return (
    <div className="module-panel composition">
      <h2>Modules <small>biblioteca modular · composição semântica · compilação determinística para worldgen nativo</small></h2>
      <div className="row">
        <select value={comp?.id ?? ''} onChange={(e) => { setCompId(e.target.value); setInstSel(null); }} title="Composição (uma por dimensão)">
          {!store.compositions.length && <option value="">— sem composição —</option>}
          {store.compositions.map((c) => <option key={c.id} value={c.id}>{c.id} → {c.dimension}</option>)}
        </select>
        <button onClick={newComposition}>＋ Composição</button>
        {comp && <>
          <button onClick={() => { const id = prompt('ID da receita (namespace:nome)', `${ed.project.meta.namespace}:${comp.id}_recipe`); if (!id) return; try { const r = recipeFromComposition(ed.project, comp.id, { id, title: id }); run(`salvar receita ${id}`, { op: 'library.save', recipes: [r] }); } catch (e) { ed.notify(String((e as Error).message), 'error'); } }} title="Salva as instâncias e parâmetros como receita reutilizável (sem JSON gerado)">Salvar como receita</button>
          <button onClick={() => download(`${comp.id}.composition.json`, compositionDoc(comp))} title="Documento portátil (offline/IA)">Exportar composição</button>
          <button onClick={() => setRaw(raw === null ? JSON.stringify(compositionDoc(comp), null, 1) : null)} title="Edição especialista do documento">{raw === null ? 'JSON…' : 'Fechar JSON'}</button>
          <button className="danger" onClick={() => confirm(`Remover a composição ${comp.id} e tudo o que ela gerou?`) && run(`remover ${comp.id}`, { op: 'composition.remove' }, () => setCompId(null))}>Remover</button>
        </>}
        <button onClick={() => fileRef.current?.click()} title="worldforge-composition, worldforge-module, worldforge-recipe ou worldforge-library (namespace remapeado)">Importar…</button>
        <input ref={fileRef} type="file" accept=".json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
      </div>
      {raw !== null && comp && (
        <fieldset><legend>Documento worldforge-composition (especialista)</legend>
          <textarea rows={10} value={raw} onChange={(e) => setRaw(e.target.value)} spellCheck={false} />
          <div className="row"><button className="primary" onClick={() => { try { run('editar JSON da composição', { op: 'composition.set', value: JSON.parse(raw) }); } catch (e) { ed.notify(String((e as Error).message), 'error'); } }}>Aplicar JSON</button>
            <span className="hint">Density functions/surface rules nativas: aba Worldgen (o resultado da composição aparece lá).</span></div>
        </fieldset>
      )}
      <div className="comp-grid">
        {/* Biblioteca */}
        <section className="comp-lib">
          <input placeholder="🔎 buscar módulo (ilhas, caverna, cristal…)" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="chips">
            <button className={!cat ? 'on' : ''} onClick={() => setCat('')}>Todos</button>
            {MODULE_CATEGORIES.map((c) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{CAT_LABEL[c]}</button>)}
          </div>
          <div className="lib-list">
            {recipes.map((r) => <div key={r.id} className={`node ${libSel === r.id ? 'sel' : ''}`} onClick={() => setLibSel(r.id)}><span className="chip">receita</span> {r.title} <button className="mini" onClick={(e) => { e.stopPropagation(); applyRecipe(r.id); }}>usar</button></div>)}
            {mods.map((m) => (
              <div key={m.id} className={`node ${libSel === m.id ? 'sel' : ''}`} onClick={() => setLibSel(m.id)} title={m.description}>
                <span className="swatch" style={{ background: m.visual?.color ?? '#888' }} />{m.title}
                {m.origin !== 'builtin' && <span className="chip">{m.origin}</span>}
                <button className="mini" onClick={(e) => { e.stopPropagation(); addModule(m); }} title="Adicionar à composição">＋</button>
              </div>
            ))}
          </div>
          {libModule && (
            <div className="lib-info">
              <b>{libModule.title}</b> <code>{libModule.id}</code> <small>v{libModule.moduleVersion}</small>
              <p className="hint">{libModule.description}</p>
              <p className="hint">Parâmetros: {Object.entries(libModule.params).map(([k, s]) => `${k}${s.advanced ? '*' : ''}`).join(', ')}</p>
              <Caps m={libModule} provided={new Set(compiled?.instances.filter((i) => i.enabled).flatMap((i) => reg.module(i.module).provides ?? []))} />
            </div>
          )}
        </section>

        {/* Composição */}
        <section className="comp-list">
          {!comp ? <p className="hint">Crie uma composição para uma dimensão (gerada ou importada) e adicione módulos da biblioteca, ou use uma receita.</p> : <>
            <p className="hint">Alvo <code>{comp.dimension}</code>{comp.recipe && <> · receita <code>{comp.recipe}</code></>}</p>
            {compiled?.instances.map((i, n) => {
              const top = comp.modules.some((m) => m.id === i.id);
              const m = reg.module(i.module);
              return (
                <div key={i.id} className={`node ${instSel === i.id ? 'sel' : ''} ${i.enabled ? '' : 'off'}`} onClick={() => setInstSel(i.id)}>
                  <input type="checkbox" checked={i.enabled} onClick={(e) => e.stopPropagation()} onChange={(e) => run(`${i.id}: ${e.target.checked ? 'ativar' : 'desativar'}`, { op: 'module.enable', id: i.id, enabled: e.target.checked })} />
                  <span className="swatch" style={{ background: m.visual?.color ?? '#888' }} />
                  <span>{i.id}</span> <small>{m.title} · {CAT_LABEL[m.category]}{!top && ' · receita'} · ×{i.emitted}</small>
                  {top && <span className="node-actions">
                    <button className="mini" disabled={n === 0} onClick={(e) => { e.stopPropagation(); run(`mover ${i.id}`, { op: 'module.move', id: i.id, to: comp.modules.findIndex((x) => x.id === i.id) - 1 }); }}>↑</button>
                    <button className="mini" onClick={(e) => { e.stopPropagation(); run(`mover ${i.id}`, { op: 'module.move', id: i.id, to: comp.modules.findIndex((x) => x.id === i.id) + 1 }); }}>↓</button>
                    <button className="mini" title="Duplicar" onClick={(e) => { e.stopPropagation(); run(`duplicar ${i.id}`, { op: 'module.add', module: i.module, params: structuredClone(comp.modules.find((x) => x.id === i.id)?.params) }); }}>⧉</button>
                  </span>}
                  <button className="mini danger" title="Remover" onClick={(e) => { e.stopPropagation(); run(`remover ${i.id}`, { op: 'module.remove', id: i.id }); setInstSel(null); }}>✕</button>
                </div>
              );
            })}
            {compiled && !compiled.ok && <ul className="diag">{compiled.diagnostics.filter((d) => d.level === 'error').slice(0, 8).map((d, k) => <li key={k} className="error">✕ {d.path}: {d.message}</li>)}</ul>}
            {compiled?.ok && <ul className="diag">{compiled.diagnostics.slice(0, 8).map((d, k) => <li key={k} className={d.level === 'warning' ? 'warn' : 'hint'}>{d.level === 'warning' ? '⚠' : 'ℹ'} {d.path}: {d.message}</li>)}</ul>}
          </>}
        </section>

        {/* Parâmetros */}
        <section className="comp-params">
          {inst && instModule ? <>
            <h3>{inst.id} <small>{instModule.title}</small></h3>
            <p className="hint">{instModule.description}</p>
            <label className="inline"><input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} /> parâmetros avançados</label>
            {Object.entries(instModule.params).filter(([, s]) => advanced || !s.advanced).map(([k, s]) => (
              <ParamControl key={`${inst.id}.${k}`} name={k} spec={s} value={k in ownParams ? ownParams[k] : (comp?.shared?.[k] ?? s.default)} changed={k in ownParams} biomes={projectBiomes}
                onChange={(v) => setParam(k, v)} onReset={() => instSel && run(`${instSel}.${k} padrão`, { op: 'module.set', id: instSel, params: { [k]: null } })} />
            ))}
            <div className="row">
              <select value="" onChange={(e) => e.target.value && run(`substituir ${inst.id}`, { op: 'module.replace', id: inst.id, module: e.target.value, keepParams: true })} title="Trocar o módulo mantendo parâmetros compatíveis">
                <option value="">Substituir por…</option>
                {reg.modules().filter((m) => m.category === instModule.category && m.id !== instModule.id).map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
              <button onClick={() => { const id = prompt('ID do módulo configurado (namespace:nome)', `${ed.project.meta.namespace}:${inst.id}`); if (!id) return; try { run(`salvar módulo ${id}`, { op: 'library.save', modules: [configuredModule(reg, instModule.id, id, ownParams)] }); } catch (e) { ed.notify(String((e as Error).message), 'error'); } }} title="Salva estes parâmetros como novo módulo reutilizável">Salvar como módulo</button>
              {instModule.origin === 'project' && <button onClick={() => download(`${instModule.id.replace(/[:/]/g, '_')}.module.json`, reg.rawModule(instModule.id))}>Exportar módulo</button>}
            </div>
            <Caps m={instModule} provided={new Set(compiled?.instances.filter((i) => i.enabled).flatMap((i) => reg.module(i.module).provides ?? []))} />
          </> : libSel && reg.hasRecipe(libSel) ? <RecipeInfo id={libSel} onExport={() => { try { download(`${libSel.replace(/[:/]/g, '_')}.library.json`, exportRecipe(reg, libSel, ed.project.meta.namespace)); } catch (e) { ed.notify(String((e as Error).message), 'error'); } }} />
            : <p className="hint">Selecione uma instância para editar seus parâmetros. Valores alterados aparecem em destaque; ↺ volta ao padrão.</p>}
        </section>
      </div>
      {preview && <CompositionPreviewView p={preview} />}
    </div>
  );

  function RecipeInfo({ id, onExport }: { id: string; onExport(): void }) {
    const r = reg.recipe(id);
    return <div><h3>{r.title} <small>{r.id}</small></h3><p className="hint">{r.description}</p>
      <p className="hint">Parâmetros: {Object.keys(r.params ?? {}).join(', ') || '—'}</p>
      <ul className="hint">{r.modules.map((m) => <li key={m.id}>{m.id}: {m.module ?? `receita ${m.recipe}`}</li>)}</ul>
      <div className="row"><button className="primary" onClick={() => applyRecipe(id)}>Usar receita</button>{r.origin !== 'builtin' && <button onClick={onExport}>Exportar (com dependências)</button>}</div></div>;
  }
}

function Caps({ m, provided }: { m: ModuleDef; provided: Set<string> }) {
  const has = (c: string) => [...provided].some((x) => x === c || x.startsWith(c + '.'));
  if (!m.provides?.length && !m.requires?.length && !m.recommends?.length && !m.conflicts?.length && !m.exclusive) return null;
  return <div className="caps">
    {m.provides?.map((c) => <span key={c} className="chip">oferece {c}</span>)}
    {m.requires?.map((c) => <span key={c} className={`chip ${has(c) ? '' : 'bad'}`}>exige {c}{has(c) ? ' ✓' : ' ✕'}</span>)}
    {m.recommends?.map((c) => <span key={c} className={`chip ${has(c) ? '' : 'warn'}`}>recomenda {c}{has(c) ? ' ✓' : ''}</span>)}
    {m.conflicts?.map((c) => <span key={c} className="chip">incompatível {c}</span>)}
    {m.exclusive && <span className="chip">slot {m.exclusive}</span>}
  </div>;
}

function ParamControl({ name, spec: s, value, changed, biomes, onChange, onReset }: { name: string; spec: ParamSpec; value: unknown; changed: boolean; biomes: string[]; onChange(v: unknown): void; onReset(): void }) {
  const [draft, setDraft] = useState<unknown>(value);
  const commit = (v: unknown) => { if (JSON.stringify(v) !== JSON.stringify(value)) onChange(v); };
  const label = <span className={changed ? 'changed' : ''} title={s.ai ?? ''}>{s.label ?? name}{s.unit ? ` (${s.unit})` : ''}{changed && <button className="mini" onClick={onReset} title="Voltar ao padrão">↺</button>}</span>;
  const num = (v: unknown) => (s.type === 'integer' ? Math.round(Number(v)) : Number(v));
  switch (s.type) {
    case 'number': case 'integer': {
      const step = s.step ?? (s.type === 'integer' ? 1 : (s.max ?? 1) - (s.min ?? 0) > 10 ? 1 : 0.01);
      return <label className="slider">{label}
        {s.min !== undefined && s.max !== undefined && <input type="range" min={s.min} max={s.max} step={step} value={Number(draft)} onChange={(e) => setDraft(num(e.target.value))} onPointerUp={() => commit(draft)} onKeyUp={() => commit(draft)} />}
        <input type="number" min={s.min} max={s.max} step={step} value={Number(draft)} onChange={(e) => setDraft(num(e.target.value))} onBlur={() => commit(draft)} onKeyDown={(e) => e.key === 'Enter' && commit(draft)} /></label>;
    }
    case 'range': case 'pair': {
      const v = (draft as number[]) ?? [0, 0];
      return <label>{label}<span className="pair">
        <input type="number" min={s.min} max={s.max} value={v[0]} onChange={(e) => setDraft([Number(e.target.value), v[1]])} onBlur={() => commit(draft)} />
        <span>{s.type === 'range' ? '→' : ','}</span>
        <input type="number" min={s.min} max={s.max} value={v[1]} onChange={(e) => setDraft([v[0], Number(e.target.value)])} onBlur={() => commit(draft)} /></span></label>;
    }
    case 'boolean': return <label className="inline"><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> {label}</label>;
    case 'enum': return <label>{label}<select value={String(value)} onChange={(e) => onChange(e.target.value)}>{s.options?.map((o) => <option key={o}>{o}</option>)}</select></label>;
    case 'color': return <label>{label}<input type="color" value={`#${Number(value).toString(16).padStart(6, '0')}`} onChange={(e) => setDraft(parseInt(e.target.value.slice(1), 16))} onBlur={() => commit(draft)} /></label>;
    case 'list': return <label>{label}<input list={s.items === 'biome' ? 'wf-biomes' : undefined} value={(draft as string[]).join(', ')} placeholder={s.items === 'biome' ? 'vazio = biomas da composição; @instância' : ''}
      onChange={(e) => setDraft(e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} onBlur={() => commit(draft)} />
      <datalist id="wf-biomes">{biomes.map((b) => <option key={b} value={b} />)}</datalist></label>;
    default: return <label>{label}<input value={String(draft)} onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(draft)} onKeyDown={(e) => e.key === 'Enter' && commit(draft)} /></label>;
  }
}

/** Visualização APROXIMADA: faixas de altitude + perfil de altura, biomas, materiais, estruturas e população. */
function CompositionPreviewView({ p }: { p: CompositionPreview }) {
  const [lo, hi] = p.bounds, H = 220, W = 520, y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const lanes = p.bands.length || 1, lw = Math.max(10, Math.min(46, (W - 140) / lanes));
  return (
    <fieldset className="comp-preview"><legend>Preview da composição <small>APROXIMADO · o Preview in Minecraft é a referência</small></legend>
      <div className="comp-preview-grid">
        <svg width={W} height={H + 20} className="altitude">
          {[lo, p.seaLevel, hi].map((v) => <g key={v}><line x1={34} x2={W} y1={y(v)} y2={y(v)} stroke={v === p.seaLevel ? '#3b8fd1' : '#333'} strokeDasharray="3 3" /><text x={0} y={y(v) + 4} fontSize={10} fill="#aaa">Y{v}</text></g>)}
          {p.height && <polyline fill="none" stroke="#8bc34a" strokeWidth={1.5} points={p.height.profile.map((h, i) => `${40 + (i / Math.max(1, p.height!.profile.length - 1)) * 90},${y(h)}`).join(' ')} />}
          {p.height && <text x={40} y={H + 14} fontSize={10} fill="#8bc34a">relevo (corte)</text>}
          {p.bands.map((b, i) => <g key={b.id}><rect x={140 + i * lw} y={y(b.yMax)} width={lw - 4} height={Math.max(2, y(b.yMin) - y(b.yMax))} fill={b.color} opacity={b.kind.startsWith('cave') ? 0.55 : b.kind.startsWith('veg') ? 0.35 : 0.85}><title>{`${b.id} (${b.kind}) Y${b.yMin}–${b.yMax}`}</title></rect>
            <text x={140 + i * lw + 2} y={H + 14} fontSize={9} fill="#ccc">{b.kind.replace(/^(cave|veg):/, '').slice(0, 6)}</text></g>)}
        </svg>
        <div className="comp-facts">
          {!!p.biomes.length && <><b>Biomas</b><ul>{p.biomes.map((b) => <li key={b.id}><code>{b.id}</code> <small>{b.place}</small></li>)}</ul></>}
          {!!p.layers.length && <><b>Materiais</b><ul>{p.layers.map((l) => <li key={l.id}><code>{l.block}</code> <small>{l.where}</small></li>)}</ul></>}
          {!!p.structures.length && <><b>Estruturas</b><ul>{p.structures.map((s) => <li key={s.id}>{s.id} <small>1 tentativa / {s.spacing}×{s.spacing} chunks (sep. {s.separation})</small></li>)}</ul></>}
          {!!p.vegetation.length && <><b>Vegetação</b><ul>{p.vegetation.map((v) => <li key={v.id}>{v.id} <small>{v.kind} ×{v.count}{v.rarity > 1 ? ` · 1/${v.rarity} chunks` : ''}</small></li>)}</ul></>}
          {!!p.population.length && <><b>População</b><ul>{p.population.map((s) => <li key={s.id}><code>{s.entity}</code> <small>{s.category} · peso {s.weight} · {s.biomes} bioma(s)</small><span className="bar" style={{ width: Math.min(120, s.weight) }} /></li>)}</ul></>}
        </div>
      </div>
    </fieldset>
  );
}

