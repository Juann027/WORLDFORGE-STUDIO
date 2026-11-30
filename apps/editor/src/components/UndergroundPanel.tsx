import { useMemo, useState } from 'react';
import { addBiome, applyUndergroundPreset, biomeIdOfPath, caveDecorationsOf, isTerrainDimension, validateProject, vegetationOf, withVegetation, type Project } from '@worldforge/project-core';
import { AQUIFER_DEFAULTS, CAVE_FORMS, CAVE_SHAPES, CAVE_STEPS, CAVE_SURFACES, DEPTH_SCALE, UNDERGROUND_PRESETS, UNDERGROUND_PRESET_DATA, depthBands, newCaveGenerator, newVegetation, newVegetationId, undergroundSection,
  type CaveDecoSpec, type CaveGenerator, type TerrainParams, type UndergroundPresetKind, type VegetationDef, type Weighted } from '@worldforge/worldgen';
import { useEditor } from '../state/context';
import { biomeOptions } from './Inspector';

const SHAPE_LABEL: Record<string, string> = { cheese: 'cheese (salões)', spaghetti: 'espaguete', tunnel: 'túnel estreito', fissure: 'fissura' };
const BAND_COLORS = ['#6a8f3a', '#8a6fc0', '#c08a3a', '#3a8fb0', '#b05a6a'];
const wsText = (l: Weighted[]) => l.map((w) => (w.weight === 1 ? w.state : `${w.state}*${w.weight}`)).join(', ');
const wsParse = (t: string): Weighted[] => t.split(/,(?![^[]*\])/).map((x) => x.trim()).filter(Boolean).map((x) => { const m = /^(.*?)\*(\d+)$/.exec(x); return m ? { state: m[1].trim(), weight: Number(m[2]) } : { state: x, weight: 1 }; });

/**
 * Aba Underground: geradores de caverna combináveis, aquífero, biomas subterrâneos por profundidade (multi_noise depth)
 * e decoração de chão/teto/paredes/submersa (Vegetation kind 'cave'). Corte vertical APROXIMADO; validação definitiva no Minecraft.
 */
export function UndergroundPanel() {
  const ed = useEditor();
  const p = ed.project;
  const dims = p.dimensions.filter(isTerrainDimension).filter((d) => d.preset.type !== 'worldforge:floating_islands');
  const [dimId, setDimId] = useState<string | null>(null);
  const d = dims.find((x) => x.id === dimId) ?? dims[0];
  if (!d || !isTerrainDimension(d)) return <div className="module-panel"><h2>Underground</h2><p className="hint">Crie uma dimensão de terreno por altura (ilhas, continentes, montanhoso ou plano). Dimensões importadas não são alteradas.</p></div>;
  const pr = d.preset.params;
  const setParams = (label: string, patch: Partial<TerrainParams>) => ed.apply(`Underground: ${label}`, (q) => ({ ...q, dimensions: q.dimensions.map((x) => (x.id === d.id && isTerrainDimension(x) ? { ...x, preset: { ...x.preset, params: { ...x.preset.params, ...patch } } } : x)) }));
  const setGen = (i: number, patch: Partial<CaveGenerator>, label: string) => setParams(label, { caveGenerators: pr.caveGenerators.map((g, k) => (k === i ? { ...g, ...patch } : g)) });
  const preset = (k: UndergroundPresetKind) => { try { const r = applyUndergroundPreset(p, d.id, k); ed.apply(`Underground: preset ${k}`, () => r.project); ed.notify(`${UNDERGROUND_PRESET_DATA[k].label}: bioma ${r.biome}, geradores e decorações adicionados (editáveis).`); } catch (e) { ed.notify((e as Error).message, 'error'); } };
  const issues = validateProject(p).filter((i) => i.path.includes(`dimensions[${p.dimensions.indexOf(d)}]`) || /^modules\.vegetation/.test(i.path));
  const num = (v: number, on: (n: number) => void, step = 1, w = 64) => <input type="number" step={step} style={{ width: w }} value={v} onChange={(e) => on(step < 1 ? Number(e.target.value) : Math.round(Number(e.target.value)))} />;
  return (
    <div className="module-panel ug">
      <h2>Underground <small>density functions · aquíferos · multi_noise depth · features de caverna</small></h2>
      <div className="row">
        <label className="inline small"><span className="lbl">Dimensão</span><select value={d.id} onChange={(e) => setDimId(e.target.value)}>{dims.map((x) => <option key={x.id}>{x.id}</option>)}</select></label>
        <select value="" onChange={(e) => e.target.value && preset(e.target.value as UndergroundPresetKind)} title="Pontos de partida editáveis: bioma de caverna do projeto + geradores + decorações">
          <option value="">Preset…</option>{UNDERGROUND_PRESETS.map((k) => <option key={k} value={k}>{UNDERGROUND_PRESET_DATA[k].label}</option>)}
        </select>
      </div>
      {issues.filter((i) => i.level === 'error').slice(0, 6).map((i) => <p key={i.path + i.message} className="err small">{i.message}</p>)}
      <Section pr={pr} type={d.preset.type} />
      <div>
        <div>
          <fieldset><legend>Geradores de caverna (combinados por min no final_density)</legend>
            <label className="inline small"><input type="checkbox" checked={pr.caves} onChange={(e) => setParams('cavernas legado', { caves: e.target.checked })} /> Cavernas de ruído legado (0.4)</label>
            <div className="conn-wrap"><table className="small conn-table"><thead><tr><th /><th>Forma</th><th title="blocos">Escala</th><th title="y_scale/xz_scale">Vert.</th><th>Abertura</th><th title="2ª oitava">Intens.</th><th>Freq.</th><th>Y mín</th><th>Y máx</th><th /></tr></thead>
              <tbody>{pr.caveGenerators.map((g, i) => (
                <tr key={g.id}>
                  <td><input type="checkbox" checked={g.enabled} onChange={(e) => setGen(i, { enabled: e.target.checked }, 'gerador ativo')} /></td>
                  <td>{g.id} <small>{SHAPE_LABEL[g.shape]}</small></td>
                  <td>{num(g.scale, (n) => setGen(i, { scale: n }, 'escala'))}</td>
                  <td>{num(g.verticalStretch, (n) => setGen(i, { verticalStretch: n }, 'esticamento'), 0.05)}</td>
                  <td>{num(g.opening, (n) => setGen(i, { opening: n }, 'abertura'), 0.01)}</td>
                  <td>{num(g.roughness, (n) => setGen(i, { roughness: n }, 'intensidade'), 0.05)}</td>
                  <td>{num(g.frequency, (n) => setGen(i, { frequency: n }, 'frequência'), 0.05)}</td>
                  <td>{num(g.minY, (n) => setGen(i, { minY: n }, 'Y mín'))}</td>
                  <td>{num(g.maxY, (n) => setGen(i, { maxY: n }, 'Y máx'))}</td>
                  <td><button className="icon tiny" onClick={() => setParams('remover gerador', { caveGenerators: pr.caveGenerators.filter((_, k) => k !== i) })}>✕</button></td>
                </tr>))}</tbody></table></div>
            <select value="" onChange={(e) => e.target.value && setParams('gerador', { caveGenerators: [...pr.caveGenerators, newCaveGenerator(e.target.value as CaveGenerator['shape'], pr.caveGenerators, pr.minY + 8, pr.seaLevel - 8)] })}>
              <option value="">+ gerador…</option>{CAVE_SHAPES.map((s) => <option key={s} value={s}>{SHAPE_LABEL[s]}</option>)}
            </select>
            <p className="hint">Bedrock (min_y..min_y+8) sempre preservada. Sem Y máx abaixo da superfície, cavernas podem abrir no relevo.</p>
          </fieldset>
          <fieldset><legend>Aquífero (barrier · fluid_level_floodedness · fluid_level_spread · lava)</legend>
            <label className="inline small"><input type="checkbox" checked={pr.aquifer.enabled} onChange={(e) => setParams('aquífero', { aquifer: { ...AQUIFER_DEFAULTS, ...pr.aquifer, enabled: e.target.checked } })} /> Ativo (sem ele, toda caverna abaixo do nível do mar é alagada)</label>
            {pr.aquifer.enabled && <div className="row small">
              <label>Inundação {num(pr.aquifer.floodedness, (n) => setParams('inundação', { aquifer: { ...pr.aquifer, floodedness: n } }), 0.1)}</label>
              <label>Espalhamento {num(pr.aquifer.spread, (n) => setParams('espalhamento', { aquifer: { ...pr.aquifer, spread: n } }), 0.1)}</label>
              <label>Barreira {num(pr.aquifer.barrier, (n) => setParams('barreira', { aquifer: { ...pr.aquifer, barrier: n } }), 0.1)}</label>
              <label><input type="checkbox" checked={pr.aquifer.lava} onChange={(e) => setParams('lava', { aquifer: { ...pr.aquifer, lava: e.target.checked } })} /> lava</label>
            </div>}
          </fieldset>
          <UndergroundBiomes dimId={d.id} pr={pr} setParams={setParams} />
          <Decorations />
        </div>
      </div>
    </div>
  );
}

function UndergroundBiomes({ dimId, pr, setParams }: { dimId: string; pr: TerrainParams; setParams(label: string, patch: Partial<TerrainParams>): void }) {
  const ed = useEditor();
  const ns = ed.project.meta.namespace;
  const set = (i: number, patch: Partial<TerrainParams['undergroundBiomes'][number]>) => setParams('bioma subterrâneo', { undergroundBiomes: pr.undergroundBiomes.map((b, k) => (k === i ? { ...b, ...patch } : b)) });
  const bands = depthBands(pr.undergroundBiomes);
  return (
    <fieldset><legend>Biomas subterrâneos (depth = blocos abaixo da superfície gerada / {DEPTH_SCALE})</legend>
      <datalist id="dl-biomes-ug">{biomeOptions(ed).map((b) => <option key={b} value={b} />)}</datalist>
      {pr.undergroundBiomes.map((b, i) => (
        <div key={i} className="inline small">
          <span className="swatch" style={{ background: BAND_COLORS[bands.findIndex((x) => x.minDepth === b.minDepth) % BAND_COLORS.length] }} />
          <input list="dl-biomes-ug" value={b.biome} onChange={(e) => set(i, { biome: e.target.value })} />
          <label title="começa N blocos abaixo da superfície">prof. ≥ <input type="number" style={{ width: 56 }} value={b.minDepth} onChange={(e) => set(i, { minDepth: Math.round(Number(e.target.value)) })} /></label>
          <label title="temperatura (-1..1)">T <input type="number" step={0.1} style={{ width: 52 }} value={b.temperature} onChange={(e) => set(i, { temperature: Number(e.target.value) })} /></label>
          <label title="umidade (-1..1)">U <input type="number" step={0.1} style={{ width: 52 }} value={b.humidity} onChange={(e) => set(i, { humidity: Number(e.target.value) })} /></label>
          <button className="icon tiny" onClick={() => setParams('remover bioma subterrâneo', { undergroundBiomes: pr.undergroundBiomes.filter((_, k) => k !== i) })}>✕</button>
        </div>
      ))}
      <button onClick={() => {
        const id = prompt('Bioma (existente ou novo do projeto)', `${ns}:cave`);
        if (!id) return;
        ed.apply('Underground: bioma subterrâneo', (q: Project) => {
          const own = Object.keys(q.resources).map(biomeIdOfPath);
          const q2 = id.startsWith(`${ns}:`) && !own.includes(id) ? addBiome(q, id) : q;
          return { ...q2, dimensions: q2.dimensions.map((x) => (isTerrainDimension(x) && x.id === dimId ? { ...x, preset: { ...x.preset, params: { ...x.preset.params, undergroundBiomes: [...x.preset.params.undergroundBiomes, { biome: id, minDepth: 24, temperature: 0, humidity: 0 }] } } } : x)) };
        });
      }}>＋ Bioma subterrâneo</button>
      <p className="hint">Faixas sem lacunas: superfície até a 1ª profundidade; cada faixa vai até a próxima. Biomas na mesma faixa dividem o clima. Ores, Vegetation, Structures e Mob Spawns usam esses biomas normalmente (aba Biomes edita o JSON).</p>
    </fieldset>
  );
}

function Decorations() {
  const ed = useEditor();
  const p = ed.project, decos = caveDecorationsOf(p);
  const [sel, setSel] = useState<string | null>(null);
  const cur = decos.find((v) => v.id === sel) ?? decos[0];
  const save = (label: string, next: VegetationDef[]) => ed.apply(`Underground: ${label}`, (q) => withVegetation(q, next));
  const upd = (patch: Partial<VegetationDef>, label: string) => cur && save(label, vegetationOf(p).map((v) => (v.id === cur.id ? { ...v, ...patch } : v)));
  const updC = (patch: Partial<CaveDecoSpec>, label: string) => cur?.cave && upd({ cave: { ...cur.cave, ...patch } }, label);
  const c = cur?.cave;
  return (
    <fieldset><legend>Decoração de cavernas (configured/placed features nativas)</legend>
      <div className="row">
        <select value={cur?.id ?? ''} onChange={(e) => setSel(e.target.value)}>{decos.map((v) => <option key={v.id} value={v.id}>{v.enabled ? '' : '⏸ '}{v.name} · {v.cave?.surface}/{v.cave?.form}</option>)}</select>
        <button onClick={() => { const v = newVegetation('cave', newVegetationId(vegetationOf(p), 'cave_deco'), 'Decoração de caverna'); save('nova decoração', [...vegetationOf(p), v]); setSel(v.id); }}>＋ Regra</button>
        {cur && <button className="danger" onClick={() => save('remover decoração', vegetationOf(p).filter((v) => v.id !== cur.id))}>Remover</button>}
      </div>
      {cur && c && <div className="small">
        <label className="inline"><span className="lbl">Nome</span><input value={cur.name} onChange={(e) => upd({ name: e.target.value }, 'nome')} /> <input type="checkbox" checked={cur.enabled} onChange={(e) => upd({ enabled: e.target.checked }, 'ativa')} /> ativa</label>
        <label className="inline"><span className="lbl">Superfície</span><select value={c.surface} onChange={(e) => updC({ surface: e.target.value as CaveDecoSpec['surface'] }, 'superfície')}>{CAVE_SURFACES.map((x) => <option key={x}>{x}</option>)}</select>
          <select value={c.form} onChange={(e) => updC({ form: e.target.value as CaveDecoSpec['form'] }, 'forma')}>{CAVE_FORMS.map((x) => <option key={x}>{x}</option>)}</select>
          <select value={c.step} onChange={(e) => updC({ step: e.target.value as CaveDecoSpec['step'] }, 'etapa')}>{Object.keys(CAVE_STEPS).map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="inline"><span className="lbl">Frequência</span>count <input type="number" style={{ width: 56 }} value={cur.count} onChange={(e) => upd({ count: Math.round(Number(e.target.value)) }, 'count')} /> 1/<input type="number" style={{ width: 48 }} value={cur.rarity} onChange={(e) => upd({ rarity: Math.max(1, Math.round(Number(e.target.value))) }, 'raridade')} /> chunks</label>
        <label className="inline"><span className="lbl">Faixa Y</span><input type="number" style={{ width: 56 }} value={cur.altitude?.minY ?? 0} onChange={(e) => upd({ altitude: { minY: Math.round(Number(e.target.value)), maxY: cur.altitude?.maxY ?? 0 } }, 'Y mín')} />..<input type="number" style={{ width: 56 }} value={cur.altitude?.maxY ?? 0} onChange={(e) => upd({ altitude: { minY: cur.altitude?.minY ?? 0, maxY: Math.round(Number(e.target.value)) } }, 'Y máx')} /> · ≥ <input type="number" style={{ width: 48 }} value={c.belowSurface} onChange={(e) => updC({ belowSurface: Math.round(Number(e.target.value)) }, 'abaixo da superfície')} /> blocos sob a superfície</label>
        <label className="inline"><span className="lbl">Biomas</span><input list="dl-biomes-ug" value={cur.biomes.join(', ')} onChange={(e) => upd({ biomes: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) }, 'biomas')} /></label>
        <label className="inline" title="Blocos/#tags de apoio. Manto (vegetation_patch): a 1ª #tag = blocos substituíveis."><span className="lbl">Suporte</span><input value={cur.support.join(', ')} onChange={(e) => upd({ support: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) }, 'suporte')} /></label>
        {c.form === 'patch' && <>
          <label className="inline"><span className="lbl">Chão/teto</span><input value={wsText(c.ground)} onChange={(e) => updC({ ground: wsParse(e.target.value) }, 'materiais')} /></label>
          <label className="inline"><span className="lbl">Plantas</span><input value={wsText(c.plants)} onChange={(e) => updC({ plants: wsParse(e.target.value) }, 'plantas')} /> chance <input type="number" step={0.05} style={{ width: 56 }} value={c.plantChance} onChange={(e) => updC({ plantChance: Number(e.target.value) }, 'chance')} /></label>
          <label className="inline"><span className="lbl">Agrupamento</span>raio <input type="number" style={{ width: 48 }} value={c.radius} onChange={(e) => updC({ radius: Math.round(Number(e.target.value)) }, 'raio')} /> espessura <input type="number" style={{ width: 48 }} value={c.depth} onChange={(e) => updC({ depth: Math.round(Number(e.target.value)) }, 'espessura')} /></label>
        </>}
        {c.form === 'column' && <>
          <label className="inline"><span className="lbl">Corpo</span><input value={wsText(c.body)} onChange={(e) => updC({ body: wsParse(e.target.value) }, 'corpo')} /></label>
          <label className="inline"><span className="lbl">Ponta</span><input value={wsText(c.tip)} onChange={(e) => updC({ tip: wsParse(e.target.value) }, 'ponta')} /> {c.minLength}..<input type="number" style={{ width: 48 }} value={c.maxLength} onChange={(e) => updC({ maxLength: Math.round(Number(e.target.value)) }, 'comprimento')} /></label>
        </>}
        {c.form === 'scatter' && <label className="inline"><span className="lbl">Blocos</span><input value={wsText(c.scatter)} onChange={(e) => updC({ scatter: wsParse(e.target.value) }, 'blocos')} /> tentativas <input type="number" style={{ width: 48 }} value={c.tries} onChange={(e) => updC({ tries: Math.round(Number(e.target.value)) }, 'tentativas')} /></label>}
        {c.form === 'multiface' && <>
          <label className="inline"><span className="lbl">Bloco</span><input value={c.multiface} onChange={(e) => updC({ multiface: e.target.value }, 'multiface')} />
            {(['onFloor', 'onCeiling', 'onWall'] as const).map((k) => <label key={k}><input type="checkbox" checked={c[k]} onChange={(e) => updC({ [k]: e.target.checked }, k)} />{k === 'onFloor' ? 'chão' : k === 'onCeiling' ? 'teto' : 'paredes'}</label>)}</label>
          <label className="inline"><span className="lbl">Sobre</span><input value={c.placeOn.join(', ')} onChange={(e) => updC({ placeOn: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) }, 'apoio')} /></label>
        </>}
        {c.form === 'feature' && <label className="inline" title="configured_feature existente (ex.: minecraft:dripstone_cluster, minecraft:amethyst_geode, minecraft:rooted_azalea_tree)"><span className="lbl">Feature</span><input value={c.feature} onChange={(e) => updC({ feature: e.target.value }, 'feature')} /></label>}
        {validateProject(p).filter((i) => i.path.startsWith(`modules.vegetation.items[${vegetationOf(p).indexOf(cur)}]`)).map((i) => <p key={i.path + i.message} className={i.level === 'error' ? 'err' : 'warn'}>{i.message}</p>)}
      </div>}
      <p className="hint">Formas: patch = vegetation_patch (submerso: waterlogged_vegetation_patch) · column = block_column · scatter = random_patch+simple_block · multiface = glow_lichen/sculk_vein (paredes) · feature = configured_feature existente. Condições que exigiriam Java (luz, umidade do bloco, vizinhança arbitrária) não existem.</p>
    </fieldset>
  );
}

const CELL_COLOR = ['#6b6b6b', '#111', '#2a5aa8', '#9fc8ee', '#3a7ad8', '#222'];
/** Corte vertical XY (aprox.): cavidades, água/aquífero estimado, faixas subterrâneas coloridas. */
function Section({ pr, type }: { pr: TerrainParams; type: Parameters<typeof undergroundSection>[0] }) {
  const [z, setZ] = useState(0);
  const sec = useMemo(() => undergroundSection(type, pr, z, -256, 128, 4, 4), [type, pr, z]);
  if (!sec) return null;
  const W = 4, H = 2, rows = Math.min(sec.rows, Math.ceil((Math.max(...sec.tops, pr.seaLevel) + 16 - sec.minY) / sec.yStep));
  const cells: JSX.Element[] = [];
  for (let r = 0; r < rows; r++) for (let i = 0; i < sec.cols; i++) {
    const k = r * sec.cols + i, v = sec.cells[k], b = sec.band[k];
    const fill = v === 0 && b >= 0 ? BAND_COLORS[b % BAND_COLORS.length] : CELL_COLOR[v];
    if (v === 3) continue;
    cells.push(<rect key={k} x={i * W} y={(rows - 1 - r) * H} width={W} height={H} fill={fill} fillOpacity={v === 0 && b >= 0 ? 0.55 : 1} />);
  }
  return (
    <fieldset><legend>Corte vertical (aproximado)</legend>
      <label className="inline small">z <input type="number" step={16} style={{ width: 72 }} value={z} onChange={(e) => setZ(Math.round(Number(e.target.value)))} /> · x −256..256</label>
      <svg width={sec.cols * W} height={rows * H} style={{ background: CELL_COLOR[3] }} aria-label="corte vertical">{cells}</svg>
      <p className="hint">Cinza: rocha · colorido: faixa de bioma subterrâneo · preto: caverna · azul escuro: alagada (estimativa) · Y {pr.minY}..{pr.minY + pr.height}. Ruído próprio ≠ jogo: use Preview in Minecraft.</p>
    </fieldset>
  );
}
