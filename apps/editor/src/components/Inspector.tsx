import { CALAMIDADE_ADAPTERS } from '@worldforge/calamidade';
import { analyzeWorldgen, EDITABLE_FIELDS, effectiveDependencies, getPath, importedDimensionResources, isImportedDimension, isTerrainDimension, setPath, switchTerrainPreset, validateProject, worldgenKindOf, type Dependency, type Project, type TerrainDimension } from '@worldforge/project-core';
import { blockIdOf, isValidBlockState, isValidRL, normalizeBlockState, TERRAIN_PRESETS, TERRAIN_PRESET_TYPES, type TerrainParams, type TerrainPresetType } from '@worldforge/worldgen';
import { useEditor } from '../state/context';
import { LayersEditor } from './LayersEditor';
import { ReliefEditor } from './ReliefEditor';
import { DimensionProperties } from './DimensionProperties';

type P = TerrainParams;
type NumField = { k: keyof P; label: string; min: number; max: number; step: number; tip: string };
const NUMS: { group: string; fields: NumField[] }[] = [
  { group: 'Altura', fields: [
    { k: 'seaLevel', label: 'Nível do mar', min: -64, max: 256, step: 1, tip: 'Altura Y da superfície da água.' },
    { k: 'minY', label: 'min_y', min: -128, max: 0, step: 16, tip: 'Y mais baixo do mundo (múltiplo de 16). Bedrock fica aqui.' },
    { k: 'height', label: 'height', min: 128, max: 512, step: 16, tip: 'Altura total construível a partir de min_y (múltiplo de 16).' },
    { k: 'baseHeight', label: 'Altitude base', min: -64, max: 128, step: 1, tip: 'Desloca todo o relevo em relação ao nível do mar.' },
  ] },
  { group: 'Relevo', fields: [
    { k: 'islandScale', label: 'Frequência espacial (blocos)', min: 32, max: 4096, step: 8, tip: 'Tamanho típico das formas. Maior = formas maiores e mais espaçadas.' },
    { k: 'islandThreshold', label: 'Distribuição (limiar)', min: -0.8, max: 0.8, step: 0.01, tip: 'Quanto do ruído vira terra. Maior = menos terra.' },
    { k: 'islandHeight', label: 'Amplitude do relevo', min: 0, max: 256, step: 1, tip: 'Quanto o terreno sobe/desce. 0 = plano.' },
    { k: 'oceanDepth', label: 'Profundidade do oceano', min: 4, max: 100, step: 1, tip: 'Distância do nível do mar até o fundo plano do oceano.' },
    { k: 'beachHeight', label: 'Altura da praia', min: 0, max: 8, step: 1, tip: 'Faixa acima do mar coberta pelo bloco de praia.' },
    { k: 'subsurfaceDepth', label: 'Camadas de subsuperfície', min: 0, max: 8, step: 1, tip: 'Blocos de subsuperfície sob a superfície antes da pedra.' },
  ] },
  { group: 'Ilhas flutuantes', fields: [
    { k: 'floatingAltitude', label: 'Altitude do centro', min: -32, max: 300, step: 1, tip: 'Y do centro da faixa das ilhas.' },
    { k: 'floatingThickness', label: 'Meia-espessura', min: 4, max: 128, step: 1, tip: 'Metade da altura da faixa onde surgem ilhas.' },
  ] },
  { group: 'Cavernas e camadas', fields: [
    { k: 'caveScale', label: 'Escala das cavernas', min: 16, max: 256, step: 1, tip: 'Tamanho dos túneis (ruído 3D).' },
    { k: 'caveThreshold', label: 'Abertura das cavernas', min: 0.01, max: 0.3, step: 0.005, tip: 'Maior = túneis mais largos e frequentes.' },
    { k: 'deepLevel', label: 'Início da camada profunda (Y)', min: -64, max: 64, step: 1, tip: 'Abaixo deste Y usa o bloco profundo (transição de 8 blocos).' },
  ] },
];
const BLOCKS: { k: keyof P; label: string }[] = [
  { k: 'surfaceBlock', label: 'Superfície' }, { k: 'subsurfaceBlock', label: 'Subsuperfície' }, { k: 'stoneBlock', label: 'Subterrâneo (default_block)' },
  { k: 'deepBlock', label: 'Profundo (vazio = sem)' }, { k: 'beachBlock', label: 'Praia' }, { k: 'seabedBlock', label: 'Fundo do mar' }, { k: 'fluidBlock', label: 'Fluido (default_fluid)' },
];
const BIOMES: { k: keyof P; label: string }[] = [{ k: 'oceanBiome', label: 'Bioma do oceano' }, { k: 'islandBiome', label: 'Bioma da terra' }];

export function Inspector() {
  const ed = useEditor();
  const s = ed.selection;
  return (
    <section className="panel grow">
      <div className="panel-head">Inspector</div>
      <div className="inspector">
        {s.kind === 'dimension' && ed.project.dimensions[s.index] ? (isTerrainDimension(ed.project.dimensions[s.index]) ? <DimensionInspector index={s.index} /> : <ImportedDimensionInspector index={s.index} />)
          : s.kind === 'project' ? <ProjectInspector />
          : s.kind === 'dependencies' ? <DependenciesInspector />
          : s.kind === 'resource' ? <ResourceInspector path={s.path} />
          : s.kind === 'asset' ? <AssetInspector path={s.path} />
          : <p className="hint">Selecione um item.</p>}
      </div>
    </section>
  );
}

export function IdStatus({ id, registry }: { id: string; registry: 'block' | 'biome' }) {
  const ed = useEditor();
  if (registry === 'block' ? !isValidBlockState(id) : !isValidRL(id)) return <span className="badge bad" title="ID inválido (formato mod:id ou mod:id[prop=valor])">inválido</span>;
  id = registry === 'block' ? blockIdOf(id) : id;
  if (ed.bridge.status !== 'on' || (registry === 'biome' && !ed.bridge.biomes.length)) return <span className="badge" title="Conecte o Bridge para validar contra o registry real">?</span>;
  const ok = registry === 'block' ? ed.bridge.blocks.has(id) : ed.bridge.biomes.includes(id);
  return ok ? <span className="badge good" title="Registrado no Minecraft conectado">registrado</span> : <span className="badge warn" title="Não existe no registry do Minecraft conectado">ausente</span>;
}

/** Propriedades conhecidas do bloco (registradas ao escolher no navegador de conteúdo). */
export function PropsHint({ value }: { value: string }) {
  const ed = useEditor();
  const props = ed.project.contentRefs?.[blockIdOf(value)]?.properties;
  if (!props || !Object.keys(props).length) return null;
  return <span className="badge" title={Object.entries(props).map(([k, v]) => `${k}: ${v.join(' | ')}`).join('\n')}>props</span>;
}

function DimensionInspector({ index }: { index: number }) {
  const ed = useEditor();
  const d = ed.project.dimensions[index] as TerrainDimension;
  const p = d.preset.params;
  const info = TERRAIN_PRESETS[d.preset.type];
  const used = (k: keyof P) => !info.unused.includes(k) && (info.shape === 'floating' || (k !== 'floatingAltitude' && k !== 'floatingThickness'));
  const issues = validateProject(ed.project).filter((i) => i.path.startsWith(`dimensions[${index}]`));
  const setDim = (label: string, f: (x: TerrainDimension) => TerrainDimension) => ed.apply(label, (q) => ({ ...q, dimensions: q.dimensions.map((x, i) => (i === index && isTerrainDimension(x) ? f(x) : x)) }));
  const set = <K extends keyof P>(k: K, v: P[K], label = `${d.id}: ${String(k)}`) =>
    p[k] !== v && setDim(label, (x) => ({ ...x, preset: { ...x.preset, params: { ...x.preset.params, [k]: v } } }));
  const knownBlocks = [...new Set([...ed.bridge.blocks, ...ed.project.assets.map((a) => a.blockId).filter(Boolean) as string[]])];
  return (
    <>
      <h3>{info.shape === 'floating' ? '☁' : info.hasOcean ? '🏝' : '⛰'} {d.id}</h3>
      <label className="inline" title="Troca a forma do terreno mantendo seed, alturas, blocos e biomas.">Preset
        <select value={d.preset.type} onChange={(e) => setDim(`${d.id}: preset ${e.target.value}`, (x) => switchTerrainPreset(x, e.target.value as TerrainPresetType))}>
          {TERRAIN_PRESET_TYPES.map((t) => <option key={t} value={t}>{TERRAIN_PRESETS[t].label}</option>)}
        </select>
      </label>
      <p className="hint"><code>{d.preset.type}</code> v{d.preset.version}</p>
      {issues.map((i) => <p key={i.path + i.message} className="err small">{i.path.split('.').pop()}: {i.message}</p>)}
      <fieldset><legend>Geral</legend>
        <label className="inline" title="Seed: define o ruído. No 1.21.1 é a seed do mundo — o Preview in Minecraft cria o mundo com ela.">Seed
          <input value={p.seed} onChange={(e) => set('seed', e.target.value.trim())} />
          <button className="icon" title="Seed aleatória" onClick={() => set('seed', String(Math.floor(Math.random() * 2 ** 31) * (Math.random() < 0.5 ? -1 : 1)), 'Seed aleatória')}>🎲</button>
        </label>
        <p className="hint">1.21.1 usa a seed do mundo: esta seed vale para o preview e é a recomendada no mundo de teste.</p>
      </fieldset>
      {NUMS.map((g) => {
        const fields = g.fields.filter((f) => used(f.k) && (f.k === 'deepLevel' ? !!p.deepBlock : f.k === 'caveScale' || f.k === 'caveThreshold' ? p.caves : true));
        if (!fields.length && g.group !== 'Cavernas e camadas') return null;
        return (
          <fieldset key={g.group}><legend>{g.group}</legend>
            {g.group === 'Cavernas e camadas' && <label className="inline" title="Túneis de ruído 3D somados à densidade final (min). Biomas mantêm seus carvers."><input type="checkbox" checked={p.caves} onChange={(e) => set('caves', e.target.checked)} /> Cavernas de ruído (legado)</label>}
            {g.group === 'Cavernas e camadas' && <p className="hint">Geradores combináveis, aquíferos, biomas subterrâneos e decoração: aba Underground ({p.caveGenerators.filter((x) => x.enabled).length} geradores{p.aquifer.enabled ? ', aquífero' : ''}{p.undergroundBiomes.length ? `, ${p.undergroundBiomes.length} biomas subterrâneos` : ''}).</p>}
            {fields.map((f) => (
              <label key={f.k} className="slider" title={f.tip}>
                <span>{f.label}</span>
                <input type="range" min={f.min} max={f.max} step={f.step} value={p[f.k] as number} onChange={(e) => set(f.k, Number(e.target.value) as never)} />
                <input type="number" step={f.step} value={p[f.k] as number} onChange={(e) => set(f.k, Number(e.target.value) as never)} />
              </label>
            ))}
          </fieldset>
        );
      })}
      <DimensionProperties dimId={d.id} />
      <ReliefEditor type={d.preset.type} dimId={d.id} p={p} set={(label, relief) => set('relief', relief, `${d.id}: ${label}`)} />
      <fieldset><legend>Materiais das camadas</legend>
        <datalist id="dl-blocks">{knownBlocks.slice(0, 3000).map((b) => <option key={b} value={b} />)}</datalist>
        {BLOCKS.filter((f) => used(f.k)).map((f) => (
          <label key={f.k} className={`inline ${ed.activeBlockField === f.k ? 'active' : ''}`}>
            <span className="lbl">{f.label}</span>
            <input list="dl-blocks" value={p[f.k] as string} onFocus={() => ed.setActiveBlockField(f.k)}
              onChange={(e) => set(f.k, e.target.value as never)} onBlur={(e) => { if (!e.target.value && f.k === 'deepBlock') return; try { set(f.k, normalizeBlockState(e.target.value) as never); } catch { /* fica inválido e sinalizado */ } }} />
            {(p[f.k] as string) && <IdStatus id={p[f.k] as string} registry="block" />}
            <PropsHint value={p[f.k] as string} />
          </label>
        ))}
        <p className="hint">Clique num campo e depois num item da paleta (aba Conteúdo: blocos e fluidos de qualquer mod). Propriedades: <code>mod:id[prop=valor]</code>.</p>
      </fieldset>
      <LayersEditor index={index} />
      <fieldset><legend>Biomas</legend>
        <datalist id="dl-biomes">{biomeOptions(ed).map((b) => <option key={b} value={b} />)}</datalist>
        {BIOMES.filter((f) => used(f.k)).map((f) => (
          <label key={f.k} className="inline"><span className="lbl">{f.label}</span>
            <input list="dl-biomes" value={p[f.k] as string} onChange={(e) => set(f.k, e.target.value as never)} />
            <BiomeStatus id={p[f.k] as string} />
          </label>
        ))}
        <p className="hint">Clima, transição e biomas extras: aba <b>Biomes</b>.</p>
      </fieldset>
      <div className="row">
        <button onClick={() => setDim(`${d.id}: restaurar padrões`, (x) => ({ ...x, preset: { ...x.preset, params: { ...structuredClone(info.defaults), seed: x.preset.params.seed } } }))}>Restaurar padrões</button>
        {ed.project.dimensions.length > 1 && <RemoveDim index={index} />}
      </div>
    </>
  );
}

/** Biomas conhecidos: registry do Minecraft conectado + biomas do projeto. */
export function biomeOptions(ed: ReturnType<typeof useEditor>): string[] {
  const own = Object.keys(ed.project.resources).map((k) => /^data\/([^/]+)\/worldgen\/biome\/(.+)\.json$/.exec(k)).filter(Boolean).map((m) => `${m![1]}:${m![2]}`);
  return [...new Set([...own, ...ed.bridge.biomes])];
}

export function BiomeStatus({ id }: { id: string }) {
  const ed = useEditor();
  const [ns, path] = id.split(':');
  if (isValidRL(id) && `data/${ns}/worldgen/biome/${path}.json` in ed.project.resources) return <span className="badge good" title="Bioma definido neste projeto">projeto</span>;
  return <IdStatus id={id} registry="biome" />;
}

function RemoveDim({ index }: { index: number }) {
  const ed = useEditor();
  const d = ed.project.dimensions[index];
  return <button className="danger" onClick={() => { ed.select({ kind: 'project' }); ed.apply(`Remover ${d.id}`, (q) => ({ ...q, dimensions: q.dimensions.filter((_, i) => i !== index) })); }}>Remover dimensão</button>;
}

/** Dimensão importada: JSON preservado; edição dos campos reconhecidos, o resto só leitura. */
function ImportedDimensionInspector({ index }: { index: number }) {
  const ed = useEditor();
  const d = ed.project.dimensions[index];
  if (!isImportedDimension(d)) return null;
  const rel = importedDimensionResources(ed.project, d.preset.source);
  const wg = analyzeWorldgen(ed.project);
  const issues = validateProject(ed.project).filter((i) => i.path.startsWith(`dimensions[${index}]`));
  const setSeed = (seed: string) => ed.apply(`${d.id}: seed`, (q) => ({ ...q, dimensions: q.dimensions.map((x, i) => (i === index && isImportedDimension(x) ? { ...x, preset: { ...x.preset, seed } } : x)) }));
  const files = [rel.dimension, rel.dimensionType, rel.noiseSettings].filter((x): x is string => !!x);
  const fieldFiles = files.filter((f) => f !== rel.dimensionType);
  return (
    <>
      <h3>📦 {d.id}</h3>
      <p className="hint">Dimensão importada (<code>{d.preset.source}</code>). Não convertida em preset: campos desconhecidos, density functions e surface rules são preservados verbatim.</p>
      {issues.map((i) => <p key={i.path} className="err small">{i.message}</p>)}
      <label className="inline" title="Seed recomendada do mundo de teste (Preview in Minecraft).">Seed<input value={d.preset.seed} onChange={(e) => setSeed(e.target.value.trim())} /></label>
      {fieldFiles.map((f) => <ResourceFields key={f} path={f} />)}
      <DimensionProperties dimId={d.id} />
      {rel.external.length > 0 && <p className="hint">Referências externas (vanilla/mod, não editáveis aqui): {rel.external.map((x) => <code key={x}>{x}</code>)}</p>}
      <fieldset><legend>Não suportado pelo editor visual</legend>
        {wg.filter((w) => files.includes(w.path) && w.unsupported.length).flatMap((w) => w.unsupported.map((u) => <p key={w.path + u} className="hint small">{w.path.split('/').pop()}: {u}</p>))}
      </fieldset>
      <div className="row">{ed.project.dimensions.length > 1 && <RemoveDim index={index} />}</div>
    </>
  );
}

/** Campos reconhecidos de um JSON importado (EDITABLE_FIELDS); edição por caminho preserva todo o resto. */
function ResourceFields({ path }: { path: string }) {
  const ed = useEditor();
  const k = worldgenKindOf(path);
  const json = ed.project.resources[path];
  const fields = (k && EDITABLE_FIELDS[k.kind] || []).filter((f) => getPath(json, f.key) !== undefined);
  const third = ed.project.resourceOrigins?.[path];
  const put = (key: string[], v: unknown) => ed.apply(`${path}: ${key.join('.')}`, (q) => ({ ...q, resources: { ...q.resources, [path]: setPath(q.resources[path], key, v) } }));
  const biomeSource = k?.kind === 'dimension' ? getPath(json, ['generator', 'biome_source']) as Record<string, unknown> | undefined : undefined;
  return (
    <fieldset><legend>{k?.kind ?? 'json'} · <small>{path.split('/').slice(1, 2)}:{path.split('/').pop()}</small>{third && <span className="badge warn" title="Importado de JAR: exportado apenas se modificado (override)">{third.modId ?? third.source}</span>}</legend>
      {fields.map((f) => {
        const v = getPath(json, f.key);
        return (
          <label key={f.key.join('.')} className="inline small"><span className="lbl">{f.label}</span>
            {f.type === 'bool' ? <input type="checkbox" checked={!!v} onChange={(e) => put(f.key, e.target.checked)} />
              : f.type === 'number' || f.type === 'int' ? <input type="number" step={f.type === 'int' ? 1 : 0.1} value={Number(v)} onChange={(e) => put(f.key, Number(e.target.value))} />
              : <input list={f.type === 'block' ? 'dl-blocks' : undefined} value={String(v)} onChange={(e) => put(f.key, e.target.value)} />}
          </label>
        );
      })}
      {biomeSource?.type === 'minecraft:multi_noise' && Array.isArray(biomeSource.biomes) && (biomeSource.biomes as { biome: string }[]).map((b, i) => (
        <label key={i} className="inline small"><span className="lbl">bioma {i + 1}</span>
          <input list="dl-biomes" value={b.biome} onChange={(e) => put(['generator', 'biome_source', 'biomes'], (biomeSource.biomes as unknown[]).map((x, j) => (j === i ? { ...(x as object), biome: e.target.value } : x)))} />
          <BiomeStatus id={b.biome} />
        </label>
      ))}
      {biomeSource?.type === 'minecraft:multi_noise' && typeof biomeSource.preset === 'string' && <p className="hint small">biome_source preset <code>{String(biomeSource.preset)}</code> (preservado)</p>}
      {biomeSource?.type === 'minecraft:fixed' && <label className="inline small"><span className="lbl">bioma</span><input list="dl-biomes" value={String(biomeSource.biome)} onChange={(e) => put(['generator', 'biome_source', 'biome'], e.target.value)} /></label>}
      {!fields.length && !biomeSource && <p className="hint small">Sem campos editáveis reconhecidos.</p>}
    </fieldset>
  );
}

function ProjectInspector() {
  const ed = useEditor();
  const m = ed.project.meta;
  const setMeta = (k: keyof Project['meta'], v: string) => ed.apply(`Projeto: ${String(k)}`, (q) => ({ ...q, meta: { ...q.meta, [k]: v } }));
  const issues = validateProject(ed.project);
  return (
    <>
      <h3>📁 Projeto</h3>
      <label>Nome<input value={m.name} onChange={(e) => setMeta('name', e.target.value)} /></label>
      <label>Namespace<input value={m.namespace} onChange={(e) => setMeta('namespace', e.target.value.toLowerCase())} /></label>
      <label>Objetivo<textarea rows={3} value={m.goal} onChange={(e) => setMeta('goal', e.target.value)} /></label>
      <p className="hint">ID <code>{m.id}</code> · Minecraft {m.minecraft} · {m.loader.name} {m.loader.version} · formato v{ed.project.formatVersion}</p>
      <fieldset><legend>Validação</legend>
        {issues.length === 0 ? <p className="ok">Sem problemas.</p> : issues.map((i) => <p key={i.path + i.message} className={i.level === 'error' ? 'err small' : 'warn small'}>{i.path}: {i.message}</p>)}
      </fieldset>
      <fieldset><legend>Calamidade e extensões Java</legend>
        <label className="inline"><input type="checkbox" checked={ed.project.modules.calamidade.enabled} onChange={(e) => ed.apply('Calamidade: habilitar', (q) => ({ ...q, modules: { ...q.modules, calamidade: { ...q.modules.calamidade, enabled: e.target.checked } } }))} /> Habilitar Calamidade neste projeto</label>
        <p className="hint">Crie cenas exportáveis na aba Calamidade. As opções abaixo declaram extensões Java manuais.</p>
        {CALAMIDADE_ADAPTERS.map((a) => (
          <label key={a.id} className="inline small"><input type="checkbox" disabled={!ed.project.modules.calamidade.enabled} checked={ed.project.modules.calamidade.adapters.includes(a.id)}
            onChange={(e) => ed.apply(`Calamidade: ${a.id}`, (q) => { const cur = q.modules.calamidade.adapters.filter((x) => x !== a.id); return { ...q, modules: { ...q.modules, calamidade: { ...q.modules.calamidade, adapters: e.target.checked ? [...cur, a.id].sort() : cur } } }; })} />
            {a.label} <small>({a.status})</small></label>
        ))}
      </fieldset>
    </>
  );
}

function DependenciesInspector() {
  const ed = useEditor();
  const deps = ed.project.dependencies;
  const mods = new Map((ed.bridge.hello?.mods ?? []).map((m) => [m.id, m.version]));
  const upd = (i: number, d: Partial<Dependency>) => ed.apply('Dependências', (q) => ({ ...q, dependencies: q.dependencies.map((x, j) => (j === i ? { ...x, ...d } : x)) }));
  return (
    <>
      <h3>🔗 Dependências</h3>
      {effectiveDependencies(ed.project).filter((d) => !deps.some((x) => x.id === d.id)).map((d) => (
        <div key={d.id} className="dep"><div><b>{d.id}</b> <small>mod · inferida dos IDs usados</small> {ed.bridge.status === 'on' && (mods.has(d.id) ? <span className="badge good">{mods.get(d.id)}</span> : <span className="badge warn">não carregado</span>)}</div>
          <p className="hint">{d.versionRange} · {d.reason}</p></div>
      ))}
      {deps.map((d, i) => (
        <div key={d.id} className="dep">
          <div><b>{d.id}</b> <small>{d.kind}</small> {ed.bridge.status === 'on' && (mods.has(d.id) ? <span className="badge good">{mods.get(d.id)}</span> : <span className="badge warn">não carregado</span>)}</div>
          <label className="inline small">faixa<input value={d.versionRange} onChange={(e) => upd(i, { versionRange: e.target.value })} /></label>
          <label className="inline small"><input type="checkbox" checked={d.required} disabled={d.kind !== 'mod'} onChange={(e) => upd(i, { required: e.target.checked })} /> obrigatória</label>
          {d.reason && <p className="hint">{d.reason}</p>}
        </div>
      ))}
    </>
  );
}

function ResourceInspector({ path }: { path: string }) {
  const ed = useEditor();
  const v = ed.project.resources[path];
  if (v === undefined) return <p className="hint">Recurso removido.</p>;
  return (
    <>
      <h3>🧾 JSON importado</h3>
      <p className="path">{path}</p>
      <p className="hint">Preservado verbatim. Se o preset gerar o mesmo caminho, os campos conhecidos são atualizados e os desconhecidos mantidos.</p>
      <pre className="json">{JSON.stringify(v, null, 2).slice(0, 20000)}</pre>
      <button className="danger" onClick={() => { ed.select({ kind: 'project' }); ed.apply(`Remover ${path}`, (q) => { const r = { ...q.resources }; delete r[path]; return { ...q, resources: r }; }); }}>Remover do projeto</button>
    </>
  );
}

function AssetInspector({ path }: { path: string }) {
  const ed = useEditor();
  const a = ed.project.assets.find((x) => x.path === path);
  if (!a) return <p className="hint">Asset removido.</p>;
  const registered = a.blockId && ed.bridge.blocks.has(a.blockId);
  return (
    <>
      <h3>🖼 Asset</h3>
      <p className="path">{a.path}</p>
      <div className="kv small">
        <div><b>Tipo</b> {a.kind} · <b>Origem</b> {a.origin}{a.modId ? ` (${a.modId})` : ''}</div>
        <div><b>Arquivo</b> {a.source} · {a.size} B</div>
        <div><b>sha256</b> <code>{a.sha256.slice(0, 16)}…</code></div>
        <div>{a.origin === 'vanilla-installation' || a.origin === 'mod-jar' ? '⚠ Só referência local: nunca incluído em exportações.' : 'Exportável no Full Project.'}</div>
      </div>
      <label className="inline">Bloco associado
        <input list="dl-blocks" value={a.blockId ?? ''} onChange={(e) => ed.apply(`Asset: bloco ${path}`, (q) => ({ ...q, assets: q.assets.map((x) => (x.path === path ? { ...x, blockId: e.target.value || undefined } : x)) }))} />
      </label>
      {a.blockId && <p className="hint">{ed.bridge.status !== 'on' ? 'Conecte o Bridge para saber se o bloco existe.' : registered ? '✓ Bloco registrado no Minecraft conectado.' : '⚠ Apenas visual: bloco não registrado no Minecraft conectado.'}</p>}
    </>
  );
}
