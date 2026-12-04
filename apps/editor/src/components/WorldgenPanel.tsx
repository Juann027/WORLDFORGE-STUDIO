// 1.3 Advanced Worldgen: composição de terreno, corte vertical aproximado, grafo de density functions, surface rules,
// carvers e recursos nativos (procedência, JSON avançado, original × atual). Toda edição passa por ed.apply (desfazível)
// e toca só o caminho editado do JSON nativo.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  COMBINE_OPS, COMPONENT_LABELS, DENSITY_NODE_SPECS, SURFACE_TEMPLATES, SURFACE_TEMPLATE_LABELS, TERRAIN_COMPONENT_KINDS, CARVER_DEFAULTS, CARVER_FIELDS, CARVER_TYPES,
  DensityEvaluator, SurfaceEvaluator, buildCarver, buildSurfaceRule, carverSummary, compileComponent, densityComponents, densitySection, densitySpec, generateTerrain, getAt,
  insertComponent, insertSurfaceRule, inspectDensity, inspectSurfaceRule, moveSurfaceRule, newComponent, newDensityNode, parseRL, removeComponent, removeSurfaceRule, setAt,
  setSurfaceBlock, wrapDensity, isObject,
  type CombineOp, type DensityEnv, type DensityNodeView, type JsonPath, type NoiseDef, type SurfaceRuleView, type SurfaceTemplate, type TerrainComponent, type TerrainComponentKind, type CarverType,
} from '@worldforge/worldgen';
import {
  STATUS_LABELS, applyWorldgenPatch, changeSet, getPath, importedDimensionResources, isImportedDimension, isTerrainDimension, projectBiomes, resourceDiff, revertResource, setPath, worldgenKindOf,
  type DimensionDef, type Project, type ResourceStatus,
} from '@worldforge/project-core';
import { useEditor } from '../state/context';
import { ProposalsTab } from './ProposalsTab';
import { blockColor } from '../lib/colors';

type Tab = 'terrain' | 'density' | 'surface' | 'carvers' | 'resources' | 'proposals';
const TABS: { id: Tab; label: string; tip: string }[] = [
  { id: 'terrain', label: 'Composição', tip: 'Componentes de terreno (solo, ilhas, faixas, cavernas…), corte vertical e distribuição por altitude.' },
  { id: 'density', label: 'Density functions', tip: 'Grafo do noise_router / density_function: nós nativos editáveis, desconhecidos preservados.' },
  { id: 'surface', label: 'Superfície', tip: 'surface_rule nativa: ordem, condições, blocos, tetos e faixas.' },
  { id: 'carvers', label: 'Carvers', tip: 'configured_carver (cave/canyon) e associação por bioma.' },
  { id: 'resources', label: 'Recursos nativos', tip: 'Procedência (nativo/modificado/gerado), JSON avançado e original × atual.' },
  { id: 'proposals', label: 'Propostas IA', tip: 'Patches propostos por IA (MCP/API ou colados): revisar, aprovar (desfazível) ou rejeitar.' },
];

/** noise_settings efetivo de uma dimensão: importada = recurso do projeto (editável); gerada = saída do preset (leitura). */
function terrainSource(p: Project, d: DimensionDef): { path: string | null; json: unknown; editable: boolean; generated: Record<string, unknown> } {
  if (isTerrainDimension(d)) {
    const out = generateTerrain(d.preset.type, d.id, d.preset.params);
    const { namespace, path } = parseRL(d.id);
    return { path: null, json: out[`data/${namespace}/worldgen/noise_settings/${path}.json`], editable: false, generated: out };
  }
  if (isImportedDimension(d)) { const ns = importedDimensionResources(p, d.preset.source).noiseSettings; return { path: ns ?? null, json: ns ? p.resources[ns] : undefined, editable: !!ns, generated: {} }; }
  return { path: null, json: undefined, editable: false, generated: {} };
}
const resPath = (id: string, folder: string) => { const [ns, path] = id.includes(':') ? id.split(':') : ['minecraft', id]; return `data/${ns}/${folder}/${path}.json`; };
function envFor(p: Project, d: DimensionDef, generated: Record<string, unknown>): DensityEnv {
  const look = (path: string) => generated[path] ?? p.resources[path];
  return {
    seed: isTerrainDimension(d) ? d.preset.params.seed : isImportedDimension(d) ? d.preset.seed : '0',
    functions: (id) => look(resPath(id, 'worldgen/density_function')),
    noises: (id) => { const n = look(resPath(id, 'worldgen/noise')); return isObject(n) && Array.isArray(n.amplitudes) ? (n as unknown as NoiseDef) : undefined; },
  };
}

export function WorldgenPanel() {
  const ed = useEditor();
  const [tab, setTab] = useState<Tab>('terrain');
  const [dimIdx, setDimIdx] = useState(0);
  const dims = ed.project.dimensions;
  const d = dims[Math.min(dimIdx, dims.length - 1)];
  return (
    <div className="module-panel worldgen">
      <h2>Worldgen <small>composição · density functions · superfície · carvers · recursos nativos</small></h2>
      <div className="row">
        <label className="inline small"><span className="lbl">Dimensão</span>
          <select value={dimIdx} onChange={(e) => setDimIdx(Number(e.target.value))}>{dims.map((x, i) => <option key={x.id} value={i}>{x.id} {isImportedDimension(x) ? '(importada)' : '(gerada)'}</option>)}</select>
        </label>
        <nav className="tabs sub">{TABS.map((t) => <button key={t.id} className={tab === t.id ? 'on' : ''} title={t.tip} onClick={() => setTab(t.id)}>{t.label}</button>)}</nav>
      </div>
      {tab === 'proposals' ? <ProposalsTab />
        : !d && tab !== 'resources' && tab !== 'carvers' ? <p className="hint">Nenhuma dimensão. Importe um datapack/mod (paleta › Importar) ou crie uma dimensão.</p>
        : tab === 'terrain' ? <TerrainComposition d={d} />
        : tab === 'density' ? <DensityTab d={d} />
        : tab === 'surface' ? <SurfaceTab d={d} />
        : tab === 'carvers' ? <CarversTab />
        : <ResourcesTab />}
    </div>
  );
}

// ---------------------------------------------------------------- composição + corte

function TerrainComposition({ d }: { d: DimensionDef }) {
  const ed = useEditor();
  const src = useMemo(() => terrainSource(ed.project, d), [ed.project, d]);
  const fdPath: JsonPath = ['noise_router', 'final_density'];
  const fd = getAt(src.json, fdPath);
  const native = useMemo(() => (fd === undefined ? null : densityComponents(fd)), [fd]);
  const generated = isTerrainDimension(d) ? d.preset.params.components ?? [] : [];
  const [kind, setKind] = useState<TerrainComponentKind>('floating');
  const putNs = (label: string, f: (json: unknown) => unknown) => src.path && ed.apply(`${d.id}: ${label}`, (q) => ({ ...q, resources: { ...q.resources, [src.path!]: f(q.resources[src.path!]) } }));
  const setGenerated = (label: string, list: TerrainComponent[]) => ed.apply(`${d.id}: ${label}`, (q) => ({ ...q, dimensions: q.dimensions.map((x) => (x.id === d.id && isTerrainDimension(x) ? { ...x, preset: { ...x.preset, params: { ...x.preset.params, components: list } } } : x)) }));
  const add = () => {
    if (isTerrainDimension(d)) return setGenerated(`+ componente ${kind}`, [...generated, newComponent(kind, generated)]);
    if (!src.path) return;
    const c = newComponent(kind, native?.components.map((x) => ({ id: `${x.kind}_${x.index + 1}` })) ?? []);
    const { namespace, path } = parseRL(d.id);
    const compiled = compileComponent(c, `${namespace}:${path}_c_${c.id}`);
    ed.apply(`${d.id}: + componente ${kind}`, (q) => {
      const resources = { ...q.resources, [src.path!]: setAt(q.resources[src.path!], fdPath, insertComponent(getAt(q.resources[src.path!], fdPath), compiled.density, c.combine, c.weight)) };
      for (const [id, json] of Object.entries(compiled.noises)) resources[resPath(id, 'worldgen/noise')] ??= json;
      return { ...q, resources };
    });
  };
  const height = isTerrainDimension(d) ? d.preset.params.height : Number(getPath(src.json, ['noise', 'height']) ?? 384);
  const minY = isTerrainDimension(d) ? d.preset.params.minY : Number(getPath(src.json, ['noise', 'min_y']) ?? -64);
  return (
    <div className="wg-grid">
      <div>
        <h3>Componentes <small>{native?.wrappers.length ? `núcleo dentro de ${native.wrappers.join(' › ')}` : ''}</small></h3>
        {fd === undefined && <p className="hint">noise_settings fora do projeto (vanilla/mod externo): importe-o para editar.</p>}
        {isTerrainDimension(d) && <p className="hint">Relevo do preset {d.preset.type} = componente base. Os componentes abaixo são compostos sobre ele (lista vazia = saída anterior byte a byte).</p>}
        {isImportedDimension(d) && native && native.components.map((c) => (
          <fieldset key={c.path.join('.')} className="wg-comp"><legend>{c.label} <small>{c.combine === 'single' ? '' : c.combine === 'union' ? 'união (max)' : c.combine === 'intersect' ? 'interseção (min)' : 'soma'}</small></legend>
            <YBand minY={minY} height={height} a={c.yMin} b={c.yMax} />
            {c.noises.length > 0 && <p className="hint">ruídos/refs: {c.noises.join(', ')}</p>}
            {c.params.slice(0, 24).map((x) => (
              <label key={x.path.join('.')} className="inline small"><span className="lbl">{x.label}</span>
                <input type="number" step="any" value={x.value} onChange={(e) => putNs(`${c.label}: ${x.label}`, (j) => setAt(j, [...fdPath, ...x.path], Number(e.target.value)))} /></label>
            ))}
            {c.params.length > 24 && <p className="hint">+{c.params.length - 24} parâmetros: use a aba Density functions.</p>}
            {c.yMin !== null && <ShiftBand onShift={(dy) => ed.apply(`${c.label}: Y ${dy > 0 ? '+' : ''}${dy}`, (q) => applyWorldgenPatch(q, { format: 'worldforge-patch', version: 1, ops: [{ op: 'component.shift', dimension: d.id, index: c.index, dy }] }).project)} />}
            {native.components.length > 1 && <button className="danger small" onClick={() => putNs(`remover ${c.label}`, (j) => setAt(j, fdPath, removeComponent(getAt(j, fdPath), c.path)))}>Remover componente</button>}
          </fieldset>
        ))}
        {isTerrainDimension(d) && generated.map((c, i) => <ComponentEditor key={c.id} c={c} minY={minY} height={height}
          onChange={(next) => setGenerated(`${c.id}`, generated.map((x, j) => (j === i ? next : x)))}
          onRemove={() => setGenerated(`- ${c.id}`, generated.filter((_, j) => j !== i))}
          onMove={(dir) => { const l = [...generated]; const [x] = l.splice(i, 1); l.splice(Math.max(0, Math.min(l.length, i + dir)), 0, x); setGenerated(`ordem ${c.id}`, l); }} />)}
        {(isTerrainDimension(d) || src.editable) && <div className="row">
          <select value={kind} onChange={(e) => setKind(e.target.value as TerrainComponentKind)}>{TERRAIN_COMPONENT_KINDS.filter((k) => k !== 'native').map((k) => <option key={k} value={k}>{COMPONENT_LABELS[k]}</option>)}</select>
          <button onClick={add}>＋ Componente</button>
        </div>}
        {isImportedDimension(d) && <p className="hint">Componentes adicionados entram como ramos nativos (max/min/add) no núcleo da final_density; os existentes ficam intactos. Parâmetros finos: aba Density functions.</p>}
      </div>
      <SectionView d={d} fd={fd} src={src} minY={minY} height={height} bands={isImportedDimension(d) ? native?.components.map((c) => ({ label: c.label, a: c.yMin, b: c.yMax })) ?? [] : generated.filter((c) => c.enabled).map((c) => ({ label: c.name || c.id, a: c.yMin, b: c.yMax }))} />
    </div>
  );
}

/** 1.4: desloca a faixa inteira (mesma operação semântica component.shift da IA/CLI): só from_y/to_y mudam. */
function ShiftBand({ onShift }: { onShift: (dy: number) => void }) {
  const [dy, setDy] = useState(-15);
  return <div className="row small" title="Move a faixa inteira para cima/baixo, sem tocar no resto da final_density"><span className="lbl">Deslocar faixa</span>
    <input type="number" step={1} value={dy} onChange={(e) => setDy(Math.trunc(Number(e.target.value)))} style={{ width: 70 }} /> blocos
    <button className="small" disabled={!dy} onClick={() => onShift(dy)}>Aplicar</button></div>;
}

function YBand({ minY, height, a, b }: { minY: number; height: number; a: number | null; b: number | null }) {
  if (a === null || b === null) return null;
  const f = (y: number) => `${Math.max(0, Math.min(100, ((y - minY) / height) * 100))}%`;
  return <div className="yband" title={`Y ${a}–${b}`}><div style={{ left: f(a), width: `calc(${f(b)} - ${f(a)})` }} /><span>Y {minY}</span><span>Y {a}–{b}</span><span>Y {minY + height}</span></div>;
}

const NUM_FIELDS: { key: keyof TerrainComponent; label: string; step?: number; tip: string }[] = [
  { key: 'yMin', label: 'Y mín.', tip: 'Início da faixa / máscara vertical' }, { key: 'yMax', label: 'Y máx.', tip: 'Fim da faixa' },
  { key: 'baseY', label: 'Altitude base', tip: 'Superfície média (solo/montanhas/vales/saliências)' }, { key: 'falloff', label: 'Transição', tip: 'Largura da máscara vertical (blocos)' },
  { key: 'scale', label: 'Escala', tip: 'Tamanho típico das formas (blocos)' }, { key: 'verticalScale', label: 'Escala vertical', step: 0.1, tip: 'Esticamento do ruído 3D' },
  { key: 'amplitude', label: 'Amplitude', step: 0.1, tip: 'Blocos de relevo (2D) ou intensidade do ruído 3D' }, { key: 'density', label: 'Densidade', step: 0.05, tip: 'Maior = mais sólido / menos vazio' },
  { key: 'frequency', label: 'Oitavas', tip: 'Detalhe do ruído (1..6)' },
];
function ComponentEditor({ c, minY, height, onChange, onRemove, onMove }: { c: TerrainComponent; minY: number; height: number; onChange: (c: TerrainComponent) => void; onRemove: () => void; onMove: (d: number) => void }) {
  const set = (patch: Partial<TerrainComponent>) => onChange({ ...c, ...patch });
  return (
    <fieldset className="wg-comp"><legend><input type="checkbox" checked={c.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> {c.name || c.id} <small>{COMPONENT_LABELS[c.kind]}</small></legend>
      <YBand minY={minY} height={height} a={c.yMin} b={c.yMax} />
      <label className="inline small"><span className="lbl">Operação</span><select value={c.combine} onChange={(e) => set({ combine: e.target.value as CombineOp })}>{COMBINE_OPS.map((o) => <option key={o} value={o}>{{ union: 'união', intersect: 'interseção', subtract: 'subtração', blend: 'mistura', add: 'soma' }[o]}</option>)}</select>
        {c.combine === 'blend' && <input type="number" step={0.05} min={0} max={1} value={c.weight ?? 0.5} onChange={(e) => set({ weight: Number(e.target.value) })} title="peso" />}</label>
      {c.kind !== 'native' && NUM_FIELDS.map((f) => <label key={f.key} className="inline small" title={f.tip}><span className="lbl">{f.label}</span><input type="number" step={f.step ?? 1} value={Number(c[f.key])} onChange={(e) => set({ [f.key]: Number(e.target.value) } as Partial<TerrainComponent>)} /></label>)}
      {c.kind !== 'native' && <label className="inline small" title="Ruído existente (ID); vazio = ruído próprio gerado"><span className="lbl">Ruído</span><input value={c.noise} placeholder="próprio" onChange={(e) => set({ noise: e.target.value })} /></label>}
      {c.kind === 'native' && <JsonBox value={c.json} onApply={(json) => set({ json })} />}
      <div className="row"><button className="icon" onClick={() => onMove(-1)}>↑</button><button className="icon" onClick={() => onMove(1)}>↓</button><button className="danger small" onClick={onRemove}>Remover</button></div>
    </fieldset>
  );
}

const hashColor = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return `hsl(${h % 360} 35% 45%)`; };

function SectionView({ d, fd, src, minY, height, bands }: { d: DimensionDef; fd: unknown; src: ReturnType<typeof terrainSource>; minY: number; height: number; bands: { label: string; a: number | null; b: number | null }[] }) {
  const ed = useEditor();
  const [z, setZ] = useState(0);
  const [x0, setX0] = useState(0);
  const [span, setSpan] = useState(768);
  const [mat, setMat] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cols = 128, yStep = Math.max(2, Math.round(height / 96));
  const env = useMemo(() => envFor(ed.project, d, src.generated), [ed.project, d, src.generated]);
  const sec = useMemo(() => (fd === undefined ? null : densitySection(fd, env, { z, x0, cols, step: span / cols, minY, height, yStep })), [fd, env, z, x0, span, minY, height, yStep]);
  const seaLevel = Number(getPath(src.json, ['sea_level']) ?? 63);
  const rule = getPath(src.json, ['surface_rule']);
  const blocks = useMemo(() => {
    if (!sec || !mat || rule === undefined) return null;
    const ev = new SurfaceEvaluator(), noise = new DensityEvaluator(env);
    const out: (string | null)[] = new Array(sec.cols * sec.rows).fill(null);
    for (let c = 0; c < sec.cols; c++) {
      const x = sec.x0 + c * sec.step;
      const solid = (r: number) => r >= 0 && r < sec.rows && sec.values[c * sec.rows + r] > 0;
      for (let r = 0; r < sec.rows; r++) {
        if (!solid(r)) continue;
        let up = 0; while (solid(r + up + 1)) up++;
        let down = 0; while (solid(r - down - 1)) down++;
        if (up * yStep > 16 && down * yStep > 16) continue;
        const y = minY + r * yStep, top = minY + (r + up) * yStep;
        out[c * sec.rows + r] = ev.run(rule, { y, minY, maxY: minY + height, floorDepth: up * yStep, ceilingDepth: down * yStep, waterHeight: top + yStep < seaLevel ? seaLevel : -Infinity, surfaceY: top, surfaceDepth: 4,
          noise: (id) => noise.eval({ type: 'minecraft:noise', noise: id, xz_scale: 1, y_scale: 0 }, x, 0, z), random: (n, yy) => ((Math.sin(x * 12.9898 + yy * 78.233 + n.length) * 43758.5453) % 1 + 1) % 1 });
      }
    }
    return { out, approximations: [...ev.approximations] };
  }, [sec, mat, rule, env, minY, height, yStep, seaLevel, z]);
  const fallback = String(getPath(src.json, ['default_block', 'Name']) ?? 'minecraft:stone');
  useEffect(() => {
    const cv = canvas.current; if (!cv || !sec) return;
    const ctx = cv.getContext('2d')!; const W = cv.width, H = cv.height, cw = W / sec.cols, ch = H / sec.rows;
    ctx.fillStyle = '#1b2230'; ctx.fillRect(0, 0, W, H);
    const color = (id: string) => blockColor(id.split('[')[0], ed.blockColors);
    for (let c = 0; c < sec.cols; c++) for (let r = 0; r < sec.rows; r++) {
      const v = sec.values[c * sec.rows + r], y = minY + r * yStep;
      if (v > 0) ctx.fillStyle = blocks?.out[c * sec.rows + r] ? color(blocks.out[c * sec.rows + r]!) : mat ? color(fallback) : `rgb(${120 + Math.min(100, v * 120)},${110 + Math.min(90, v * 60)},90)`;
      else if (y < seaLevel) ctx.fillStyle = '#24477a';
      else continue;
      ctx.fillRect(c * cw, H - (r + 1) * ch, Math.ceil(cw), Math.ceil(ch));
    }
    ctx.strokeStyle = '#e0c060'; ctx.setLineDash([4, 4]); ctx.font = '11px sans-serif'; ctx.fillStyle = '#e0c060';
    for (const b of bands) for (const y of [b.a, b.b]) if (y !== null) { const py = H - ((y - minY) / height) * H; ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(W, py); ctx.stroke(); ctx.fillText(`${b.label} · Y${y}`, 4, py - 2); }
    ctx.setLineDash([]);
  }, [sec, blocks, bands, ed.blockColors, mat, minY, height, yStep, seaLevel, fallback]);
  if (!sec) return <div><h3>Corte vertical</h3><p className="hint">Sem final_density disponível.</p></div>;
  const maxRow = Math.max(...Array.from(sec.solidByRow), 0.0001);
  return (
    <div>
      <h3>Corte vertical <span className="badge approx" title="Ruído próprio do editor: forma ≠ nativa. Autoritativo: Preview in Minecraft / amostra nativa do Bridge.">APROXIMADO</span></h3>
      <div className="row small">
        <label className="inline">Z <input type="number" value={z} step={16} onChange={(e) => setZ(Number(e.target.value))} /></label>
        <label className="inline">X₀ <input type="number" value={x0} step={64} onChange={(e) => setX0(Number(e.target.value))} /></label>
        <label className="inline">Largura <select value={span} onChange={(e) => setSpan(Number(e.target.value))}>{[256, 512, 768, 1536, 3072].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label className="inline"><input type="checkbox" checked={mat} onChange={(e) => setMat(e.target.checked)} /> materiais (surface_rule)</label>
        <button className="primary" disabled={!ed.bridge.client} title="Exporta o MESMO datapack, cria mundo descartável wf-* e entra na dimensão (autoritativo)" onClick={() => ed.previewInMinecraft(d.id)}>Preview in Minecraft</button>
      </div>
      <div className="wg-section">
        <canvas ref={canvas} width={640} height={320} />
        <svg className="wg-hist" viewBox={`0 0 60 ${sec.rows}`} preserveAspectRatio="none" aria-label="Fração sólida por altitude">
          {Array.from(sec.solidByRow).map((v, r) => <rect key={r} x={0} y={sec.rows - r - 1} width={(v / maxRow) * 60} height={1} fill="#8fb4e0" />)}
        </svg>
      </div>
      <p className="hint">Distribuição à direita = fração sólida por Y (densidade × altitude). Faixas tracejadas = componentes. {sec.approximations.length > 0 && <>Aproximações: {[...sec.approximations, ...(blocks?.approximations ?? [])].join('; ')}.</>}</p>
    </div>
  );
}

// ---------------------------------------------------------------- grafo de density functions

const ROUTER_FIELDS = ['final_density', 'initial_density_without_jaggedness', 'depth', 'continents', 'erosion', 'ridges', 'temperature', 'vegetation', 'barrier', 'fluid_level_floodedness', 'fluid_level_spread', 'lava', 'vein_toggle', 'vein_ridged', 'vein_gap'];

function DensityTab({ d }: { d: DimensionDef }) {
  const ed = useEditor();
  const src = useMemo(() => terrainSource(ed.project, d), [ed.project, d]);
  const fns = Object.keys(ed.project.resources).filter((k) => worldgenKindOf(k)?.kind === 'density_function');
  const [target, setTarget] = useState('router:final_density');
  const isRouter = target.startsWith('router:');
  const path = isRouter ? src.path : target;
  const base: JsonPath = isRouter ? ['noise_router', target.slice(7)] : [];
  const json = isRouter ? getAt(src.json, base) : ed.project.resources[target];
  const editable = isRouter ? src.editable : true;
  const put = (label: string, at: JsonPath, value: unknown) => path && ed.apply(`${worldgenKindOf(path)?.id ?? path}: ${label}`, (q) => ({ ...q, resources: { ...q.resources, [path]: setAt(q.resources[path], [...base, ...at], value) } }));
  return (
    <div>
      <div className="row">
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          <optgroup label="noise_router">{ROUTER_FIELDS.map((f) => <option key={f} value={`router:${f}`}>{f}</option>)}</optgroup>
          {fns.length > 0 && <optgroup label="density_function do projeto">{fns.map((f) => <option key={f} value={f}>{worldgenKindOf(f)!.id}</option>)}</optgroup>}
        </select>
        {!editable && <span className="hint">Somente leitura: {isTerrainDimension(d) ? 'gerado pelo preset (edite parâmetros/componentes)' : 'recurso fora do projeto'}.</span>}
      </div>
      {json === undefined ? <p className="hint">Ausente.</p> : <DensityNode view={inspectDensity(json)} root={json} editable={editable} put={put} openRef={(id) => { const p = resPath(id, 'worldgen/density_function'); if (p in ed.project.resources) setTarget(p); }} depth={0} />}
      <p className="hint">Nós desconhecidos (tipos de mods/Java) ficam intactos. "Envolver" mantém o nó como argumento; "Substituir" troca o ramo inteiro.</p>
    </div>
  );
}

function DensityNode({ view, root, editable, put, openRef, depth }: { view: DensityNodeView; root: unknown; editable: boolean; put: (label: string, at: JsonPath, v: unknown) => void; openRef: (id: string) => void; depth: number }) {
  const [open, setOpen] = useState(depth < 3);
  const [raw, setRaw] = useState(false);
  const spec = densitySpec(view.type);
  return (
    <div className={`dnode ${view.known ? '' : 'unknown'}`}>
      <div className="dhead">
        {view.children.length > 0 && <button className="icon tiny" onClick={() => setOpen(!open)}>{open ? '▾' : '▸'}</button>}
        {view.kind === 'constant' ? <><b>const</b> {editable ? <input type="number" step="any" value={view.value as number} onChange={(e) => put('constante', view.path, Number(e.target.value))} /> : view.label}</>
          : view.kind === 'reference' ? <><b>ref</b> <a onClick={() => openRef(String(view.value))}>{view.label}</a></>
          : <><b title={spec?.tip}>{view.label}</b> <small>{view.type}</small></>}
        {editable && <span className="dtools">
          <select value="" onChange={(e) => { const [act, t] = e.target.value.split('|'); if (!t) return; put(`${act} ${t}`, view.path, act === 'wrap' ? getAt(wrapDensity(root, view.path, t), view.path) : newDensityNode(t)); }}>
            <option value="">⋯</option>
            <optgroup label="Envolver em">{DENSITY_NODE_SPECS.filter((s) => s.args.some((a) => a.kind === 'density')).map((s) => <option key={`w${s.type}`} value={`wrap|${s.type}`}>{s.label}</option>)}</optgroup>
            <optgroup label="Substituir por">{DENSITY_NODE_SPECS.map((s) => <option key={`r${s.type}`} value={`replace|${s.type}`}>{s.label}</option>)}</optgroup>
          </select>
          <button className="icon tiny" title="JSON avançado deste nó" onClick={() => setRaw(!raw)}>{'{}'}</button>
        </span>}
      </div>
      {view.params.length > 0 && <div className="dparams">{view.params.map((p) => (
        <label key={p.key} className="inline small"><span className="lbl">{p.key}</span>
          {p.kind === 'enum' ? <select disabled={!editable} value={String(p.value)} onChange={(e) => put(p.key, [...view.path, p.key], e.target.value)}>{spec!.args.find((a) => a.key === p.key)!.options!.map((o) => <option key={o}>{o}</option>)}</select>
            : p.kind === 'noise' || p.kind === 'string' ? <input disabled={!editable} value={String(p.value ?? '')} onChange={(e) => put(p.key, [...view.path, p.key], e.target.value)} />
            : p.kind === 'spline' ? <small>spline (JSON avançado)</small>
            : <input disabled={!editable} type="number" step="any" value={Number(p.value ?? 0)} onChange={(e) => put(p.key, [...view.path, p.key], p.kind === 'int' ? Math.round(Number(e.target.value)) : Number(e.target.value))} />}
        </label>))}</div>}
      {raw && <JsonBox value={getAt(root, view.path)} onApply={(v) => put('JSON', view.path, v)} />}
      {open && view.children.map((c) => <div key={c.key} className="dchild"><small className="dkey">{c.key}</small><DensityNode view={c.node} root={root} editable={editable} put={put} openRef={openRef} depth={depth + 1} /></div>)}
    </div>
  );
}

function JsonBox({ value, onApply }: { value: unknown; onApply: (v: unknown) => void }) {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [err, setErr] = useState('');
  useEffect(() => { setText(JSON.stringify(value, null, 2)); setErr(''); }, [value]);
  return (
    <div className="jsonbox">
      <textarea spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(18, text.split('\n').length + 1)} />
      {err && <p className="err small">{err}</p>}
      <div className="row"><button onClick={() => { try { onApply(JSON.parse(text)); setErr(''); } catch (e) { setErr(String((e as Error).message)); } }}>Aplicar JSON</button></div>
    </div>
  );
}

// ---------------------------------------------------------------- surface rules

function SurfaceTab({ d }: { d: DimensionDef }) {
  const ed = useEditor();
  const src = useMemo(() => terrainSource(ed.project, d), [ed.project, d]);
  const gen = isTerrainDimension(d);
  const rule = gen ? { type: 'minecraft:sequence', sequence: d.preset.params.surfaceRules ?? [] } : getPath(src.json, ['surface_rule']);
  const [tpl, setTpl] = useState<SurfaceTemplate>('ceiling');
  const [block, setBlock] = useState('minecraft:purple_terracotta');
  const [fromY, setFromY] = useState(100), [toY, setToY] = useState(160), [depth, setDepth] = useState(0);
  const [biomes, setBiomes] = useState(''), [noise, setNoise] = useState('minecraft:surface'), [nmin, setNmin] = useState(0.3);
  const put = (label: string, next: unknown) => {
    if (gen) ed.apply(`${d.id}: superfície ${label}`, (q) => ({ ...q, dimensions: q.dimensions.map((x) => (x.id === d.id && isTerrainDimension(x) ? { ...x, preset: { ...x.preset, params: { ...x.preset.params, surfaceRules: (next as { sequence: unknown[] }).sequence } } } : x)) }));
    else if (src.path) ed.apply(`${d.id}: superfície ${label}`, (q) => ({ ...q, resources: { ...q.resources, [src.path!]: setPath(q.resources[src.path!], ['surface_rule'], next) } }));
  };
  const editable = gen || src.editable;
  const newRule = () => buildSurfaceRule(tpl, { block, fromY, toY, depth, variable: tpl === 'subsurface', biomes: biomes.split(',').map((s) => s.trim()).filter(Boolean), noise, min: nmin, surface: tpl === 'height_band' || tpl === 'biome' || tpl === 'noise' ? 'floor' : undefined });
  if (rule === undefined) return <p className="hint">surface_rule indisponível (noise_settings externo).</p>;
  return (
    <div className="wg-grid">
      <div>
        <h3>Regras <small>{gen ? 'extras do preset (após a bedrock, antes das regras geradas)' : 'surface_rule nativa (ordem = prioridade)'}</small></h3>
        <RuleNode v={inspectSurfaceRule(rule)} rule={rule} editable={editable} put={put} />
      </div>
      {editable && <fieldset><legend>Inserir regra</legend>
        <label className="inline small"><span className="lbl">Modelo</span><select value={tpl} onChange={(e) => setTpl(e.target.value as SurfaceTemplate)}>{SURFACE_TEMPLATES.map((t) => <option key={t} value={t}>{SURFACE_TEMPLATE_LABELS[t]}</option>)}</select></label>
        <label className="inline small"><span className="lbl">Bloco</span><input value={block} onChange={(e) => setBlock(e.target.value)} /></label>
        {['subsurface', 'ceiling', 'height_band', 'biome', 'noise', 'steep'].includes(tpl) && <label className="inline small"><span className="lbl">Profundidade</span><input type="number" value={depth} onChange={(e) => setDepth(Number(e.target.value))} /></label>}
        {(tpl === 'height_band' || tpl === 'gradient') && <><label className="inline small"><span className="lbl">Y de</span><input type="number" value={fromY} onChange={(e) => setFromY(Number(e.target.value))} /></label><label className="inline small"><span className="lbl">Y até</span><input type="number" value={toY} onChange={(e) => setToY(Number(e.target.value))} /></label></>}
        {tpl === 'biome' && <label className="inline small"><span className="lbl">Biomas</span><input value={biomes} placeholder="ns:a, ns:b" onChange={(e) => setBiomes(e.target.value)} /></label>}
        {tpl === 'noise' && <><label className="inline small"><span className="lbl">Ruído</span><input value={noise} onChange={(e) => setNoise(e.target.value)} /></label><label className="inline small"><span className="lbl">Limiar</span><input type="number" step={0.05} value={nmin} onChange={(e) => setNmin(Number(e.target.value))} /></label></>}
        <div className="row"><button onClick={() => put(`+ ${tpl}`, insertSurfaceRule(rule, [], 1, newRule()))}>Inserir após a bedrock</button><button onClick={() => put(`+ ${tpl}`, insertSurfaceRule(rule, [], Number.MAX_SAFE_INTEGER, newRule()))}>Inserir no fim</button></div>
        <p className="hint">Tetos (surface_type ceiling) pintam as faces inferiores de ilhas e saliências; "profundidade variável" usa surface_depth do Minecraft.</p>
      </fieldset>}
    </div>
  );
}

function RuleNode({ v, rule, editable, put }: { v: SurfaceRuleView; rule: unknown; editable: boolean; put: (label: string, next: unknown) => void }) {
  const parentSeq = v.path.length >= 2 && v.path[v.path.length - 2] === 'sequence' ? v.path.slice(0, -2) : null;
  const idx = parentSeq ? Number(v.path[v.path.length - 1]) : -1;
  return (
    <div className={`rnode ${v.kind}`}>
      <div className="dhead">
        {v.kind === 'block' && editable ? <><span className="swatch" style={{ background: hashColor(v.block!.split('[')[0]) }} /><input value={v.block} onChange={(e) => put('bloco', setSurfaceBlock(rule, v.path, e.target.value))} /></> : <span>{v.label}</span>}
        {editable && parentSeq && <span className="dtools">
          <button className="icon tiny" onClick={() => put('mover', moveSurfaceRule(rule, parentSeq, idx, idx - 1))}>↑</button>
          <button className="icon tiny" onClick={() => put('mover', moveSurfaceRule(rule, parentSeq, idx, idx + 1))}>↓</button>
          <button className="icon tiny" onClick={() => put('remover', removeSurfaceRule(rule, parentSeq, idx))}>✕</button>
        </span>}
      </div>
      {v.children.map((c) => <div key={c.path.join('.')} className="dchild"><RuleNode v={c} rule={rule} editable={editable} put={put} /></div>)}
    </div>
  );
}

// ---------------------------------------------------------------- carvers

function CarversTab() {
  const ed = useEditor();
  const carvers = Object.keys(ed.project.resources).filter((k) => worldgenKindOf(k)?.kind === 'configured_carver');
  const biomes = projectBiomes(ed.project);
  const [type, setType] = useState<CarverType>('minecraft:cave');
  const put = (path: string, label: string, v: unknown) => ed.apply(`${worldgenKindOf(path)?.id}: ${label}`, (q) => ({ ...q, resources: { ...q.resources, [path]: v } }));
  const create = () => {
    const id = prompt('ID do configured_carver', `${ed.project.meta.namespace}:${type.split(':')[1]}`);
    if (!id) return;
    const path = resPath(id, 'worldgen/configured_carver');
    if (path in ed.project.resources) return ed.notify('Já existe', 'error');
    put(path, 'novo carver', buildCarver(CARVER_DEFAULTS[type]));
  };
  const toggle = (bpath: string, carver: string, on: boolean) => ed.apply(`${carver} ${on ? '+' : '−'} bioma`, (q) => {
    const cur = getPath(q.resources[bpath], ['carvers', 'air']);
    const list = Array.isArray(cur) ? [...(cur as string[])] : typeof cur === 'string' ? [cur] : [];
    const next = on ? [...list, carver] : list.filter((x) => x !== carver);
    return { ...q, resources: { ...q.resources, [bpath]: setPath(q.resources[bpath], ['carvers', 'air'], next) } };
  });
  const referenced = new Set(biomes.flatMap((b) => { const c = getPath(b.json, ['carvers', 'air']); return Array.isArray(c) ? (c as string[]) : typeof c === 'string' ? [c] : []; }));
  const all = [...new Set([...carvers.map((p) => worldgenKindOf(p)!.id), ...referenced])].sort();
  return (
    <div className="wg-grid">
      <div>
        <h3>configured_carver</h3>
        {all.length === 0 && <p className="hint">Nenhum carver no projeto ou nos biomas.</p>}
        {all.map((id) => {
          const path = resPath(id, 'worldgen/configured_carver'), json = ed.project.resources[path], s = json ? carverSummary(json) : null;
          return (
            <fieldset key={id} className="wg-comp"><legend>{id} <small>{s ? `${s.type}${s.known ? '' : ' (preservado)'}` : 'externo (vanilla/mod) — referenciado por id'}</small></legend>
              {s && CARVER_FIELDS.filter((f) => getPath(json, f.key) !== undefined && typeof getPath(json, f.key) !== 'object').map((f) => (
                <label key={f.key.join('.')} className="inline small"><span className="lbl">{f.label}</span>
                  {f.type === 'string' ? <input value={String(getPath(json, f.key))} onChange={(e) => put(path, f.label, setPath(json, f.key, e.target.value))} />
                    : <input type="number" step={f.type === 'int' ? 1 : 0.01} value={Number(getPath(json, f.key))} onChange={(e) => put(path, f.label, setPath(json, f.key, f.type === 'int' ? Math.round(Number(e.target.value)) : Number(e.target.value)))} />}
                </label>))}
              {biomes.length > 0 && <div className="row small">{biomes.map((b) => { const c = getPath(b.json, ['carvers', 'air']); const on = Array.isArray(c) ? (c as string[]).includes(id) : c === id; return <label key={b.id} className="inline"><input type="checkbox" checked={on} onChange={(e) => toggle(b.path, id, e.target.checked)} />{b.id}</label>; })}</div>}
            </fieldset>
          );
        })}
      </div>
      <fieldset><legend>Novo carver</legend>
        <select value={type} onChange={(e) => setType(e.target.value as CarverType)}>{CARVER_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
        <button onClick={create}>＋ Criar</button>
        <p className="hint">Probabilidade, distribuição vertical (Y), forma/escala (yScale, raios, espessura) e substituíveis (tag) editáveis acima. Formações por densidade independentes de carvers: aba Composição › Cavernas de densidade.</p>
      </fieldset>
    </div>
  );
}

// ---------------------------------------------------------------- recursos nativos

const STATUS_ORDER: ResourceStatus[] = ['modified', 'added', 'generated', 'removed', 'native'];
function ResourcesTab() {
  const ed = useEditor();
  const cs = useMemo(() => changeSet(ed.project), [ed.project]);
  const [sel, setSel] = useState<string | null>(null);
  const [filter, setFilter] = useState<ResourceStatus | 'all'>('all');
  const cur = cs.find((c) => c.path === sel);
  const diff = cur ? resourceDiff(ed.project, cur.path) : null;
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, cs.filter((c) => c.status === s).length]));
  return (
    <div className="wg-grid">
      <div className="biome-list wg-reslist">
        <div className="row small">{(['all', ...STATUS_ORDER] as const).map((s) => <button key={s} className={filter === s ? 'on' : ''} onClick={() => setFilter(s)}>{s === 'all' ? 'todos' : s} {s !== 'all' && <small>{counts[s]}</small>}</button>)}</div>
        {cs.filter((c) => filter === 'all' || c.status === filter).sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)).map((c) => (
          <div key={c.path} className={`node ${sel === c.path ? 'sel' : ''}`} onClick={() => setSel(c.path)} title={STATUS_LABELS[c.status]}>
            <span className={`chip st-${c.status}`}>{c.status}</span> {c.kind ?? ''} {c.id ?? c.path}
          </div>))}
      </div>
      <div>
        {!cur ? <p className="hint">Selecione um recurso. Nativo = importado sem transformação (exportado byte a byte). Modificado = edição explícita. Gerado = presets/módulos do WorldForge.</p> : <>
          <h3>{cur.path} <span className={`chip st-${cur.status}`}>{STATUS_LABELS[cur.status]}</span></h3>
          {cur.editable.length > 0 && <p className="hint">Editável visualmente: {cur.editable.join(', ')}</p>}
          {cur.preserved.length > 0 && <p className="hint">Preservado: {cur.preserved.join('; ')}</p>}
          {diff && diff.changes.length > 0 && <>
            <h4>Original × atual <button className="small" onClick={() => ed.apply(`reverter ${cur.path}`, (q) => revertResource(q, cur.path))}>Reverter ao original</button></h4>
            <table className="diff"><tbody>{diff.changes.slice(0, 60).map((c, i) => <tr key={i}><td><code>{c.path.join('.') || '(raiz)'}</code></td><td className="before">{JSON.stringify(c.before ?? null).slice(0, 140)}</td><td>→</td><td className="after">{JSON.stringify(c.after ?? null).slice(0, 140)}</td></tr>)}</tbody></table>
          </>}
          {cur.status !== 'removed' && cur.path in ed.project.resources && <><h4>JSON avançado</h4><JsonBox value={ed.project.resources[cur.path]} onApply={(v) => ed.apply(`JSON ${cur.path}`, (q) => ({ ...q, resources: { ...q.resources, [cur.path]: v } }))} /></>}
          {cur.status === 'generated' && <p className="hint">Gerado a cada exportação: edite pelos painéis (preset/módulos).</p>}
        </>}
      </div>
    </div>
  );
}
