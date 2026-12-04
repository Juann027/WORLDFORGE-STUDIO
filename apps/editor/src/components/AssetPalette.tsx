import { useEffect, useMemo, useState } from 'react';
import { CONTENT_KINDS, importEntries, isTerrainDimension, setOreField, setStructureField, setVegetationField, setSpawnField, type ContentKind, type ContentRef, type ImportEntry } from '@worldforge/project-core';
import type { ContentItem, ContentPage } from '../lib/bridge';
import { useEditor } from '../state/context';
import { averageColor, gunzip, readArchive } from '../lib/files';
import { summarizeStructureNbt } from '@worldforge/worldgen';
import { workspace, type CatalogInfo } from '../lib/workspace';
import { blockColor } from '../lib/colors';

export function AssetPalette() {
  const ed = useEditor();
  const [filter, setFilter] = useState('');
  const [tab, setTab] = useState<'assets' | 'registry' | 'content'>('assets');
  const textures = ed.project.assets.filter((a) => a.kind === 'texture' && a.blockId);
  const ns = ed.project.meta.namespace;

  /** Pasta de datapack ou de código-fonte de mod (src/main/resources): só .json/.png/.mcmeta/mods.toml são lidos. */
  const doImportFolder = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; (inp as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true;
    inp.onchange = async () => {
      const files = Array.from(inp.files ?? []);
      const wanted = (p: string) => /\.(json|png|mcmeta)$/.test(p) || /META-INF\/(neoforge\.)?mods\.toml$/.test(p);
      const entries: ImportEntry[] = [];
      for (const f of files) { const rel = (f as File & { webkitRelativePath: string }).webkitRelativePath || f.name; entries.push({ path: rel, bytes: wanted(rel) ? new Uint8Array(await f.arrayBuffer()) : new Uint8Array([0]) }); }
      if (!entries.length) return;
      const name = entries[0].path.split('/')[0];
      const r = importEntries(ed.project, entries, name, 'folder');
      ed.addBinaries(r.binaries);
      ed.apply(`Importar pasta ${name}`, () => r.project);
      ed.notify(`${name}: ${r.resources} JSON (${r.worldgen} de worldgen), ${r.dimensions.length} dimensões importadas${r.warnings.length ? ' · ' + r.warnings[0] : ''}`);
    };
    inp.click();
  };

  const doImport = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.multiple = true; inp.accept = '.png,.json,.zip,.jar,.nbt,.schem,.bbmodel';
    inp.onchange = async () => {
      let project = ed.project;
      const allBins: Record<string, Uint8Array> = {};
      const msgs: string[] = [];
      for (const f of Array.from(inp.files ?? [])) {
        const name = f.name.toLowerCase();
        let entries: ImportEntry[], hint: 'file' | 'zip' | 'jar';
        if (name.endsWith('.zip') || name.endsWith('.jar')) { entries = await readArchive(f); hint = name.endsWith('.jar') ? 'jar' : 'zip'; }
        else {
          const base = name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_.-]/g, '_');
          const def = name.endsWith('.png') ? `assets/${ns}/textures/block/${base}.png` : name.endsWith('.json') ? `data/${ns}/worldgen/${base}.json` : `data/${ns}/structure/${base}${name.slice(name.lastIndexOf('.'))}`;
          const path = prompt(`Caminho lógico de ${f.name}`, def);
          if (!path) continue;
          entries = [{ path, bytes: new Uint8Array(await f.arrayBuffer()) }]; hint = 'file';
        }
        const r = importEntries(project, entries, f.name, hint);
        for (const [path, bytes] of Object.entries(r.binaries)) {
          if (path.endsWith('.nbt')) {
            // Structure NBT: só o resumo (dimensões/materiais) vai ao projeto; os bytes ficam intactos.
            try { const structure = summarizeStructureNbt(await gunzip(bytes)); r.project.assets = r.project.assets.map((a) => (a.path === path ? { ...a, structure } : a)); }
            catch (e) { r.warnings.push(`${path}: NBT ilegível (${(e as Error).message})`); }
          } else {
            const color = await averageColor(bytes);
            if (color) r.project.assets = r.project.assets.map((a) => (a.path === path ? { ...a, color } : a));
          }
          allBins[path] = bytes;
          if (ed.workspaceOk) await workspace.putAsset(project.meta.id, path, bytes).catch(() => undefined);
        }
        project = r.project;
        msgs.push(`${f.name}: ${r.added} assets, ${r.resources} JSON editáveis (${r.worldgen} worldgen, ${r.dimensions.length} dimensões), ${r.ignored.length} ignorados (código/binários não executados)${r.warnings.length ? ' · ' + r.warnings[0] : ''}`);
      }
      ed.addBinaries(allBins);
      ed.apply('Importar assets', () => project);
      if (msgs.length) ed.notify(msgs.join(' | '));
    };
    inp.click();
  };

  /** Atribui ao campo ativo; `ref` (navegador de conteúdo) guarda mod/versão/propriedades no mesmo passo do histórico. */
  const pick = (blockId: string, ref?: ContentRef) => {
    // Campos da aba Ores ("ore:<id>:…"): independem da seleção da hierarquia.
    if (ed.activeBlockField?.startsWith('ore:')) {
      const field = ed.activeBlockField;
      return ed.apply(`Ores: ${field} = ${blockId}`, (q) => ({ ...setOreField(q, field, blockId), ...(ref ? { ...(typeof ref.catalog === 'string' ? {meta: {...q.meta, contentCatalog: ref.catalog}} : {}), contentRefs: { ...q.contentRefs, [blockId.replace(/^#/, '')]: ref } } : {}) }));
    }
    // Aba Mob Spawns ("spawn:<id>:entity|biome").
    if (ed.activeBlockField?.startsWith('spawn:')) {
      const field = ed.activeBlockField;
      return ed.apply(`Mob Spawns: ${field} = ${blockId}`, (q) => ({ ...setSpawnField(q, field, blockId), ...(ref ? { ...(typeof ref.catalog === 'string' ? {meta: {...q.meta, contentCatalog: ref.catalog}} : {}), contentRefs: { ...q.contentRefs, [blockId]: ref } } : {}) }));
    }
    // Aba Vegetation ("veg:<id>:…").
    if (ed.activeBlockField?.startsWith('veg:')) {
      const field = ed.activeBlockField;
      return ed.apply(`Vegetation: ${field} = ${blockId}`, (q) => ({ ...setVegetationField(q, field, blockId), ...(ref ? { ...(typeof ref.catalog === 'string' ? {meta: {...q.meta, contentCatalog: ref.catalog}} : {}), contentRefs: { ...q.contentRefs, [blockId.replace(/^#/, '')]: ref } } : {}) }));
    }
    // Aba Structures ("structure:<id>:…" / "set:<id>:add").
    if (ed.activeBlockField?.startsWith('structure:') || ed.activeBlockField?.startsWith('set:')) {
      const field = ed.activeBlockField;
      return ed.apply(`Structures: ${field} = ${blockId}`, (q) => ({ ...setStructureField(q, field, blockId), ...(ref ? { ...(typeof ref.catalog === 'string' ? {meta: {...q.meta, contentCatalog: ref.catalog}} : {}), contentRefs: { ...q.contentRefs, [blockId]: ref } } : {}) }));
    }
    if (!ed.activeBlockField || ed.selection.kind !== 'dimension') return ed.notify('Clique primeiro num campo de bloco no Inspector.');
    const idx = ed.selection.index, field = ed.activeBlockField;
    ed.apply(`Paleta: ${field} = ${blockId}`, (q) => ({
      ...q,
      ...(ref ? { ...(typeof ref.catalog === 'string' ? {meta: {...q.meta, contentCatalog: ref.catalog}} : {}), contentRefs: { ...q.contentRefs, [blockId]: ref } } : {}),
      dimensions: q.dimensions.map((d, i) => (i === idx && isTerrainDimension(d) ? { ...d, preset: { ...d.preset, params: field.startsWith('layer:')
        // Campo de camada personalizada: "layer:<id>" (mesma paleta/navegador de conteúdo, mesmo passo do histórico).
        // "layer:<id>" = bloco/fallback da camada; "layer:<id>:mix:<j>" = material j da mistura.
        ? { ...d.preset.params, layers: d.preset.params.layers.map((l) => {
          const [, lid, , j] = field.split(':');
          if (l.id !== lid) return l;
          return j === undefined || !l.mix ? { ...l, block: blockId } : { ...l, mix: { ...l.mix, materials: l.mix.materials.map((m, k) => (k === Number(j) ? { ...m, block: blockId } : m)) } };
        }) }
        : { ...d.preset.params, [field]: blockId } } } : d)),
    }));
  };

  const registry = useMemo(() => [...ed.bridge.blocks].filter((b) => b.includes(filter)).slice(0, 400), [ed.bridge.blocks, filter]);
  const assets = textures.filter((a) => a.path.includes(filter) || a.blockId!.includes(filter)).slice(0, 400);
  const imgUrl = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of textures) { const b = ed.binaries.get(a.path); if (b) m.set(a.path, URL.createObjectURL(new Blob([b as BlobPart], { type: 'image/png' }))); }
    return m;
  }, [textures.length, ed.binaries.size]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="panel grow">
      <div className="panel-head">Paleta de assets <button className="icon tiny" title="Importar PNG/JSON/ZIP/JAR" onClick={doImport}>⤓ Importar</button> <button className="icon tiny" title="Importar pasta de datapack ou de código-fonte de mod (src/main/resources)" onClick={doImportFolder}>📂 Pasta</button></div>
      <div className="tabs small">
        <button className={tab === 'assets' ? 'on' : ''} onClick={() => setTab('assets')}>Texturas ({textures.length})</button>
        <button className={tab === 'registry' ? 'on' : ''} onClick={() => setTab('registry')}>Blocos reais ({ed.bridge.blocks.size})</button>
        <button className={tab === 'content' ? 'on' : ''} onClick={() => setTab('content')} title="Blocos, fluidos, entidades, biomas, tags, estruturas, features e density functions de todos os mods carregados">Conteúdo</button>
      </div>
      {tab === 'content' ? <ContentBrowser pick={pick} /> : <input className="filter" placeholder="filtrar…" value={filter} onChange={(e) => setFilter(e.target.value)} />}
      <div className="palette">
        {tab === 'assets' && assets.map((a) => {
          const reg = ed.bridge.status === 'on' ? ed.bridge.blocks.has(a.blockId!) : null;
          return (
            <div key={a.path} className="swatch" title={`${a.blockId}\n${a.path}\n${reg === null ? 'Bridge desconectado' : reg ? 'registrado' : 'só visual (não registrado)'}`}
              onClick={() => pick(a.blockId!)} onDoubleClick={() => ed.select({ kind: 'asset', path: a.path })}>
              {imgUrl.get(a.path) ? <img src={imgUrl.get(a.path)} alt="" /> : <span className="chip" style={{ background: a.color ?? '#555' }} />}
              <span className={`mark ${reg === null ? '' : reg ? 'good' : 'warn'}`} />
            </div>
          );
        })}
        {tab === 'assets' && textures.length === 0 && <p className="hint">Importe PNG, ZIP de recursos ou JAR de mod (lido só como dados).</p>}
        {tab === 'registry' && registry.map((b) => (
          <div key={b} className="swatch wide" title={b} onClick={() => pick(b)}>
            <span className="chip" style={{ background: blockColor(b, ed.blockColors) }} /><span className="name">{b.replace('minecraft:', '')}</span>
          </div>
        ))}
        {tab === 'registry' && ed.bridge.status !== 'on' && <p className="hint">Conecte o Bridge para listar os blocos registrados.</p>}
      </div>
    </section>
  );
}

const KIND_LABEL: Record<ContentKind, string> = {
  block: 'Blocos', item: 'Itens', dimension: 'Dimensões', dimension_type: 'Dimension types', template_pool: 'Template pools', processor_list: 'Processor lists', noise_settings: 'Noise settings', noise: 'Noise', configured_carver: 'Configured carvers', damage_type: 'Damage types', fluid: 'Fluidos', entity: 'Entidades', biome: 'Biomas', tag: 'Tags', structure: 'Estruturas', structure_set: 'Structure sets',
  configured_feature: 'Configured features', placed_feature: 'Placed features', density_function: 'Density functions',
};
const PAGE = 100;

/** Navegador paginado de /v1/content. Representação leve: cor/cubo, caixas e dimensões — nunca modelos ou texturas de mods. */
function ContentBrowser({ pick }: { pick: (id: string, ref?: ContentRef) => void }) {
  const ed = useEditor();
  const [kind, setKind] = useState<ContentKind>('block');
  const [q, setQ] = useState('');
  const [ns, setNs] = useState('');
  const [mod, setMod] = useState('');
  const [registry, setRegistry] = useState('block');
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<ContentPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [catalogs, setCatalogs] = useState<CatalogInfo[]>([]);
  const [instances, setInstances] = useState(['default']);
  const [catalog, setCatalog] = useState('');
  const [instance, setInstance] = useState('default');
  const [newId, setNewId] = useState('default');
  const [metadataFile, setMetadataFile] = useState('');
  const [jarFiles, setJarFiles] = useState('');
  const [status, setStatus] = useState<CatalogInfo | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [tag, setTag] = useState('');
  const [property, setProperty] = useState('');
  const [value, setValue] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => { workspace.catalogs().then(r => { setCatalogs(r.catalogs); setInstances(r.instances); }).catch(() => undefined); }, [refresh]);
  useEffect(() => {
    setStatus(null);
    if (!catalog) return;
    let active = true;
    workspace.catalogStatus(catalog).then(r => { if (active) setStatus(r); }).catch(() => undefined);
    return () => { active = false; };
  }, [catalog, refresh, ed.bridge.hello, ed.bridge.client]);
  const sync = async () => {
    const id = catalog || newId;
    setSyncing(true); setError(null);
    try { await workspace.refreshCatalog(id, catalogs.find(c => c.id === id)?.instance ?? instance, metadataFile || undefined, jarFiles ? jarFiles.split(',').map(s => s.trim()).filter(Boolean) : undefined); setCatalog(id); setRefresh(n => n+1); }
    catch (e) { setError(String((e as Error).message)); }
    finally { setSyncing(false); }
  };
  const client = ed.bridge.client;
  const world = ed.bridge.hello?.server.levelName;
  useEffect(() => setOffset(0), [kind, q, ns, mod, registry, catalog, tag, property, value]);
  useEffect(() => {
    if (!client && !catalog) { setPage(null); return; }
    let live = true;
    const query = { q: q.toLowerCase(), ns, mod, offset, limit: PAGE, ...(kind === 'tag' ? { registry } : {}) };
    const t = setTimeout(() => (catalog ? workspace.searchCatalog(catalog, kind, {...query, tag, property, value}) : client!.content(kind, query))
      .then((p) => { if (live) { setPage(p); setError(null); } })
      .catch((e) => { if (live) { setPage(null); setError(String((e as Error).message)); } }), 250);
    return () => { live = false; clearTimeout(t); };
  }, [client, kind, q, ns, mod, registry, offset, world, catalog, tag, property, value, refresh]);
  const versions = new Map((ed.bridge.hello?.mods ?? []).map((m) => [m.id, m.version]));
  const refOf = (it: ContentItem, k: ContentKind): ContentRef => ({
    kind: k, mod: it.mod === 'datapack' ? it.ns : it.mod, ownership: it.mod === 'datapack' ? 'unknown' : 'namespace-match', ...(catalog ? {catalog} : {}), ...(it.registry ? {registry: it.registry} : {}), ...((it.modVersion ?? versions.get(it.mod)) && it.mod !== 'minecraft' ? { modVersion: it.modVersion ?? versions.get(it.mod) } : {}),
    ...(it.properties ? { properties: it.properties } : {}), ...(it.color ? { color: it.color } : {}), ...(it.render ? { render: it.render } : {}),
  });
  const choose = (it: ContentItem) => {
    if (kind === 'block') return pick(it.id, refOf(it, 'block'));
    if (kind === 'fluid' && it.block) return pick(it.block, refOf(it, 'fluid'));
    const text = kind === 'tag' ? `#${it.id}` : it.id;
    // Aba Ores: tags/biomas/placed_features vão direto ao campo ativo (mesmo navegador de conteúdo).
    if (ed.activeBlockField?.startsWith('ore:') && (kind === 'tag' || kind === 'biome' || kind === 'placed_feature')) return pick(text, refOf(it, kind));
    if (ed.activeBlockField?.startsWith('spawn:') && (kind === 'entity' || kind === 'biome')) return pick(it.id, { ...refOf(it, kind), ...(kind === 'entity' ? { category: it.category, width: it.width, height: it.height } : {}) });
    if (ed.activeBlockField?.startsWith('veg:') && (kind === 'tag' || kind === 'biome' || kind === 'placed_feature')) return pick(text, refOf(it, kind));
    if ((ed.activeBlockField?.startsWith('structure:') || ed.activeBlockField?.startsWith('set:')) && (kind === 'biome' || kind === 'structure')) return pick(it.id, refOf(it, kind));
    navigator.clipboard?.writeText(text).then(() => ed.notify(`${text} copiado (editores de ${KIND_LABEL[kind].toLowerCase()} ainda não disponíveis).`)).catch(() => ed.notify(text));
  };
  const nsList = Object.entries(page?.namespaces ?? {});
  return (
    <>
      <div className="content-filters">
        <select value={catalog} onChange={e => { setCatalog(e.target.value); setNs(''); setMod(''); }} title="Catálogo">
          <option value="">Bridge ao vivo</option>
          {catalogs.map(c => <option key={c.id} value={c.id}>{c.id} ({c.count})</option>)}
        </select>
        {!catalog && <><input value={newId} onChange={e => setNewId(e.target.value)} placeholder="ID do novo catálogo"/><select value={instance} onChange={e => setInstance(e.target.value)}>{instances.map(i => <option key={i}>{i}</option>)}</select></>}
        <input placeholder="metadata JSON (imports/) opcional" value={metadataFile} onChange={e => setMetadataFile(e.target.value)}/>
        <input placeholder="JARs em imports/ separados por vírgula" value={jarFiles} onChange={e => setJarFiles(e.target.value)}/>
        <button disabled={syncing || !/^[a-z0-9_-]{1,64}$/.test(catalog || newId)} onClick={() => void sync()}>{syncing ? 'Sincronizando…' : 'Sincronizar catálogo'}</button>
        {status && <p className="hint small">{status.online ? 'Online' : 'Offline'} · {status.stale ? 'Desatualizado' : 'Snapshot salvo'} · {status.unavailable.length} registries indisponíveis · {new Date(status.syncedAt).toLocaleString()}</p>}
        {!catalog && !client && <p className="hint">Selecione um catálogo salvo ou conecte o Bridge.</p>}
      </div>
      <div className="content-filters">
        <select value={kind} onChange={(e) => setKind(e.target.value as ContentKind)}>{CONTENT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
        {kind === 'tag' && <select value={registry} title="Registry das tags" onChange={(e) => setRegistry(e.target.value)}>{['block', 'item', 'fluid', 'entity', 'biome', 'structure', 'configured_feature', 'placed_feature'].map((r) => <option key={r}>{r}</option>)}</select>}
        <input placeholder="buscar nome…" value={q} onChange={(e) => setQ(e.target.value)} />
        {catalog && <><input placeholder="tag" value={tag} onChange={e => setTag(e.target.value)}/><input placeholder="propriedade" value={property} onChange={e => setProperty(e.target.value)}/><input placeholder="valor" value={value} onChange={e => setValue(e.target.value)}/></>}
        <select value={ns} title="Namespace" onChange={(e) => setNs(e.target.value)}><option value="">todos namespaces</option>{nsList.map(([n, f]) => <option key={n} value={n}>{n} ({f.count})</option>)}</select>
        <select value={mod} title="Mod" onChange={(e) => setMod(e.target.value)}><option value="">todos mods</option>{[...new Set(nsList.map(([, f]) => f.mod))].sort().map((m) => <option key={m} value={m}>{m}</option>)}</select>
      </div>
      {error && <p className="err small">{error}</p>}
      <div className="palette list">
        {page?.items.map((it) => (
          <div key={it.id} className="content-item" title={describe(it)} onClick={() => choose(it)}>
            <span className="chip" style={{ background: it.color ?? blockColor(it.id, ed.blockColors), borderRadius: it.render === 'complex' ? 0 : undefined, outline: it.render === 'complex' ? '1px dashed #aaa' : undefined }} />
            <span className="name">{it.semantic?.name ?? it.translation ?? it.id}{(it.semantic?.name || it.translation) && <small> {it.id}</small>}</span>
            <small>{summary(it)}</small>
          </div>
        ))}
        {page && page.total === 0 && <p className="hint">Nada encontrado.</p>}
      </div>
      {page && <div className="row small">
        <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>‹</button>
        <span>{page.total ? `${offset + 1}–${Math.min(page.total, offset + PAGE)} de ${page.total}` : '0'}</span>
        <button disabled={offset + PAGE >= page.total} onClick={() => setOffset(offset + PAGE)}>›</button>
        <span className="hint">{kind === 'block' || kind === 'fluid' ? 'clique = atribuir ao campo ativo' : 'clique = copiar ID'}</span>
      </div>}
    </>
  );
}

function summary(it: ContentItem): string {
  if (it.properties) return `${Object.keys(it.properties).length} props`;
  if (it.width !== undefined) return `${it.category} · ${it.width.toFixed(1)}×${it.height?.toFixed(1)}`;
  if (it.size !== undefined) return `${it.size} itens`;
  if (it.structures) return `${it.structures.length} estruturas`;
  return it.mod === it.ns ? '' : it.mod;
}

function describe(it: ContentItem): string {
  const lines = [it.id, `mod: ${it.mod}`];
  if (it.translation) lines.push('Tradução JAR: ' + it.translation);
  if (it.semantic) lines.push('Metadados declarados: ' + JSON.stringify(it.semantic));
  if (it.properties) for (const [k, v] of Object.entries(it.properties)) lines.push(`${k} = ${v.join(' | ')} (padrão ${it.defaults?.[k]})`);
  if (it.render) lines.push(it.render === 'cube' ? 'cubo simples (cor representativa)' : 'forma complexa: no editor vira cubo de cor; o Minecraft renderiza o modelo real');
  if (it.width !== undefined) lines.push(`placeholder ${it.width}×${it.height} blocos (modelo/animação só no Minecraft)`);
  for (const k of ['type', 'step', 'placement', 'feature', 'configuredFeature', 'block', 'temperature'] as const) if (it[k] !== undefined) lines.push(`${k}: ${it[k]}`);
  if (it.structures) lines.push(`estruturas: ${it.structures.join(', ')}`);
  if (it.values) lines.push(`valores: ${it.values.slice(0, 12).join(', ')}${(it.size ?? 0) > 12 ? ' …' : ''}`);
  return lines.join('\n');
}
