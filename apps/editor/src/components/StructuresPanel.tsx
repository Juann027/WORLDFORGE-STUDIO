import { useState } from 'react';
import { biomeIdOfPath, dimensionReferencedIds, dimensionSeed, isTerrainDimension, projectTemplateAsset, structureSetPlans, structureSetsOf, structureTemplateOptions, structuresOf, validateStructures, withStructures } from '@worldforge/project-core';
import { STRUCTURE_DEFAULTS, STRUCTURE_SET_DEFAULTS, STRUCTURE_STEPS, TERRAIN_ADAPTATIONS, defaultSalt, newStructureId, spreadCandidate, spreadDensity, type StructureDef, type StructureNbtSummary, type StructureSetDef } from '@worldforge/worldgen';
import { useEditor } from '../state/context';
import { BiomeStatus, biomeOptions } from './Inspector';
import { AssemblyPanel } from './AssemblyPanel';

type Sel = { kind: 'structure' | 'set'; id: string } | null;

/** Aba Structures: templates NBT → template_pool de peça única → structure jigsaw → structure_set random_spread (nativos 1.21.1). */
export function StructuresPanel() {
  const ed = useEditor();
  const p = ed.project, ns = p.meta.namespace;
  const defs = structuresOf(p), sets = structureSetsOf(p);
  const [sel, setSel] = useState<Sel>(null);
  const [mode, setMode] = useState<'single' | 'assembly'>('single');
  const cur: Sel = sel && (sel.kind === 'structure' ? defs.some((s) => s.id === sel.id) : sets.some((t) => t.id === sel.id)) ? sel : defs[0] ? { kind: 'structure', id: defs[0].id } : sets[0] ? { kind: 'set', id: sets[0].id } : null;
  const save = (label: string, m: { structures?: StructureDef[]; sets?: StructureSetDef[] }) => ed.apply(`Structures: ${label}`, (q) => withStructures(q, m));
  const own = Object.keys(p.resources).map(biomeIdOfPath).filter(Boolean) as string[];
  const dimBiomes = [...new Set(p.dimensions.filter(isTerrainDimension).flatMap((d) => dimensionReferencedIds(d).biomes))].filter((b) => own.includes(b));
  const newSetFor = (id: string, name: string): StructureSetDef => ({ id: newStructureId(sets, id), name, structures: [{ structure: id, weight: 1 }], ...STRUCTURE_SET_DEFAULTS, salt: defaultSalt(ns, id) });
  const addStructure = (def: StructureDef) => { save(`adicionar ${def.name}`, { structures: [...defs, def], sets: [...sets, newSetFor(def.id, def.name)] }); setSel({ kind: 'structure', id: def.id }); };
  const templates = structureTemplateOptions(p);
  const fromTemplate = () => {
    const t = prompt(`Template (ResourceLocation de data/<ns>/structure/*.nbt)${templates.length ? `\nImportados: ${templates.map((x) => x.id).join(', ')}` : '\nImporte um .nbt pela paleta (Importar) ou use um template de mod/vanilla.'}`, templates[0]?.id ?? 'minecraft:igloo/top');
    if (!t) return;
    const id = newStructureId(defs, t.split(':')[1]?.split('/').pop() ?? 'structure');
    addStructure({ id, name: id, template: t, ...structuredClone(STRUCTURE_DEFAULTS), biomes: dimBiomes });
  };
  const reuse = () => {
    const r = prompt('structure registrada a reutilizar (vanilla/mod; ver paleta › Conteúdo › structure)', 'minecraft:igloo');
    if (!r) return;
    const id = newStructureId(defs, `${r.split(':')[1] ?? 'reuso'}_reuse`);
    addStructure({ id, name: r, template: '', reuse: r, ...structuredClone(STRUCTURE_DEFAULTS) });
  };
  const plans = structureSetPlans(p);
  const s = cur?.kind === 'structure' ? defs.find((x) => x.id === cur.id) : undefined;
  const t = cur?.kind === 'set' ? sets.find((x) => x.id === cur.id) : undefined;
  return (
    <div className="module-panel">
      <h2>Structures <small>template NBT · template_pool · jigsaw · structure_set</small></h2>
      <div className="row">
        <button className={mode === 'single' ? 'active' : ''} onClick={() => setMode('single')}>Estruturas</button>
        <button className={mode === 'assembly' ? 'active' : ''} onClick={() => setMode('assembly')} title="Composição modular: peças, conectores jigsaw, pools, preview">Assembly</button>
      </div>
      {mode === 'assembly' ? <AssemblyPanel /> : <>
      <div className="row">
        <button onClick={fromTemplate}>＋ Estrutura (NBT)</button>
        <button onClick={reuse}>Reutilizar structure…</button>
        <button onClick={() => { const id = newStructureId(sets, 'set'); save('novo conjunto', { sets: [...sets, { id, name: id, structures: [], ...STRUCTURE_SET_DEFAULTS, salt: defaultSalt(ns, id) }] }); setSel({ kind: 'set', id }); }}>＋ Conjunto</button>
        <button disabled={!cur} onClick={() => {
          if (s) { const id = newStructureId(defs, s.id); addStructure({ ...structuredClone(s), id, name: `${s.name} (cópia)` }); }
          else if (t) { const id = newStructureId(sets, t.id); save(`duplicar ${t.name}`, { sets: [...sets, { ...structuredClone(t), id, name: `${t.name} (cópia)`, salt: defaultSalt(ns, id) }] }); setSel({ kind: 'set', id }); }
        }}>Duplicar</button>
        {cur && <button className="danger" onClick={() => {
          if (s) save(`remover ${s.name}`, { structures: defs.filter((x) => x.id !== s.id), sets: sets.map((x) => ({ ...x, structures: x.structures.filter((e) => e.structure !== s.id) })) });
          else if (t) save(`remover ${t.name}`, { sets: sets.filter((x) => x.id !== t.id) });
          setSel(null);
        }}>Remover</button>}
      </div>
      <div className="biome-layout">
        <div className="biome-list">
          <small className="hint">Biblioteca</small>
          {!defs.length && <p className="hint">Nenhuma estrutura. Importe um Structure NBT (.nbt) pela paleta ou reutilize uma structure de mod.</p>}
          {defs.map((d) => {
            const sum = d.reuse ? undefined : projectTemplateAsset(p, d.template)?.structure;
            return (
              <div key={d.id} className={`node ${cur?.kind === 'structure' && cur.id === d.id ? 'sel' : ''} ${d.enabled ? '' : 'off'}`} onClick={() => setSel({ kind: 'structure', id: d.id })}>
                <input type="checkbox" checked={d.enabled} onClick={(e) => e.stopPropagation()} onChange={(e) => save(`${d.name}: ativo`, { structures: defs.map((x) => (x.id === d.id ? { ...x, enabled: e.target.checked } : x)) })} />
                {d.name}{d.assembly ? <small> · composição</small> : d.reuse ? <small> · reuso</small> : sum ? <small> · {sum.size.join('×')}</small> : null}
              </div>
            );
          })}
          <small className="hint">Conjuntos (structure_set)</small>
          {sets.map((x) => {
            const pl = plans.find((y) => y.set.id === x.id);
            return (
              <div key={x.id} className={`node ${cur?.kind === 'set' && cur.id === x.id ? 'sel' : ''} ${x.enabled ? '' : 'off'}`} onClick={() => setSel({ kind: 'set', id: x.id })}>
                <input type="checkbox" checked={x.enabled} onClick={(e) => e.stopPropagation()} onChange={(e) => save(`${x.name}: ativo`, { sets: sets.map((y) => (y.id === x.id ? { ...y, enabled: e.target.checked } : y)) })} />
                {x.name} <small>· {x.structures.length} · {x.spacing}/{x.separation}</small>
                {pl?.global && <span className="badge warn" title={`Alcance global: ${pl.globalReasons.join('; ')}`}>global</span>}
              </div>
            );
          })}
        </div>
        {s && <StructureEditor key={s.id} s={s} onChange={(patch, label) => save(`${s.name}: ${label}`, { structures: defs.map((x) => (x.id === s.id ? { ...x, ...patch } : x)) })} />}
        {t && <SetEditor key={t.id} t={t} onChange={(patch, label) => save(`${t.name}: ${label}`, { sets: sets.map((x) => (x.id === t.id ? { ...x, ...patch } : x)) })} />}
      </div>
      </>}
    </div>
  );
}

function Issues({ match }: { match: string }) {
  const ed = useEditor();
  return <>{validateStructures(ed.project).filter((i) => i.path.startsWith(match)).map((i) => <p key={i.path + i.message} className={i.level === 'error' ? 'err small' : 'warn small'}>{i.message}</p>)}</>;
}

function StructureEditor({ s, onChange }: { s: StructureDef; onChange(patch: Partial<StructureDef>, label: string): void }) {
  const ed = useEditor();
  const p = ed.project;
  const idx = structuresOf(p).indexOf(s);
  const own = new Set(Object.keys(p.resources).map(biomeIdOfPath).filter(Boolean));
  const field = (k: string) => `structure:${s.id}:${k}`;
  const focus = (k: string) => ({ onFocus: () => ed.setActiveBlockField(field(k)), className: ed.activeBlockField === field(k) ? 'active' : '' });
  const asset = s.reuse ? undefined : p.assets.find((a) => a.kind === 'nbt' && a.path === `data/${s.template.split(':')[0]}/structure/${s.template.split(':')[1]}.nbt`);
  const inSets = structureSetsOf(p).filter((t) => t.structures.some((e) => e.structure === s.id));
  const sel = <T extends string>(k: keyof StructureDef, label: string, opts: readonly T[], tip: string) => (
    <label className="inline small" title={tip}><span className="lbl">{label}</span><select value={s[k] as string} onChange={(e) => onChange({ [k]: e.target.value } as Partial<StructureDef>, label)}>{opts.map((o) => <option key={o}>{o}</option>)}</select></label>
  );
  return (
    <div className="biome-editor">
      <h3>{s.name} <small><code>{s.reuse || `${p.meta.namespace}:${s.id}`}</code></small></h3>
      <Issues match={`modules.structures.structures[${idx}]`} />
      <label className="inline small"><span className="lbl">Nome</span><input value={s.name} onChange={(e) => onChange({ name: e.target.value }, 'nome')} /></label>
      <datalist id="dl-biomes-st">{biomeOptions(ed).map((b) => <option key={b} value={b} />)}</datalist>
      <datalist id="dl-templates">{structureTemplateOptions(p).map((x) => <option key={x.id} value={x.id} />)}</datalist>
      {s.reuse !== undefined ? (
        <label className="inline small" title="structure existente (vanilla/mod): nada é gerado; biomas e forma são os dela. Só entra nos conjuntos."><span className="lbl">Structure reutilizada</span>
          <input {...focus('reuse')} value={s.reuse} onChange={(e) => onChange({ reuse: e.target.value }, 'reuso')} /></label>
      ) : (<>
        {s.assembly ? <p className="hint">Composição Assembly: start pool <code>{s.assembly.startPool}</code>, profundidade {s.assembly.size}, raio {s.assembly.maxDistance} — peças/pools/preview no modo Assembly.</p> : <>
        <label className="inline small" title="data/<ns>/structure/<path>.nbt — importado (exportado byte a byte) ou existente em vanilla/mod (só referência)."><span className="lbl">Template</span>
          <input {...focus('template')} list="dl-templates" value={s.template} onChange={(e) => onChange({ template: e.target.value }, 'template')} /></label>
        <p className="hint">{asset ? `${asset.origin === 'mod-jar' || asset.origin === 'vanilla-installation' ? 'Terceiros — só referenciado' : 'Importado — exportado intacto'} · ${(asset.size / 1024).toFixed(1)} KiB · sha256 ${asset.sha256.slice(0, 12)}…` : 'Template externo: exige o mod/vanilla que o fornece.'}</p>
        {asset?.stored && !ed.binaries.has(asset.path) && <p className="warn small">Bytes do NBT não carregados nesta sessão (reimporte ou abra pelo workspace): ficará fora dos exports e do Preview.</p>}
        {asset?.structure && <NbtView sum={asset.structure} />}
        </>}
        <fieldset><legend>Posicionamento</legend>
          {sel('step', 'Etapa', STRUCTURE_STEPS, 'GenerationStep.Decoration')}
          {sel('terrainAdaptation', 'Adaptação ao terreno', TERRAIN_ADAPTATIONS, 'beard_thin/beard_box: preenche/aterra embaixo; bury: enterra; encapsulate: envolve; none: nada')}
          <label className="inline small" title="surface/ocean_floor: projeta na heightmap (WORLD_SURFACE_WG/OCEAN_FLOOR_WG) + deslocamento; absolute: Y fixo"><span className="lbl">Vertical</span>
            <select value={s.vertical} onChange={(e) => onChange({ vertical: e.target.value as StructureDef['vertical'] }, 'vertical')}><option value="surface">superfície</option><option value="ocean_floor">fundo do oceano</option><option value="absolute">Y absoluto</option></select></label>
          <label className="inline small"><span className="lbl">{s.vertical === 'absolute' ? 'Y' : 'Deslocamento Y'}</span><input type="number" value={s.y} onChange={(e) => onChange({ y: Math.round(Number(e.target.value)) }, 'Y')} /></label>
          {!s.assembly && sel('projection', 'Projeção', ['rigid', 'terrain_matching'] as const, 'rigid: bloco a bloco como no NBT; terrain_matching: acompanha o relevo (caminhos)')}
        </fieldset>
        <fieldset><legend>Biomas</legend>
          {s.biomes.map((b) => <div key={b} className="inline small"><code>{b}</code><BiomeStatus id={b} />{!own.has(b) && <span className="badge warn" title="Bioma externo: a estrutura aparece em QUALQUER dimensão que use este bioma (ex.: Overworld).">global</span>}
            <button className="icon tiny" onClick={() => onChange({ biomes: s.biomes.filter((x) => x !== b) }, 'remover bioma')}>✕</button></div>)}
          <input {...focus('biome')} list="dl-biomes-st" placeholder="+ bioma (Enter ou paleta)" onKeyDown={(e) => { const v = (e.target as HTMLInputElement).value.trim(); if (e.key === 'Enter' && v && !s.biomes.includes(v)) { onChange({ biomes: [...s.biomes, v] }, 'bioma'); (e.target as HTMLInputElement).value = ''; } }} />
        </fieldset>
      </>)}
      <p className="hint">Conjuntos: {inSets.length ? inSets.map((t) => `${t.name} (peso ${t.structures.find((e) => e.structure === s.id)!.weight})`).join(', ') : 'nenhum — não será posicionada'}.</p>
    </div>
  );
}

/** Caixa delimitadora isométrica + materiais por contagem (Lightweight Rendering: sem modelo). */
function NbtView({ sum }: { sum: StructureNbtSummary }) {
  const ed = useEditor();
  const [x, y, z] = sum.size, k = 90 / Math.max(1, x, y, z), c = 0.866;
  const X = x * k, Y = y * k, Z = z * k, ox = 10 + Z * c, oy = 10 + Y;
  const pt = (a: number, b: number, h: number) => `${ox + (a - b) * c},${oy + (a + b) * 0.5 - h}`;
  const total = Object.values(sum.blocks).reduce((n, v) => n + v, 0);
  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
      <svg width={20 + (X + Z) * c} height={20 + Y + (X + Z) * 0.5} aria-label="caixa delimitadora">
        <polygon points={[pt(0, 0, 0), pt(X, 0, 0), pt(X, Z, 0), pt(0, Z, 0)].join(' ')} fill="none" stroke="currentColor" strokeOpacity={0.3} />
        <polygon points={[pt(0, 0, Y), pt(X, 0, Y), pt(X, Z, Y), pt(0, Z, Y)].join(' ')} fill="#c8a05033" stroke="#c8a050" />
        <polygon points={[pt(0, Z, 0), pt(X, Z, 0), pt(X, Z, Y), pt(0, Z, Y)].join(' ')} fill="#c8a05022" stroke="#c8a050" />
        <polygon points={[pt(X, 0, 0), pt(X, Z, 0), pt(X, Z, Y), pt(X, 0, Y)].join(' ')} fill="#c8a05044" stroke="#c8a050" />
      </svg>
      <div className="small">
        <div><b>{x}×{y}×{z}</b> (X×Y×Z) · {total} blocos · {sum.palette} estados · {sum.entities} entidades{sum.dataVersion ? ` · DataVersion ${sum.dataVersion}` : ''}</div>
        {Object.entries(sum.blocks).slice(0, 10).map(([b, n]) => <div key={b}><span className="swatch" style={{ background: ed.blockColors[b] ?? '#888' }} /><code>{b}</code> {n}</div>)}
        {Object.keys(sum.blocks).length > 10 && <div className="hint">+{Object.keys(sum.blocks).length - 10} materiais</div>}
      </div>
    </div>
  );
}

function SetEditor({ t, onChange }: { t: StructureSetDef; onChange(patch: Partial<StructureSetDef>, label: string): void }) {
  const ed = useEditor();
  const p = ed.project, defs = structuresOf(p);
  const idx = structureSetsOf(p).indexOf(t);
  const pl = structureSetPlans(p).find((x) => x.set.id === t.id);
  const field = `set:${t.id}:add`;
  const num = (k: 'spacing' | 'separation' | 'salt' | 'frequency', label: string, tip: string, step = 1) => (
    <label className="inline small" title={tip}><span className="lbl">{label}</span>
      <input type="number" step={step} value={t[k]} onChange={(e) => onChange({ [k]: step < 1 ? Number(e.target.value) : Math.round(Number(e.target.value)) }, label)} /></label>
  );
  return (
    <div className="biome-editor">
      <h3>{t.name} <small><code>{p.meta.namespace}:{t.id}</code> · minecraft:random_spread</small></h3>
      <Issues match={`modules.structures.sets[${idx}]`} />
      {pl?.global && <p className="warn small">Alcance GLOBAL: {pl.globalReasons.join('; ')}. structure_sets valem em todas as dimensões cujos biomas aceitem a estrutura.</p>}
      <label className="inline small"><span className="lbl">Nome</span><input value={t.name} onChange={(e) => onChange({ name: e.target.value }, 'nome')} /></label>
      <fieldset><legend>Estruturas (peso = chance relativa por tentativa)</legend>
        {t.structures.map((e, j) => (
          <div key={e.structure} className="inline small"><code>{defs.find((d) => d.id === e.structure)?.name ?? e.structure}</code>
            <input type="number" min={1} value={e.weight} onChange={(ev) => onChange({ structures: t.structures.map((x, k) => (k === j ? { ...x, weight: Math.max(1, Math.round(Number(ev.target.value))) } : x)) }, 'peso')} />
            <button className="icon tiny" onClick={() => onChange({ structures: t.structures.filter((_, k) => k !== j) }, 'remover estrutura')}>✕</button></div>
        ))}
        <select value="" onChange={(e) => e.target.value && onChange({ structures: [...t.structures, { structure: e.target.value, weight: 1 }] }, 'estrutura')}>
          <option value="">+ estrutura do projeto</option>{defs.filter((d) => !t.structures.some((x) => x.structure === d.id)).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <input onFocus={() => ed.setActiveBlockField(field)} className={ed.activeBlockField === field ? 'active' : ''} placeholder="+ structure existente (Enter ou paleta)" onKeyDown={(e) => { const v = (e.target as HTMLInputElement).value.trim(); if (e.key === 'Enter' && v.includes(':') && !t.structures.some((x) => x.structure === v)) { onChange({ structures: [...t.structures, { structure: v, weight: 1 }] }, 'estrutura'); (e.target as HTMLInputElement).value = ''; } }} />
      </fieldset>
      <fieldset><legend>Distribuição</legend>
        {num('spacing', 'Spacing (chunks)', 'Tamanho da região: uma tentativa por região')}
        {num('separation', 'Separation (chunks)', 'Distância mínima entre tentativas; < spacing')}
        {num('salt', 'Salt', 'Desloca o padrão aleatório; conjuntos diferentes devem ter salts diferentes')}
        {num('frequency', 'Frequência', 'Fração das tentativas mantida (0..1]', 0.05)}
        <label className="inline small"><span className="lbl">Espalhamento</span><select value={t.spreadType} onChange={(e) => onChange({ spreadType: e.target.value as StructureSetDef['spreadType'] }, 'espalhamento')}><option value="linear">linear</option><option value="triangular">triangular (centro da região)</option></select></label>
      </fieldset>
      <SpreadMap t={t} />
    </div>
  );
}

/** Tentativas reais de random_spread na seed da dimensão (filtro de bioma/terreno NÃO avaliado → aproximado). */
function SpreadMap({ t }: { t: StructureSetDef }) {
  const ed = useEditor();
  const d = ed.project.dimensions[0];
  if (!(t.spacing > t.separation && t.separation >= 0 && t.spacing > 0)) return null;
  let seed: bigint;
  try { seed = BigInt(d ? dimensionSeed(d) : '0'); } catch { seed = 0n; }
  const span = 128, W = 220, k = W / (span * 2); // ±128 chunks = ±2048 blocos
  const n = Math.ceil(span / t.spacing), pts: { x: number; z: number; kept: boolean }[] = [];
  if (n <= 64) for (let i = -n; i < n; i++) for (let j = -n; j < n; j++) { const c = spreadCandidate(seed, t, i, j); if (Math.abs(c.x) < span && Math.abs(c.z) < span) pts.push(c); }
  return (
    <div title="Tentativas por chunk (algoritmo random_spread do Minecraft, seed da dimensão). Biomas e terreno reduzem o resultado real.">
      <svg width={W} height={W} style={{ background: '#0002' }} aria-label="distribuição">
        <line x1={W / 2} y1={0} x2={W / 2} y2={W} stroke="#fff2" /><line x1={0} y1={W / 2} x2={W} y2={W / 2} stroke="#fff2" />
        {pts.map((c) => <circle key={`${c.x},${c.z}`} cx={(c.x + span) * k} cy={(c.z + span) * k} r={2} fill={c.kept ? '#c8a050' : 'none'} stroke="#c8a050" strokeOpacity={c.kept ? 1 : 0.4} />)}
      </svg>
      <p className="hint">±2048 blocos ao redor de 0,0 · ≈ {spreadDensity(t).toFixed(2)} tentativas / 1000×1000 blocos · distância típica ≈ {t.spacing * 16} blocos (APROXIMADO: sem filtro de bioma/terreno).</p>
    </div>
  );
}
