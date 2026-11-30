import { useMemo, useState } from 'react';
import { applyAssemblyPreset, assemblyReach, autoAssemblePieces, biomeIdOfPath, dimensionReferencedIds, isTerrainDimension, originalConnectors, piecesOf, poolsOf, refreshNbtJigsaws, resolvePieces, structureSetsOf, structureTemplateOptions, structuresOf, validateStructures, withStructures } from '@worldforge/project-core';
import { ASSEMBLY_DEFAULTS, EMPTY, JIGSAW_MAX_DEPTH, JIGSAW_MAX_DISTANCE, JIGSAW_ORIENTATIONS, PIECE_ROLES, POOL_WEIGHT_MAX, STRUCTURE_DEFAULTS, STRUCTURE_SET_DEFAULTS, analyzeConnections, defaultSalt, frontOf, newConnector, newStructureId, pieceLocation, poolRL, previewAssembly,
  type AssemblyPresetKind, type ConnectorEdge, type JigsawConnector, type PieceDef, type PoolDef, type ResolvedPiece, type StructureDef } from '@worldforge/worldgen';
import { useEditor } from '../state/context';

type Sel = { kind: 'piece' | 'pool' | 'comp'; id: string } | null;
const ROLE_COLOR: Record<string, string> = { start: '#e0b050', building: '#c87850', room: '#8a7ad0', corridor: '#6a9ad0', path: '#a0a060', crossing: '#60b0a0', end: '#909090', decor: '#70a070' };
const EDGE_COLOR: Record<ConnectorEdge['status'], string> = { ok: '#6c6', incompatible: '#e66', missing_pool: '#e66', empty_pool: '#eb5', external: '#999', receive_only: '#666' };

/**
 * Modo Assembly da aba Structures: biblioteca de peças (NBT + conectores jigsaw), pools com pesos/fallback,
 * composições (structure jigsaw nativa) e preview APROXIMADO por caixas. Quem monta de verdade é o Minecraft.
 */
export function AssemblyPanel() {
  const ed = useEditor();
  const p = ed.project, ns = p.meta.namespace;
  const pieces = piecesOf(p), pools = poolsOf(p), comps = structuresOf(p).filter((s) => s.assembly);
  const resolved = useMemo(() => resolvePieces(p), [p]);
  const edges = useMemo(() => analyzeConnections(ns, resolved, pools), [ns, resolved, pools]);
  const reach = useMemo(() => assemblyReach(p), [p]);
  const [sel, setSel] = useState<Sel>(null);
  const save = (label: string, m: { pieces?: PieceDef[]; pools?: PoolDef[]; structures?: StructureDef[] }) => ed.apply(`Assembly: ${label}`, (q) => withStructures(q, m));
  const own = Object.keys(p.resources).map(biomeIdOfPath).filter(Boolean) as string[];
  const dimBiomes = [...new Set(p.dimensions.filter(isTerrainDimension).flatMap((d) => dimensionReferencedIds(d).biomes))].filter((b) => own.includes(b));
  const preset = (k: AssemblyPresetKind) => {
    const r = applyAssemblyPreset(p, k, dimBiomes);
    ed.addBinaries(r.binaries);
    ed.apply(`Assembly: preset ${k}`, () => r.project);
    setSel({ kind: 'comp', id: r.structureId });
  };
  const addPiece = () => {
    const opts = structureTemplateOptions(p).filter((x) => !x.id.includes(':wf_variant/'));
    const t = prompt(`Template da peça (data/<ns>/structure/*.nbt)${opts.length ? `\nImportados: ${opts.map((x) => x.id).join(', ')}` : ''}`, opts[0]?.id ?? `${ns}:piece`);
    if (!t) return;
    const id = newStructureId(pieces, t.split(':')[1]?.replace(/\//g, '_') ?? 'piece');
    save(`peça ${id}`, { pieces: [...pieces, { id, name: t.split(':')[1] ?? id, role: 'room', template: t }] });
    setSel({ kind: 'piece', id });
  };
  const addPool = () => {
    const id = prompt('Caminho do pool (ex.: town/streets) ou ResourceLocation', 'pool');
    if (!id || pools.some((x) => x.id === id)) return;
    save(`pool ${id}`, { pools: [...pools, { id, name: id, elements: [], fallback: EMPTY }] });
    setSel({ kind: 'pool', id });
  };
  const addComp = () => {
    const defs = structuresOf(p), sets = structureSetsOf(p);
    const id = newStructureId(defs, 'composition');
    const def: StructureDef = { id, name: id, template: '', ...structuredClone(STRUCTURE_DEFAULTS), biomes: dimBiomes, assembly: { ...ASSEMBLY_DEFAULTS, startPool: pools[0]?.id ?? '' } };
    save(`composição ${id}`, { structures: [...defs, def] });
    ed.apply(`Assembly: conjunto de ${id}`, (q) => withStructures(q, { sets: [...structureSetsOf(q), { id: newStructureId(sets, `${id}_set`), name: id, structures: [{ structure: id, weight: 1 }], ...STRUCTURE_SET_DEFAULTS, spacing: 32, separation: 12, salt: defaultSalt(ns, id) }] }));
    setSel({ kind: 'comp', id });
  };
  const auto = () => {
    const r = autoAssemblePieces(refreshNbtJigsaws(p, Object.fromEntries(ed.binaries)));
    if (!r.pieces.length && !r.pools.length) return ed.notify('Nada a conectar: todos os NBTs importados já são peças e todos os pools citados existem.');
    ed.apply('Assembly: auto-conectar NBTs importados', () => r.project);
    ed.notify(`Auto-conexão: ${r.pieces.length} peças, ${r.pools.length} pools (${r.pools.join(', ') || '—'}). Revise pesos, fallback e composições.`);
  };
  const cur: Sel = sel && ((sel.kind === 'piece' && pieces.some((x) => x.id === sel.id)) || (sel.kind === 'pool' && pools.some((x) => x.id === sel.id)) || (sel.kind === 'comp' && comps.some((x) => x.id === sel.id))) ? sel : comps[0] ? { kind: 'comp', id: comps[0].id } : pieces[0] ? { kind: 'piece', id: pieces[0].id } : null;
  const remove = () => {
    if (!cur) return;
    if (cur.kind === 'piece') save(`remover peça ${cur.id}`, { pieces: pieces.filter((x) => x.id !== cur.id), pools: pools.map((pl) => ({ ...pl, elements: pl.elements.filter((e) => e.piece !== cur.id) })) });
    if (cur.kind === 'pool') save(`remover pool ${cur.id}`, { pools: pools.filter((x) => x.id !== cur.id) });
    if (cur.kind === 'comp') ed.apply(`Assembly: remover ${cur.id}`, (q) => withStructures(q, { structures: structuresOf(q).filter((x) => x.id !== cur.id), sets: structureSetsOf(q).map((t) => ({ ...t, structures: t.structures.filter((e) => e.structure !== cur.id) })) }));
    setSel(null);
  };
  const badEdges = (id: string) => edges.filter((e) => e.piece === id && (e.status === 'incompatible' || e.status === 'missing_pool' || e.status === 'empty_pool')).length;
  const item = (kind: NonNullable<Sel>['kind'], id: string, label: React.ReactNode) => (
    <div key={kind + id} className={`node ${cur?.kind === kind && cur.id === id ? 'sel' : ''}`} onClick={() => setSel({ kind, id })}>{label}</div>
  );
  return (
    <>
      <div className="row">
        <select value="" onChange={(e) => e.target.value && preset(e.target.value as AssemblyPresetKind)} title="Pontos de partida editáveis (geometria placeholder em NBT do projeto)">
          <option value="">Preset…</option><option value="village">Vila / assentamento</option><option value="dungeon">Dungeon modular</option><option value="ruins">Complexo de ruínas</option>
        </select>
        <button onClick={addPiece}>＋ Peça</button><button onClick={addPool}>＋ Pool</button><button onClick={addComp}>＋ Composição</button>
        <button onClick={auto} title="Cria peças para NBTs importados (ex.: produzidos por GPT Work) e pools a partir dos conectores, sem programação">Auto-conectar NBTs importados</button>
        {cur && <button className="danger" onClick={remove}>Remover</button>}
      </div>
      <p className="hint">O Jigsaw nativo NÃO garante quantidade de peças, caminhos contínuos nem terminações: depende de pesos, colisão, profundidade (size) e max_distance. Preview = aproximação por caixas.</p>
      <div className="biome-layout">
        <div className="biome-list">
          <small className="hint">Composições</small>
          {comps.map((c) => item('comp', c.id, <>{c.enabled ? '' : '⏸ '}{c.name} <small>· {c.assembly!.startPool} · d{c.assembly!.size}</small></>))}
          <small className="hint">Pools</small>
          {pools.map((pl) => item('pool', pl.id, <>{pl.name} <small>· {pl.elements.length}</small>{!reach.pools.has(pl.id) && <span className="badge">sem uso</span>}</>))}
          <small className="hint">Biblioteca de peças</small>
          {!pieces.length && <p className="hint">Use um preset, ou importe .nbt pela paleta e clique em Auto-conectar.</p>}
          {pieces.map((pc) => { const r = resolved.find((x) => x.id === pc.id)!; const bad = badEdges(pc.id); return item('piece', pc.id, <><span className="swatch" style={{ background: ROLE_COLOR[pc.role] }} />{pc.name} <small>· {r.connectors.length} con.{pc.connectors ? ' · editada' : ''}</small>{bad > 0 && <span className="badge bad">{bad}</span>}</>); })}
        </div>
        <div className="biome-editor">
          {cur?.kind === 'piece' && <PieceEditor key={cur.id} pc={pieces.find((x) => x.id === cur.id)!} r={resolved.find((x) => x.id === cur.id)!} edges={edges} onChange={(patch, label) => save(label, { pieces: pieces.map((x) => (x.id === cur.id ? { ...x, ...patch } : x)) })} />}
          {cur?.kind === 'pool' && <PoolEditor key={cur.id} pl={pools.find((x) => x.id === cur.id)!} onChange={(patch, label) => save(label, { pools: pools.map((x) => (x.id === cur.id ? { ...x, ...patch } : x)) })} />}
          {cur?.kind === 'comp' && <CompEditor key={cur.id} s={comps.find((x) => x.id === cur.id)!} resolved={resolved} />}
          <Graph resolved={resolved} edges={edges} sel={cur} onSelect={setSel} />
        </div>
      </div>
    </>
  );
}

function Issues({ match }: { match: string }) {
  const ed = useEditor();
  return <>{validateStructures(ed.project).filter((i) => i.path.startsWith(match)).map((i) => <p key={i.path + i.message} className={i.level === 'error' ? 'err small' : 'warn small'}>{i.message}</p>)}</>;
}

function PieceEditor({ pc, r, edges, onChange }: { pc: PieceDef; r: ResolvedPiece; edges: ConnectorEdge[]; onChange(patch: Partial<PieceDef>, label: string): void }) {
  const ed = useEditor();
  const p = ed.project, ns = p.meta.namespace;
  const idx = piecesOf(p).indexOf(pc);
  const orig = originalConnectors(p, pc);
  const conns = r.connectors;
  const setConns = (c: JigsawConnector[], label: string) => onChange({ connectors: c }, `${pc.name}: ${label}`);
  const upd = (j: number, patch: Partial<JigsawConnector>) => setConns(conns.map((c, k) => (k === j ? { ...c, ...patch } : c)), 'conector');
  const poolIds = poolsOf(p).map((x) => x.id);
  return (
    <div>
      <h3>{pc.name} <small><code>{pieceLocation(ns, pc)}</code></small></h3>
      <Issues match={`modules.structures.pieces[${idx}]`} />
      <label className="inline small"><span className="lbl">Nome</span><input value={pc.name} onChange={(e) => onChange({ name: e.target.value }, 'nome da peça')} /></label>
      <label className="inline small"><span className="lbl">Papel</span><select value={pc.role} onChange={(e) => onChange({ role: e.target.value as PieceDef['role'] }, 'papel')}>{PIECE_ROLES.map((x) => <option key={x}>{x}</option>)}</select></label>
      <label className="inline small" title="NBT original (nunca alterado). Conectores editados geram data/<ns>/structure/wf_variant/<id>.nbt"><span className="lbl">Template</span><input value={pc.template} onChange={(e) => onChange({ template: e.target.value }, 'template')} /></label>
      {!p.assets.find((a) => a.path.endsWith(`/structure/${pc.template.split(':')[1]}.nbt`))?.structure && (
        <label className="inline small" title="Template externo: tamanho só para o preview"><span className="lbl">Tamanho (preview)</span>
          {[0, 1, 2].map((k) => <input key={k} type="number" min={1} style={{ width: 48 }} value={pc.size?.[k] ?? 1} onChange={(e) => { const s = [...(pc.size ?? [1, 1, 1])] as [number, number, number]; s[k] = Math.max(1, Math.round(Number(e.target.value))); onChange({ size: s }, 'tamanho'); }} />)}</label>
      )}
      <p className="hint">{pc.connectors ? `Conectores editados → variante gerada no export (original intacto).` : orig ? 'Conectores do NBT original.' : 'Conectores do NBT desconhecidos (reimporte ou use Auto-conectar para reler).'}
        {pc.connectors && <button className="tiny" onClick={() => onChange({ connectors: undefined }, `${pc.name}: restaurar conectores do NBT`)}>Restaurar NBT</button>}</p>
      <PieceBox r={r} />
      <datalist id="dl-pools">{poolIds.map((x) => <option key={x} value={x} />)}<option value={EMPTY} /></datalist>
      <div className="conn-wrap"><table className="small conn-table"><thead><tr><th>XYZ</th><th>Orientação</th><th>name</th><th>target</th><th>pool</th><th>final_state</th><th>joint</th><th title="placement / selection priority">prio</th><th /></tr></thead>
        <tbody>{conns.map((c, j) => {
          const e = edges.find((x) => x.piece === pc.id && x.index === j);
          return (
            <tr key={j} title={e ? `${e.status}${e.matches.length ? ` → ${e.matches.join(', ')}` : ''}` : ''}>
              <td>{[0, 1, 2].map((k) => <input key={k} type="number" value={c.pos[k]} onChange={(ev) => { const pos = [...c.pos] as [number, number, number]; pos[k] = Math.round(Number(ev.target.value)); upd(j, { pos }); }} />)}</td>
              <td><select value={c.orientation} onChange={(ev) => upd(j, { orientation: ev.target.value as JigsawConnector['orientation'] })}>{JIGSAW_ORIENTATIONS.map((o) => <option key={o}>{o}</option>)}</select></td>
              <td><input value={c.name} onChange={(ev) => upd(j, { name: ev.target.value })} /></td>
              <td><input value={c.target} onChange={(ev) => upd(j, { target: ev.target.value })} /></td>
              <td><input list="dl-pools" value={c.pool} onChange={(ev) => upd(j, { pool: ev.target.value })} /></td>
              <td><input value={c.finalState} onChange={(ev) => upd(j, { finalState: ev.target.value })} /></td>
              <td><select value={c.joint} onChange={(ev) => upd(j, { joint: ev.target.value as JigsawConnector['joint'] })}><option>rollable</option><option>aligned</option></select></td>
              <td><input type="number" value={c.placementPriority} onChange={(ev) => upd(j, { placementPriority: Math.round(Number(ev.target.value)) })} /><input type="number" value={c.selectionPriority} onChange={(ev) => upd(j, { selectionPriority: Math.round(Number(ev.target.value)) })} /></td>
              <td><span className="swatch" style={{ background: e ? EDGE_COLOR[e.status] : '#666' }} /><button className="icon tiny" onClick={() => setConns(conns.filter((_, k) => k !== j), 'remover conector')}>✕</button></td>
            </tr>
          );
        })}</tbody>
      </table></div>
      <button onClick={() => setConns([...conns, newConnector([0, 0, 0], 'north_up', { name: `${ns}:${pc.id}`, pool: poolIds[0] ?? EMPTY })], 'adicionar conector')}>＋ Conector</button>
      <p className="hint">Compatível = target do pai igual ao name do filho e faces opostas (horizontais giram; up↔down). joint só vale em conectores verticais.</p>
    </div>
  );
}

/** Vista superior (XZ) da caixa com marcadores de conector e seta de orientação. */
function PieceBox({ r }: { r: ResolvedPiece }) {
  const [x, , z] = r.size ?? [1, 1, 1], k = 160 / Math.max(x, z, 1), W = x * k + 20, H = z * k + 20;
  const arrow: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
  return (
    <svg width={W} height={H} aria-label="peça (vista superior)">
      <rect x={10} y={10} width={x * k} height={z * k} fill={`${ROLE_COLOR[r.role]}33`} stroke={ROLE_COLOR[r.role]} />
      {r.connectors.map((c, i) => {
        const cx = 10 + (c.pos[0] + 0.5) * k, cy = 10 + (c.pos[2] + 0.5) * k, f = frontOf(c.orientation), a = arrow[f];
        return <g key={i}><circle cx={cx} cy={cy} r={4} fill={f === 'up' ? '#6cf' : f === 'down' ? '#c6f' : '#fc6'} />{a && <line x1={cx} y1={cy} x2={cx + a[0] * 12} y2={cy + a[1] * 12} stroke="#fc6" strokeWidth={2} />}<text x={cx + 5} y={cy - 5} fontSize={9} fill="currentColor">{i + 1}{f === 'up' ? '↑' : f === 'down' ? '↓' : ''}</text></g>;
      })}
    </svg>
  );
}

function PoolEditor({ pl, onChange }: { pl: PoolDef; onChange(patch: Partial<PoolDef>, label: string): void }) {
  const ed = useEditor();
  const p = ed.project, pieces = piecesOf(p), pools = poolsOf(p);
  const idx = pools.indexOf(pl);
  const total = pl.elements.reduce((n, e) => n + e.weight, 0) || 1;
  return (
    <div>
      <h3>{pl.name} <small><code>{poolRL(p.meta.namespace, pl.id)}</code> · template_pool</small></h3>
      <Issues match={`modules.structures.pools[${idx}]`} />
      <label className="inline small"><span className="lbl">Nome</span><input value={pl.name} onChange={(e) => onChange({ name: e.target.value }, 'nome do pool')} /></label>
      <label className="inline small" title="Usado na profundidade máxima e quando nenhuma peça cabe"><span className="lbl">Fallback</span>
        <select value={pl.fallback} onChange={(e) => onChange({ fallback: e.target.value }, 'fallback')}><option value={EMPTY}>{EMPTY}</option>{pools.filter((x) => x.id !== pl.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <fieldset><legend>Elementos (peso 1..{POOL_WEIGHT_MAX})</legend>
        {pl.elements.map((e, j) => (
          <div key={j} className="inline small">
            <select value={e.piece} onChange={(ev) => onChange({ elements: pl.elements.map((x, k) => (k === j ? { ...x, piece: ev.target.value } : x)) }, 'peça')}><option value={EMPTY}>(vazio)</option>{pieces.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            <input type="number" min={1} max={POOL_WEIGHT_MAX} style={{ width: 56 }} value={e.weight} onChange={(ev) => onChange({ elements: pl.elements.map((x, k) => (k === j ? { ...x, weight: Math.max(1, Math.min(POOL_WEIGHT_MAX, Math.round(Number(ev.target.value)))) } : x)) }, 'peso')} />
            <select value={e.projection} onChange={(ev) => onChange({ elements: pl.elements.map((x, k) => (k === j ? { ...x, projection: ev.target.value as 'rigid' } : x)) }, 'projeção')}><option value="rigid">rígida</option><option value="terrain_matching">adaptada ao terreno</option></select>
            <small>{Math.round((e.weight / total) * 100)}%</small>
            <button className="icon tiny" onClick={() => onChange({ elements: pl.elements.filter((_, k) => k !== j) }, 'remover elemento')}>✕</button>
          </div>
        ))}
        <button onClick={() => onChange({ elements: [...pl.elements, { piece: pieces[0]?.id ?? EMPTY, weight: 1, projection: 'rigid' }] }, 'elemento')}>＋ Elemento</button>
      </fieldset>
      <p className="hint">A mesma peça pode estar em vários pools e composições.</p>
    </div>
  );
}

function CompEditor({ s, resolved }: { s: StructureDef; resolved: ResolvedPiece[] }) {
  const ed = useEditor();
  const p = ed.project, ns = p.meta.namespace, pools = poolsOf(p);
  const a = s.assembly!;
  const idx = structuresOf(p).indexOf(s);
  const [seed, setSeed] = useState(1);
  const set = (patch: Partial<StructureDef>, label: string) => ed.apply(`Assembly: ${s.name}: ${label}`, (q) => withStructures(q, { structures: structuresOf(q).map((x) => (x.id === s.id ? { ...x, ...patch } : x)) }));
  const setA = (patch: Partial<typeof a>, label: string) => set({ assembly: { ...a, ...patch } }, label);
  const maxD = JIGSAW_MAX_DISTANCE - (s.terrainAdaptation === 'none' ? 0 : 12);
  const pv = useMemo(() => previewAssembly(ns, resolved, pools, a, seed), [ns, resolved, pools, a, seed]);
  return (
    <div>
      <h3>{s.name} <small><code>{ns}:{s.id}</code> · minecraft:jigsaw</small></h3>
      <Issues match={`modules.structures.structures[${idx}]`} />
      <label className="inline small"><span className="lbl">Nome</span><input value={s.name} onChange={(e) => set({ name: e.target.value }, 'nome')} /></label>
      <label className="inline small"><span className="lbl">Ativa</span><input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked }, 'ativa')} /></label>
      <label className="inline small"><span className="lbl">Start pool</span><select value={a.startPool} onChange={(e) => setA({ startPool: e.target.value }, 'start pool')}><option value="">—</option>{pools.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label className="inline small" title={`size: profundidade máxima de expansão (1..${JIGSAW_MAX_DEPTH})`}><span className="lbl">Profundidade</span><input type="number" min={1} max={JIGSAW_MAX_DEPTH} value={a.size} onChange={(e) => setA({ size: Math.round(Number(e.target.value)) }, 'profundidade')} /></label>
      <label className="inline small" title={`max_distance_from_center (1..${maxD} com esta adaptação ao terreno)`}><span className="lbl">Raio máx.</span><input type="number" min={1} max={maxD} value={a.maxDistance} onChange={(e) => setA({ maxDistance: Math.round(Number(e.target.value)) }, 'raio')} /></label>
      <label className="inline small" title="Opcional: conector da peça inicial alinhado ao ponto de início"><span className="lbl">start_jigsaw_name</span><input value={a.startJigsawName ?? ''} onChange={(e) => setA({ startJigsawName: e.target.value || undefined }, 'start_jigsaw_name')} /></label>
      <p className="hint">Biomas, etapa, adaptação ao terreno, posição vertical e distribuição (structure_set): modo Estruturas.</p>
      <fieldset><legend>Preview aproximado (vista superior)</legend>
        <label className="inline small"><span className="lbl">Seed</span><input type="number" value={seed} onChange={(e) => setSeed(Math.round(Number(e.target.value)))} /><button className="tiny" onClick={() => setSeed((x) => x + 1)}>↻</button></label>
        <PreviewSvg pv={pv} />
        <p className="hint">{pv.placed.length} peças · profundidade {pv.depthReached} · {pv.open.length} conectores sem filho{pv.capped ? ' · limite de 400 peças do preview' : ''}. RNG próprio: a seed NÃO reproduz o Minecraft; colisão só por caixas.</p>
      </fieldset>
    </div>
  );
}

function PreviewSvg({ pv }: { pv: ReturnType<typeof previewAssembly> }) {
  if (!pv.placed.length) return <p className="warn small">Nada montado: start pool vazio ou peças sem tamanho.</p>;
  const xs = pv.placed.flatMap((b) => [b.min[0], b.max[0] + 1]), zs = pv.placed.flatMap((b) => [b.min[2], b.max[2] + 1]);
  const x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0, h = Math.max(...zs) - z0, k = Math.min(3, 320 / Math.max(w, h, 1));
  return (
    <svg width={w * k + 2} height={h * k + 2} style={{ background: '#0002' }} aria-label="preview da composição">
      {pv.placed.map((b, i) => <rect key={i} x={1 + (b.min[0] - x0) * k} y={1 + (b.min[2] - z0) * k} width={(b.max[0] - b.min[0] + 1) * k} height={(b.max[2] - b.min[2] + 1) * k} fill={`${ROLE_COLOR[b.role]}66`} stroke={ROLE_COLOR[b.role]} strokeWidth={i === 0 ? 2 : 0.7}><title>{b.piece} · prof. {b.depth}</title></rect>)}
      {pv.open.map((o, i) => <circle key={`o${i}`} cx={1 + (o.pos[0] - x0 + 0.5) * k} cy={1 + (o.pos[2] - z0 + 0.5) * k} r={2} fill="#e66" />)}
    </svg>
  );
}

/** Pools (esquerda) ↔ peças (direita): pertença em cinza; conectores coloridos por compatibilidade. */
function Graph({ resolved, edges, sel, onSelect }: { resolved: ResolvedPiece[]; edges: ConnectorEdge[]; sel: Sel; onSelect(s: Sel): void }) {
  const ed = useEditor();
  const p = ed.project, ns = p.meta.namespace, pools = poolsOf(p);
  if (!pools.length && !resolved.length) return null;
  const rowH = 20, W = 420, H = Math.max(pools.length, resolved.length) * rowH + 10;
  const py = (id: string) => 15 + pools.findIndex((x) => x.id === id) * rowH, cy = (id: string) => 15 + resolved.findIndex((x) => x.id === id) * rowH;
  const lines: React.ReactNode[] = [];
  pools.forEach((pl) => pl.elements.forEach((e, j) => { if (e.piece !== EMPTY && resolved.some((x) => x.id === e.piece)) lines.push(<line key={`m${pl.id}${j}`} x1={130} y1={py(pl.id)} x2={290} y2={cy(e.piece)} stroke="#888" strokeOpacity={0.35} />); }));
  const seen = new Set<string>();
  for (const e of edges) {
    if (e.status === 'receive_only') continue;
    const pool = pools.find((x) => x.id === e.pool || poolRL(ns, x.id) === poolRL(ns, e.pool));
    const key = `${e.piece}>${pool?.id ?? e.pool}:${e.status}`;
    if (!pool || seen.has(key)) continue;
    seen.add(key);
    lines.push(<path key={key} d={`M290,${cy(e.piece)} C210,${cy(e.piece)} 210,${py(pool.id)} 130,${py(pool.id)}`} fill="none" stroke={EDGE_COLOR[e.status]} strokeDasharray="4 3"><title>{e.piece} → {pool.id}: {e.status}</title></path>);
  }
  return (
    <fieldset><legend>Pools e conexões</legend>
      <svg width={W} height={H} aria-label="grafo de pools e peças">
        {lines}
        {pools.map((pl) => <text key={pl.id} x={125} y={py(pl.id) + 4} textAnchor="end" fontSize={11} fill={sel?.kind === 'pool' && sel.id === pl.id ? '#6af' : 'currentColor'} style={{ cursor: 'pointer' }} onClick={() => onSelect({ kind: 'pool', id: pl.id })}>{pl.name}</text>)}
        {resolved.map((r) => <text key={r.id} x={295} y={cy(r.id) + 4} fontSize={11} fill={sel?.kind === 'piece' && sel.id === r.id ? '#6af' : ROLE_COLOR[r.role]} style={{ cursor: 'pointer' }} onClick={() => onSelect({ kind: 'piece', id: r.id })}>{r.name}</text>)}
      </svg>
      <p className="hint">Cinza: peça pertence ao pool · tracejado: conector puxa do pool (verde compatível, vermelho incompatível/ausente, amarelo pool sem saída).</p>
    </fieldset>
  );
}
