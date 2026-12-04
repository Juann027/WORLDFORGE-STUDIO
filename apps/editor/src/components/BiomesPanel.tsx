import { Fragment, useState } from 'react';
import { BIOME_FIELDS, addBiome, biomeIdOfPath, biomePath, colorToHex, getPath, hexToColor, isTerrainDimension, projectBiomes, setPath, validateBiome, type TerrainDimension } from '@worldforge/project-core';
import { CLIMATE_NOISE_AXES, CLIMATE_PARAMS, TERRAIN_PRESETS, isValidRL, type AdvancedClimate, type ClimateBiome, type ClimateIntervals, type TerrainParams } from '@worldforge/worldgen';
import { useEditor } from '../state/context';
import { BiomeStatus, biomeOptions } from './Inspector';
import { BiomeGeneration } from './BiomeGeneration';

/** Aba Biomes: biomas do projeto (JSON 1.21.1 editado campo a campo) e distribuição dos biomas no terreno de cada dimensão. */
export function BiomesPanel() {
  const ed = useEditor();
  const biomes = projectBiomes(ed.project);
  const [sel, setSel] = useState<string | null>(null);
  const cur = biomes.find((b) => b.id === sel) ?? biomes[0];
  const ns = ed.project.meta.namespace;

  const create = (from?: { id: string; json: unknown }) => {
    const id = prompt('ID do bioma', from ? `${ns}:${from.id.split(':')[1]}_copia` : `${ns}:novo_bioma`);
    if (!id) return;
    try { const next = addBiome(ed.project, id, from?.json); ed.apply(from ? `Duplicar bioma ${from.id} → ${id}` : `Novo bioma ${id}`, () => next); setSel(id); }
    catch (e) { ed.notify(String((e as Error).message), 'error'); }
  };
  const importJson = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json'; inp.multiple = true;
    inp.onchange = async () => {
      let q = ed.project; const ids: string[] = [];
      for (const f of Array.from(inp.files ?? [])) {
        const id = prompt(`ID do bioma para ${f.name}`, `${ns}:${f.name.replace(/\.json$/i, '').toLowerCase().replace(/[^a-z0-9_.-]/g, '_')}`);
        if (!id || !isValidRL(id)) continue;
        try { const json = JSON.parse(await f.text()); q = { ...q, resources: { ...q.resources, [biomePath(id)]: json } }; ids.push(id); }
        catch { ed.notify(`${f.name}: JSON inválido`, 'error'); }
      }
      if (ids.length) { ed.apply(`Importar biomas ${ids.join(', ')}`, () => q); setSel(ids[0]); }
    };
    inp.click();
  };

  return (
    <div className="module-panel">
      <h2>Biomes <small>biomas do projeto · distribuição no terreno</small></h2>
      <div className="row">
        <button onClick={() => create()}>＋ Novo</button>
        <button disabled={!cur} onClick={() => cur && create(cur)}>Duplicar</button>
        <button onClick={importJson} title="JSON de bioma 1.21.1 (data/<ns>/worldgen/biome). Datapacks/JARs/pastas inteiras: Importar na paleta.">⤓ Importar JSON</button>
        {cur && <button className="danger" onClick={() => { ed.apply(`Remover bioma ${cur.id}`, (q) => { const r = { ...q.resources }; delete r[cur.path]; return { ...q, resources: r }; }); setSel(null); }}>Remover</button>}
      </div>
      <div className="biome-layout">
        <div className="biome-list">
          {biomes.length === 0 && <p className="hint">Nenhum bioma no projeto. Crie um, ou importe um datapack/mod para editar os dele.</p>}
          {biomes.map((b) => (
            <div key={b.id} className={`node ${cur?.id === b.id ? 'sel' : ''}`} onClick={() => setSel(b.id)}>
              <span className="swatch" style={{ background: colorToHex(getPath(b.json, ['effects', 'grass_color'])) || colorToHex(getPath(b.json, ['effects', 'sky_color'])) }} />{b.id}
              {ed.project.resourceOrigins?.[b.path] && <small> · {ed.project.resourceOrigins[b.path].modId ?? 'mod'}</small>}
            </div>
          ))}
        </div>
        {cur && <BiomeEditor path={cur.path} />}
      </div>
      <h3>Distribuição no terreno</h3>
      {ed.project.dimensions.filter(isTerrainDimension).map((d) => <BiomeDistribution key={d.id} dim={d as TerrainDimension} />)}
      {ed.project.dimensions.some((d) => !isTerrainDimension(d)) && <p className="hint">Dimensões importadas: biomas editáveis no Inspector da dimensão (biome_source preservado).</p>}
      <h3>Biomas registrados no Minecraft conectado ({ed.bridge.biomes.length})</h3>
      <p className="hint">Biomas vanilla e de mods mantêm suas features e spawns; escolha-os pelo ID. Para editar um, importe o datapack/mod que o define.</p>
      <div className="mods">{ed.bridge.biomes.map((b) => <code key={b}>{b}</code>)}</div>
    </div>
  );
}

function BiomeEditor({ path }: { path: string }) {
  const ed = useEditor();
  const json = ed.project.resources[path] as Record<string, unknown>;
  const id = biomeIdOfPath(path)!;
  const put = (key: string[], v: unknown) => ed.apply(`${id}: ${key.join('.')}`, (q) => ({ ...q, resources: { ...q.resources, [path]: setPath(q.resources[path], key, v) } }));
  const issues = validateBiome(path, json);
  return (
    <div className="biome-editor">
      <h3>{id}</h3>
      {issues.map((i) => <p key={i.path} className="err small">{i.path.split('.').slice(-1)}: {i.message}</p>)}
      {BIOME_FIELDS.map((f) => {
        const v = getPath(json, f.key);
        const k = f.key.join('.');
        return (
          <label key={k} className="inline small" title={f.tip}><span className="lbl">{f.label}</span>
            {f.type === 'bool' ? <input type="checkbox" checked={!!v} onChange={(e) => put(f.key, e.target.checked)} />
              : f.type === 'number' ? <><input type="range" min={f.min} max={f.max} step={0.05} value={Number(v ?? 0)} onChange={(e) => put(f.key, Number(e.target.value))} /><input type="number" step={0.05} value={Number(v ?? 0)} onChange={(e) => put(f.key, Number(e.target.value))} /></>
              : f.type === 'string' ? <><input value={String(v ?? '')} placeholder="—" onChange={(e) => put(f.key, e.target.value || undefined)} />{f.optional && v !== undefined && <button className="icon tiny" title="Remover" onClick={() => put(f.key, undefined)}>✕</button>}</>
              : f.type === 'int' ? <input type="number" step={1} min={f.min} max={f.max} value={v === undefined ? '' : Number(v)} placeholder="—" onChange={(e) => put(f.key, e.target.value === '' ? undefined : Math.round(Number(e.target.value)))} />
              : f.type === 'enum' ? <select value={String(v ?? '')} onChange={(e) => put(f.key, e.target.value || undefined)}>{f.optional && <option value="">—</option>}{f.options!.map((o) => <option key={o} value={o}>{o}</option>)}</select>
              : <>
                <input type="color" value={colorToHex(v) || '#7fb238'} onChange={(e) => put(f.key, hexToColor(e.target.value))} />
                {f.optional && v !== undefined && <button className="icon tiny" title="Remover (usar cor calculada)" onClick={() => put(f.key, undefined)}>✕</button>}
                {f.optional && v === undefined && <small>automática</small>}
              </>}
          </label>
        );
      })}
      <BiomeGeneration path={path} />
      {Object.keys(json).filter((k) => !['temperature', 'downfall', 'has_precipitation', 'temperature_modifier', 'effects', 'features', 'spawners', 'spawn_costs', 'carvers'].includes(k)).length > 0 && <p className="hint">Campos extras preservados: {Object.keys(json).filter((k) => !['temperature', 'downfall', 'has_precipitation', 'temperature_modifier', 'effects', 'features', 'spawners', 'spawn_costs', 'carvers'].includes(k)).join(', ')} (JSON avançado: Worldgen › Recursos nativos).</p>}
    </div>
  );
}

/** Associação bioma ↔ terreno: zonas (oceano/transição/terra) por continentalidade e biomas extras por ponto climático. */
function BiomeDistribution({ dim }: { dim: TerrainDimension }) {
  const ed = useEditor();
  const p = dim.preset.params;
  const info = TERRAIN_PRESETS[dim.preset.type];
  const setP = (label: string, patch: Partial<TerrainParams>) => ed.apply(`${dim.id}: ${label}`, (q) => ({ ...q, dimensions: q.dimensions.map((x) => (x.id === dim.id && isTerrainDimension(x) ? { ...x, preset: { ...x.preset, params: { ...x.preset.params, ...patch } } } : x)) }));
  const setExtra = (i: number, patch: Partial<ClimateBiome> | null) => setP('biomas extras', { extraBiomes: patch === null ? p.extraBiomes.filter((_, j) => j !== i) : p.extraBiomes.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const opts = biomeOptions(ed);
  return (
    <fieldset className="biome-dist"><legend>{dim.id} <small>{info.label}</small></legend>
      <datalist id="dl-biomes-all">{opts.map((b) => <option key={b} value={b} />)}</datalist>
      {info.hasOcean && <label className="inline small"><span className="lbl">Oceano (abaixo do limiar)</span><input list="dl-biomes-all" value={p.oceanBiome} onChange={(e) => setP('oceanBiome', { oceanBiome: e.target.value })} /><BiomeStatus id={p.oceanBiome} /></label>}
      {info.hasOcean && <label className="inline small" title="Bioma na faixa de continentalidade ao redor do limiar (litoral). Vazio = transição direta."><span className="lbl">Transição</span>
        <input list="dl-biomes-all" placeholder="(nenhuma)" value={p.transitionBiome} onChange={(e) => setP('transitionBiome', { transitionBiome: e.target.value })} />
        {p.transitionBiome && <><input type="number" step={0.01} min={0} max={0.5} value={p.transitionWidth} onChange={(e) => setP('transitionWidth', { transitionWidth: Number(e.target.value) })} title="Largura em unidades de ruído" /><BiomeStatus id={p.transitionBiome} /></>}
      </label>}
      <label className="inline small"><span className="lbl">Terra (centro climático)</span><input list="dl-biomes-all" value={p.islandBiome} onChange={(e) => setP('islandBiome', { islandBiome: e.target.value })} /><BiomeStatus id={p.islandBiome} /></label>
      <table className="tbl small"><thead><tr><th>Bioma extra</th><th>Zona</th><th title="-1 frio … 1 quente">Temperatura</th><th title="-1 seco … 1 úmido">Umidade</th>{p.climate.enabled && <th title="Faixas explícitas do multi_noise (substituem o ponto climático)">Faixas</th>}<th /></tr></thead><tbody>
        {p.extraBiomes.map((b, i) => (<Fragment key={i}>
          <tr>
            <td><input list="dl-biomes-all" value={b.biome} onChange={(e) => setExtra(i, { biome: e.target.value })} /> <BiomeStatus id={b.biome} /></td>
            <td><select value={b.zone} disabled={!info.hasOcean} onChange={(e) => setExtra(i, { zone: e.target.value as ClimateBiome['zone'] })}><option value="land">terra</option>{info.hasOcean && <option value="ocean">oceano</option>}</select></td>
            <td><input type="range" min={-1} max={1} step={0.05} value={b.temperature} onChange={(e) => setExtra(i, { temperature: Number(e.target.value) })} /> {b.temperature.toFixed(2)}</td>
            <td><input type="range" min={-1} max={1} step={0.05} value={b.humidity} onChange={(e) => setExtra(i, { humidity: Number(e.target.value) })} /> {b.humidity.toFixed(2)}</td>
            {p.climate.enabled && <td><input type="checkbox" checked={!!b.intervals} onChange={(e) => setExtra(i, { intervals: e.target.checked ? { erosion: [-1, 1] } : undefined })} /></td>}
            <td><button className="icon tiny" onClick={() => setExtra(i, null)}>✕</button></td>
          </tr>
          {p.climate.enabled && b.intervals && <tr><td colSpan={6}><IntervalsEditor iv={b.intervals} set={(intervals) => setExtra(i, { intervals })} /></td></tr>}
        </Fragment>))}
      </tbody></table>
      <div className="row">
        <button onClick={() => setP('biomas extras', { extraBiomes: [...p.extraBiomes, { biome: [...opts, 'minecraft:desert', 'minecraft:snowy_plains'].find((o) => o !== p.islandBiome && !p.extraBiomes.some((b) => b.biome === o))!, zone: 'land', temperature: 0.5, humidity: 0.5 }] })}>＋ Bioma por clima</button>
        {p.extraBiomes.length > 0 && <label className="inline small" title="Tamanho das regiões climáticas (blocos). Maior = regiões maiores e transições mais suaves.">Escala climática<input type="number" step={64} value={p.climateScale} onChange={(e) => setP('climateScale', { climateScale: Number(e.target.value) })} /></label>}
      </div>
      {p.extraBiomes.length > 0 && !p.climate.enabled && <ClimateGrid p={p} />}
      <ClimateEditor c={p.climate} set={(climate) => setP('clima avançado', { climate })} />
      <p className="hint">Cada coluna escolhe o bioma mais próximo no clima (temperatura × umidade) da sua zona. Veja no Viewport → modo Bioma.</p>
    </fieldset>
  );
}

/** Mapa climático 6×6 da zona de terra (o mesmo particionamento exportado no multi_noise). */
function ClimateGrid({ p }: { p: TerrainParams }) {
  const cands = [{ biome: p.islandBiome, temperature: 0, humidity: 0 }, ...p.extraBiomes.filter((b) => b.zone === 'land')];
  const color = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return `hsl(${h % 360} 45% 55%)`; };
  const cells: string[] = [];
  for (let j = 5; j >= 0; j--) for (let i = 0; i < 6; i++) {
    const t = -1 + (i + 0.5) / 3, h = -1 + (j + 0.5) / 3;
    let best = cands[0], bd = Infinity;
    for (const c of cands) { const d = (c.temperature - t) ** 2 + (c.humidity - h) ** 2; if (d < bd) { bd = d; best = c; } }
    cells.push(best.biome);
  }
  return (
    <div className="climate-grid" title="Eixo x: temperatura (frio → quente); eixo y: umidade (seco embaixo)">
      {cells.map((b, i) => <span key={i} style={{ background: color(b) }} title={b} />)}
    </div>
  );
}

/** Clima avançado (0.8.3): escalas/contraste/deslocamento independentes por eixo do noise_router. */
function ClimateEditor({ c, set }: { c: AdvancedClimate; set: (c: AdvancedClimate) => void }) {
  const LBL = { temperature: 'Temperatura', humidity: 'Umidade', erosion: 'Erosão (climática)', weirdness: 'Weirdness' } as const;
  return (
    <div>
      <label className="inline small" title="Liga ruídos próprios de temperatura, umidade, erosão e weirdness no noise_router; continentalidade = relevo-base; depth = profundidade. Desligado = saída legada."><input type="checkbox" checked={c.enabled} onChange={(e) => set({ ...c, enabled: e.target.checked })} /> Clima avançado</label>
      {c.enabled && <table className="tbl small"><thead><tr><th>Eixo</th><th title="Tamanho das regiões (blocos)">Escala</th><th title="Contraste 0..4">Amplitude</th><th title="-1..1">Deslocamento</th></tr></thead><tbody>
        {CLIMATE_NOISE_AXES.map((a) => (
          <tr key={a}><td>{LBL[a]}</td>
            {(['scale', 'amplitude', 'shift'] as const).map((k) => <td key={k}><input type="number" style={{ width: '5em' }} step={k === 'scale' ? 64 : 0.05} value={c[a][k]} onChange={(e) => set({ ...c, [a]: { ...c[a], [k]: Number(e.target.value) } })} /></td>)}
          </tr>
        ))}
      </tbody></table>}
      {c.enabled && <p className="hint">Parâmetros climáticos do multi_noise — não são erosão física nem simulação hidráulica. Biomas sem faixas usam a partição temperatura×umidade; Viewport → modos de clima mostram os mapas aproximados.</p>}
    </div>
  );
}

function IntervalsEditor({ iv, set }: { iv: ClimateIntervals; set: (iv: ClimateIntervals) => void }) {
  return (
    <div className="row small">
      {CLIMATE_PARAMS.map((k) => {
        const v = iv[k];
        return (
          <label key={k} className="inline" title={k === 'continentalness' ? 'Ausente = zona do bioma' : k === 'depth' ? 'Ausente = superfície (depth/128 abaixo dela)' : 'Ausente = qualquer valor'}>
            <input type="checkbox" checked={!!v} onChange={(e) => { const n = { ...iv }; if (e.target.checked) n[k] = [-1, 1]; else delete n[k]; set(n); }} />{k}
            {v && <>{[0, 1].map((j) => <input key={j} type="number" step={0.05} style={{ width: '4em' }} value={v[j]} onChange={(e) => { const r: [number, number] = [...v]; r[j] = Number(e.target.value); set({ ...iv, [k]: r }); }} />)}</>}
          </label>
        );
      })}
    </div>
  );
}
