import { CALAMIDADE_ADAPTERS } from '@worldforge/calamidade';
import { effectiveDependencies, validateProject, type Dependency, type Project } from '@worldforge/project-core';
import { blockIdOf, isValidBlockState, isValidRL, normalizeBlockState, OCEAN_ISLANDS_DEFAULTS, type OceanIslandsParams } from '@worldforge/worldgen';
import { useEditor } from '../state/context';

type NumField = { k: keyof OceanIslandsParams; label: string; min: number; max: number; step: number; tip: string };
const NUMS: { group: string; fields: NumField[] }[] = [
  { group: 'Altura', fields: [
    { k: 'seaLevel', label: 'Nível do mar', min: -64, max: 256, step: 1, tip: 'Altura Y da superfície da água.' },
    { k: 'minY', label: 'min_y', min: -128, max: 0, step: 16, tip: 'Y mais baixo do mundo (múltiplo de 16). Bedrock fica aqui.' },
    { k: 'height', label: 'height', min: 128, max: 512, step: 16, tip: 'Altura total construível a partir de min_y (múltiplo de 16).' },
  ] },
  { group: 'Ilhas', fields: [
    { k: 'islandScale', label: 'Escala (blocos)', min: 32, max: 1024, step: 8, tip: 'Tamanho típico das ilhas. Maior = ilhas maiores e mais espaçadas.' },
    { k: 'islandThreshold', label: 'Distribuição (limiar)', min: -0.6, max: 0.8, step: 0.01, tip: 'Quanto do ruído vira terra. Maior = menos terra (mais oceano).' },
    { k: 'islandHeight', label: 'Amplitude do relevo', min: 4, max: 160, step: 1, tip: 'Quanto as ilhas sobem acima do mar. Maior = montanhas mais altas.' },
    { k: 'oceanDepth', label: 'Profundidade do oceano', min: 4, max: 100, step: 1, tip: 'Distância do nível do mar até o fundo plano do oceano.' },
    { k: 'beachHeight', label: 'Altura da praia', min: 0, max: 8, step: 1, tip: 'Faixa acima do mar coberta pelo bloco de praia.' },
  ] },
];
const BLOCKS: { k: keyof OceanIslandsParams; label: string }[] = [
  { k: 'surfaceBlock', label: 'Superfície' }, { k: 'subsurfaceBlock', label: 'Subsuperfície' }, { k: 'stoneBlock', label: 'Subterrâneo (default_block)' },
  { k: 'beachBlock', label: 'Praia' }, { k: 'seabedBlock', label: 'Fundo do mar' }, { k: 'fluidBlock', label: 'Fluido' },
];
const BIOMES: { k: keyof OceanIslandsParams; label: string }[] = [{ k: 'oceanBiome', label: 'Bioma do oceano' }, { k: 'islandBiome', label: 'Bioma das ilhas' }];

export function Inspector() {
  const ed = useEditor();
  const s = ed.selection;
  return (
    <section className="panel grow">
      <div className="panel-head">Inspector</div>
      <div className="inspector">
        {s.kind === 'dimension' && ed.project.dimensions[s.index] ? <DimensionInspector index={s.index} />
          : s.kind === 'project' ? <ProjectInspector />
          : s.kind === 'dependencies' ? <DependenciesInspector />
          : s.kind === 'resource' ? <ResourceInspector path={s.path} />
          : s.kind === 'asset' ? <AssetInspector path={s.path} />
          : <p className="hint">Selecione um item.</p>}
      </div>
    </section>
  );
}

function IdStatus({ id, registry }: { id: string; registry: 'block' | 'biome' }) {
  const ed = useEditor();
  if (registry === 'block' ? !isValidBlockState(id) : !isValidRL(id)) return <span className="badge bad" title="ID inválido (formato mod:id ou mod:id[prop=valor])">inválido</span>;
  id = registry === 'block' ? blockIdOf(id) : id;
  if (ed.bridge.status !== 'on' || (registry === 'biome' && !ed.bridge.biomes.length)) return <span className="badge" title="Conecte o Bridge para validar contra o registry real">?</span>;
  const ok = registry === 'block' ? ed.bridge.blocks.has(id) : ed.bridge.biomes.includes(id);
  return ok ? <span className="badge good" title="Registrado no Minecraft conectado">registrado</span> : <span className="badge warn" title="Não existe no registry do Minecraft conectado">ausente</span>;
}

/** Propriedades conhecidas do bloco (registradas ao escolher no navegador de conteúdo). */
function PropsHint({ value }: { value: string }) {
  const ed = useEditor();
  const props = ed.project.contentRefs?.[blockIdOf(value)]?.properties;
  if (!props || !Object.keys(props).length) return null;
  return <span className="badge" title={Object.entries(props).map(([k, v]) => `${k}: ${v.join(' | ')}`).join('\n')}>props</span>;
}

function DimensionInspector({ index }: { index: number }) {
  const ed = useEditor();
  const d = ed.project.dimensions[index];
  const p = d.preset.params;
  const issues = validateProject(ed.project).filter((i) => i.path.startsWith(`dimensions[${index}]`));
  const set = <K extends keyof OceanIslandsParams>(k: K, v: OceanIslandsParams[K], label = `${d.id}: ${String(k)}`) =>
    p[k] !== v && ed.apply(label, (q) => ({ ...q, dimensions: q.dimensions.map((x, i) => (i === index ? { ...x, preset: { ...x.preset, params: { ...x.preset.params, [k]: v } } } : x)) }));
  const knownBlocks = [...new Set([...ed.bridge.blocks, ...ed.project.assets.map((a) => a.blockId).filter(Boolean) as string[]])];
  return (
    <>
      <h3>🏝 {d.id}</h3>
      <p className="hint">Preset <code>{d.preset.type}</code> v{d.preset.version}</p>
      {issues.map((i) => <p key={i.path} className="err small">{i.path.split('.').pop()}: {i.message}</p>)}
      <fieldset><legend>Geral</legend>
        <label className="inline" title="Seed: define o ruído das ilhas. No 1.21.1 é a seed do mundo — o Preview in Minecraft cria o mundo com ela.">Seed
          <input value={p.seed} onChange={(e) => set('seed', e.target.value.trim())} />
          <button className="icon" title="Seed aleatória" onClick={() => set('seed', String(Math.floor(Math.random() * 2 ** 31) * (Math.random() < 0.5 ? -1 : 1)), 'Seed aleatória')}>🎲</button>
        </label>
        <p className="hint">1.21.1 usa a seed do mundo: esta seed vale para o preview e é a recomendada no mundo de teste.</p>
      </fieldset>
      {NUMS.map((g) => (
        <fieldset key={g.group}><legend>{g.group}</legend>
          {g.fields.map((f) => (
            <label key={f.k} className="slider" title={f.tip}>
              <span>{f.label}</span>
              <input type="range" min={f.min} max={f.max} step={f.step} value={p[f.k] as number} onChange={(e) => set(f.k, Number(e.target.value) as never)} />
              <input type="number" step={f.step} value={p[f.k] as number} onChange={(e) => set(f.k, Number(e.target.value) as never)} />
            </label>
          ))}
          {g.group === 'Ilhas' && <label className="slider" title="Quantos blocos de subsuperfície ficam sob a superfície antes da pedra."><span>Camadas de subsuperfície</span><input type="range" min={0} max={8} value={p.subsurfaceDepth} onChange={(e) => set('subsurfaceDepth', Number(e.target.value))} /><input type="number" value={p.subsurfaceDepth} onChange={(e) => set('subsurfaceDepth', Number(e.target.value))} /></label>}
        </fieldset>
      ))}
      <fieldset><legend>Blocos</legend>
        <datalist id="dl-blocks">{knownBlocks.slice(0, 3000).map((b) => <option key={b} value={b} />)}</datalist>
        {BLOCKS.map((f) => (
          <label key={f.k} className={`inline ${ed.activeBlockField === f.k ? 'active' : ''}`}>
            <span className="lbl">{f.label}</span>
            <input list="dl-blocks" value={p[f.k] as string} onFocus={() => ed.setActiveBlockField(f.k)}
              onChange={(e) => set(f.k, e.target.value as never)} onBlur={(e) => { try { set(f.k, normalizeBlockState(e.target.value) as never); } catch { /* fica inválido e sinalizado */ } }} />
            <IdStatus id={p[f.k] as string} registry="block" />
            <PropsHint value={p[f.k] as string} />
          </label>
        ))}
        <p className="hint">Clique num campo e depois num item da paleta (aba Conteúdo: blocos de qualquer mod). Propriedades: <code>mod:id[prop=valor]</code>.</p>
      </fieldset>
      <fieldset><legend>Biomas</legend>
        <datalist id="dl-biomes">{ed.bridge.biomes.map((b) => <option key={b} value={b} />)}</datalist>
        {BIOMES.map((f) => (
          <label key={f.k} className="inline"><span className="lbl">{f.label}</span>
            <input list="dl-biomes" value={p[f.k] as string} onChange={(e) => set(f.k, e.target.value as never)} />
            <IdStatus id={p[f.k] as string} registry="biome" />
          </label>
        ))}
      </fieldset>
      <div className="row">
        <button onClick={() => ed.apply(`${d.id}: restaurar padrões`, (q) => ({ ...q, dimensions: q.dimensions.map((x, i) => (i === index ? { ...x, preset: { ...x.preset, params: { ...OCEAN_ISLANDS_DEFAULTS } } } : x)) }))}>Restaurar padrões</button>
        {ed.project.dimensions.length > 1 && <button className="danger" onClick={() => { ed.select({ kind: 'project' }); ed.apply(`Remover ${d.id}`, (q) => ({ ...q, dimensions: q.dimensions.filter((_, i) => i !== index) })); }}>Remover dimensão</button>}
      </div>
    </>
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
      <fieldset><legend>Calamidade (adaptadores reservados)</legend>
        <label className="inline"><input type="checkbox" checked={ed.project.modules.calamidade.enabled} onChange={(e) => ed.apply('Calamidade: habilitar', (q) => ({ ...q, modules: { ...q.modules, calamidade: { ...q.modules.calamidade, enabled: e.target.checked } } }))} /> Projeto pretende usar o Calamidade</label>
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
