import { useEffect, useMemo, useRef, useState } from 'react';
import { compareSamples, previewTerrain, type TerrainSample } from '@worldforge/worldgen';
import { isTerrainDimension } from '@worldforge/project-core';
import type { SampleMode } from '../lib/bridge';
import { useEditor } from '../state/context';
import { CLIMATE_VIEWS, paintSample, type ViewMode } from './render';
import { Viewport3D } from './Viewport3D';

type Layout = 'approx' | 'native' | 'compare' | '3d';

export function Viewport() {
  const ed = useEditor();
  const [viewMode, setMode] = useState<ViewMode>('surface');
  const [layout, setLayout] = useState<Layout>('approx');
  const dims = ed.bridge.dimensions;
  const projectDim = ed.project.dimensions[ed.selection.kind === 'dimension' ? ed.selection.index : 0]?.id ?? '';
  const [dimension, setDimension] = useState('');
  const target = dimension || (dims.includes(projectDim) ? projectDim : dims[0] ?? projectDim);
  const pv = ed.preview;
  const [mode, setSampleMode] = useState<SampleMode>('balanced');
  const pdef = ed.project.dimensions.find((d) => d.id === projectDim);
  // Na comparação, o aproximado é recalculado na MESMA grade da passada nativa exibida (progressiva).
  const approxView = useMemo(() => (ed.native && pdef && isTerrainDimension(pdef) && layout !== 'approx'
    ? previewTerrain(pdef.preset.type, pdef.id, pdef.preset.params, { centerX: pv.centerX, centerZ: pv.centerZ, size: ed.native.width * ed.native.step, step: ed.native.step })
    : ed.approx), [ed.native, ed.approx, pdef, layout, pv.centerX, pv.centerZ]);
  const cmp = useMemo(() => (approxView && ed.native ? compareSamples(approxView, ed.native) : null), [approxView, ed.native]);
  const job = ed.nativeJob;
  const busy = job?.state === 'running';
  const [, tick] = useState(0);
  useEffect(() => { if (!busy) return; const t = setInterval(() => tick((x) => x + 1), 200); return () => clearInterval(t); }, [busy]);
  const running = ed.bridge.status === 'on' && ed.bridge.hello?.server.running;
  const num = (k: keyof typeof pv, v: number) => ed.setPreview({ ...pv, [k]: v });
  const needsPreview = ed.bridge.status === 'on' && !!pdef && ed.sync.state !== 'synced';

  return (
    <div className="viewport">
      <div className="toolbar">
        <label title="Centro da área de preview (blocos)">X<input type="number" value={pv.centerX} step={64} onChange={(e) => num('centerX', Number(e.target.value))} /></label>
        <label title="Centro da área de preview (blocos)">Z<input type="number" value={pv.centerZ} step={64} onChange={(e) => num('centerZ', Number(e.target.value))} /></label>
        <label title="Área: lado do quadrado amostrado, em blocos. Maior = mais contexto, amostra nativa mais lenta.">Área<select value={pv.size} onChange={(e) => num('size', Number(e.target.value))}>{[128, 256, 512, 1024, 2048, 4096].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label title="Passo: distância entre pontos amostrados. 1 = cada bloco (detalhe máximo); maior = mais rápido e mais grosseiro.">Passo<select value={pv.step} onChange={(e) => num('step', Number(e.target.value))}>{[1, 2, 4, 8, 16, 32].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <span className="sep" />
        <div className="seg">{(['surface', 'height', 'biome'] as const).map((m) => <button key={m} className={viewMode === m ? 'on' : ''} onClick={() => setMode(m)}>{{ surface: 'Superfície', height: 'Altura', biome: 'Bioma' }[m]}</button>)}</div>
        {approxView?.climate && <select value={(CLIMATE_VIEWS as readonly string[]).includes(viewMode) ? viewMode : ''} onChange={(e) => setMode((e.target.value || 'biome') as ViewMode)} title="Mapas climáticos APROXIMADOS (clima avançado): azul = baixo, vermelho = alto">
          <option value="">Clima…</option>{CLIMATE_VIEWS.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>}
        <div className="seg">{(['approx', 'native', 'compare', '3d'] as Layout[]).map((m) => <button key={m} className={layout === m ? 'on' : ''} onClick={() => setLayout(m)}>{{ approx: 'Aproximado', native: 'Nativo', compare: 'Comparar', '3d': '3D' }[m]}</button>)}</div>
      </div>
      <div className="toolbar">
        <label>Dimensão nativa<select value={target} onChange={(e) => setDimension(e.target.value)} disabled={!running}>
          {[...new Set([projectDim, ...dims])].filter(Boolean).map((d) => <option key={d} value={d}>{d}{dims.includes(d) ? '' : ' (não carregada)'}</option>)}
        </select></label>
        <div className="seg">{(['fast', 'balanced', 'detailed'] as SampleMode[]).map((m) => <button key={m} title={MODE_TIPS[m]} className={mode === m ? 'on' : ''} disabled={busy} onClick={() => setSampleMode(m)}>{{ fast: 'Fast', balanced: 'Balanced', detailed: 'Detailed' }[m]}</button>)}</div>
        {busy
          ? <button className="danger" onClick={ed.cancelNative}>Cancelar</button>
          : <button className="primary" disabled={!running || !dims.includes(target)} onClick={() => { ed.requestNative(target, mode); if (layout === 'approx') setLayout('compare'); }}>Obter amostra nativa</button>}
        <button className={needsPreview ? 'attention' : ''} disabled={ed.bridge.status !== 'on' || !!ed.applyStep || !pdef} title="Exporta o datapack, cria/abre um mundo descartável wf-* e entra na dimensão"
          onClick={() => ed.previewInMinecraft(projectDim)}>▶ Preview in Minecraft</button>
        <button disabled={!running || !dims.includes(target) || !ed.bridge.hello?.server.disposable} title="Teleporta o jogador local para o centro (só mundos descartáveis wf-*)"
          onClick={() => ed.bridge.client!.teleport(target, pv.centerX, pv.centerZ).then((r) => ed.notify(`${r.player} teleportado para ${target}`)).catch((e) => ed.notify(String(e.message), 'error'))}>Ver no jogo</button>
        <span className="hint">{ed.applyStep ?? (ed.bridge.status !== 'on' ? 'Conecte o Bridge para amostras nativas.' : !running ? 'Abra um mundo ou use ▶ Preview in Minecraft.' : !dims.includes(projectDim) ? `${projectDim} não está carregada: use ▶ Preview in Minecraft.` : '')}</span>
      </div>
      {ed.bridge.status === 'on' && pdef && !ed.applyStep && <SyncBar />}
      {job && <JobBar />}
      {cmp && <div className="compare-stats">Δ altura média <b>{cmp.meanAbsHeightDiff.toFixed(1)}</b> · máx <b>{cmp.maxAbsHeightDiff}</b> · terra aprox {(cmp.landA * 100).toFixed(0)}% × nativo {(cmp.landB * 100).toFixed(0)}% · água/terra coincide {(cmp.waterAgreement * 100).toFixed(0)}% <span className="hint">(o preview local usa ruído próprio: espere formas diferentes, mesma escala e proporção)</span></div>}
      <div className={`views ${layout === 'compare' ? 'two' : ''}`}>
        {layout === '3d' ? (ed.native ?? ed.approx) && <Viewport3D sample={(ed.native ?? ed.approx)!} colors={ed.blockColors} />
          : <>
            {(layout === 'approx' || layout === 'compare') && <SampleView sample={approxView} mode={viewMode} empty={pdef && !isTerrainDimension(pdef) ? 'Dimensão importada: sem preview aproximado (JSON preservado). Use ▶ Preview in Minecraft e a amostra nativa.' : undefined} />}
            {(layout === 'native' || layout === 'compare') && <SampleView sample={ed.native} stale={ed.nativeStale} mode={viewMode} empty={busy ? 'Aguardando a primeira passada nativa…' : 'Sem amostra nativa. Use “Obter amostra nativa”.'} />}
          </>}
      </div>
    </div>
  );
}

const MODE_TIPS: Record<SampleMode, string> = {
  fast: 'Fast: uma passada 32×32 — resposta em segundos, forma geral.',
  balanced: 'Balanced: 32 → 64 progressivo — bom equilíbrio para ajustar parâmetros.',
  detailed: 'Detailed: 32 → 64 → 128 progressivo — mais fiel, mais lento.',
};

/** Parâmetros do editor × datapack que o Minecraft está rodando. */
function SyncBar() {
  const { sync } = useEditor();
  const msg = {
    synced: `✓ Minecraft em dia: o mundo ${sync.world} roda exatamente estes parâmetros.`,
    outdated: `⚠ Parâmetros alterados desde o último Preview: o mundo ${sync.world} roda o datapack antigo. Clique ▶ Preview in Minecraft para aplicar.`,
    other: `O mundo aberto (${sync.world}) não é deste projeto. Clique ▶ Preview in Minecraft para ver estes parâmetros no jogo.`,
    none: 'Nenhum mundo aberto. Clique ▶ Preview in Minecraft para aplicar o datapack num mundo descartável.',
  }[sync.state];
  return <div className={`syncbar ${sync.state}`}>{msg}</div>;
}

function JobBar() {
  const ed = useEditor();
  const j = ed.nativeJob!;
  const busy = j.state === 'running';
  const elapsed = busy ? Date.now() - j.startedAt : j.elapsedMs ?? 0;
  const last = j.metrics?.[j.metrics.length - 1];
  const label = { running: 'amostrando', done: 'concluída', cancelled: 'cancelada', timeout: 'limite do modo', failed: 'falhou' }[j.state];
  return (
    <div className={`jobbar ${j.state}`}>
      <div className="progress"><div style={{ width: `${Math.round((j.progress ?? 0) * 100)}%` }} /></div>
      <span>NATIVO {j.mode} · {label} · {Math.round((j.progress ?? 0) * 100)}% · passada {j.pass ?? 0}/{j.passes ?? '?'} · {(elapsed / 1000).toFixed(1)} s</span>
      {last && <span className="hint">última passada: {last.n}² em {(last.passMs / 1000).toFixed(1)} s · {last.generated} geradas ({last.msPerGeneratedColumn} ms/col, {last.threads} threads) · {last.loaded} de chunks carregados · {last.cacheHits} do cache</span>}
      {(j.error || (j.state === 'cancelled' && j.cancelReason)) && <span className="err">{j.error ?? j.cancelReason}</span>}
    </div>
  );
}

function SampleView({ sample, mode, empty, stale }: { sample: TerrainSample | null; mode: ViewMode; empty?: string; stale?: boolean }) {
  const ed = useEditor();
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<string>('');
  useEffect(() => { if (sample && ref.current) paintSample(ref.current, sample, mode, ed.blockColors); }, [sample, mode, ed.blockColors]);
  if (!sample) return <div className="sample empty">{empty ?? 'Sem dados.'}</div>;
  const native = sample.source === 'native';
  return (
    <div className="sample">
      {stale && <div className="badge-src stale" title="Os parâmetros mudaram depois desta amostra: ela mostra o datapack antigo">DESATUALIZADA · parâmetros mudaram — ▶ Preview in Minecraft e nova amostra</div>}
      <div className={`badge-src ${native ? 'native' : 'approx'}`}>{native ? `NATIVO · Minecraft · ${sample.dimension}${(sample as { partial?: boolean }).partial ? ` · prévia parcial ${sample.width}²` : ''}${sample.surfaceSource ? ` · superfície ${sample.surfaceSource}` : ''}` : 'APROXIMADO · preview local (não é o gerador do Minecraft)'}</div>
      <canvas ref={ref} onMouseLeave={() => setHover('')} onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const i = Math.floor(((e.clientX - r.left) / r.width) * sample.width), j = Math.floor(((e.clientY - r.top) / r.height) * sample.depth);
        const k = j * sample.width + i;
        if (k < 0 || k >= sample.heights.length) return;
        setHover(`x ${sample.originX + i * sample.step} z ${sample.originZ + j * sample.step} · y ${sample.heights[k]}${sample.water[k] ? ' (água)' : ''} · ${sample.surfacePalette[sample.surface[k]]} · ${sample.biomePalette[sample.biomes[k]]}`);
      }} />
      <div className="readout">{hover || `${sample.width}×${sample.depth} pontos · passo ${sample.step} · origem ${sample.originX}, ${sample.originZ} · mar ${sample.seaLevel}`}</div>
    </div>
  );
}
