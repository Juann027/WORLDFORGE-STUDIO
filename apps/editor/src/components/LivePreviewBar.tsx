import { useEffect, useMemo, useState } from 'react';
import type { PreviewProfile } from '../lib/bridge';
import { DEFAULT_LIVE_PROFILES, loadLiveProfiles, worldgenDiagnostics } from '../lib/livePreview';
import { useEditor } from '../state/context';

export function LivePreviewBar({ dimension, disabled, sampling }: { dimension: string; disabled: boolean; sampling: boolean }) {
  const ed = useEditor();
  const [mode, setMode] = useState<PreviewProfile>('fast');
  const [profiles, setProfiles] = useState(loadLiveProfiles);
  const supportsProfiles = ed.bridge.hello?.operations.includes('POST /v1/preview/cancel') ?? false;
  const warnings = useMemo(() => worldgenDiagnostics(ed.project, dimension), [ed.project, dimension]);
  useEffect(() => {
    try { localStorage.setItem('wf.livePreviewProfiles', JSON.stringify(profiles)); } catch { /* Local preferences are optional. */ }
  }, [profiles]);

  const options = profiles[mode];
  const session = ed.previewSession;
  const progress = session?.progress;
  const canClose = supportsProfiles && (ed.applyStep || (session?.id && !['idle', 'closed'].includes(session.state)));
  const adjust = (key: 'render' | 'simulation', n: number) => {
    if (!Number.isInteger(n) || n < 2 || n > 32) return;
    setProfiles(all => ({ ...all, [mode]: { ...all[mode], [key]: n } }));
  };

  return <div className="live-preview">
    <div className="toolbar">
      <label>Perfil do jogo
        <select disabled={!!ed.applyStep || !supportsProfiles} value={mode} onChange={e => setMode(e.target.value as PreviewProfile)}>
          <option value="fast">FAST</option><option value="balanced">BALANCED</option><option value="full">FULL</option>
        </select>
      </label>
      <button className={ed.sync.state !== 'synced' ? 'attention' : ''} disabled={disabled || sampling || !!ed.applyStep}
        onClick={() => ed.previewInMinecraft(dimension, options)}>▶ Preview in Minecraft</button>
      {canClose && <button className="danger" disabled={session?.state === 'closing'} onClick={ed.closePreview}>
        {ed.applyStep && session?.state !== 'ready' ? 'Cancelar preview' : 'Encerrar preview'}
      </button>}
      <span className="hint" role="status">{ed.applyStep ?? (session?.state === 'ready' ? 'Terreno disponível' : session?.state === 'closed' ? 'Sessão encerrada' : '')}</span>
      {!supportsProfiles && ed.bridge.status === 'on' && <span className="hint">Bridge anterior conectado. Preview no modo legado.</span>}
    </div>
    {supportsProfiles && <details>
      <summary>Distâncias, spawns e fluidos</summary>
      <div className="toolbar">
        <label>Renderização <input type="number" min={2} max={32} value={options.render} disabled={!!ed.applyStep} onChange={e => adjust('render', Number(e.target.value))} /></label>
        <label>Simulação <input type="number" min={2} max={32} value={options.simulation} disabled={!!ed.applyStep} onChange={e => adjust('simulation', Number(e.target.value))} /></label>
        {mode === 'balanced' && <label>Spawns naturais <input type="checkbox" checked={options.spawns} disabled={!!ed.applyStep}
          onChange={e => setProfiles(all => ({ ...all, balanced: { ...all.balanced, spawns: e.target.checked } }))} /></label>}

        {mode === 'balanced' && <label>Propagação de fluidos <input type="checkbox" checked={options.fluids} disabled={!!ed.applyStep}
          onChange={e => setProfiles(all => ({ ...all, balanced: { ...all.balanced, fluids: e.target.checked } }))} /></label>}
        {mode === 'fast' && <span className="hint">Propagação de fluidos adiada no FAST.</span>}
        <button disabled={!!ed.applyStep} onClick={() => setProfiles(all => ({ ...all, [mode]: { ...DEFAULT_LIVE_PROFILES[mode] } }))}>Restaurar padrão</button>
      </div>
    </details>}
    {session?.id && <div className={'live-preview-metrics' + (progress?.overloaded ? ' overloaded' : '')}>
      <span>{progress?.profile?.toUpperCase() ?? 'Preparação'}</span>
      {progress?.fluids === false && <span>Propagação de fluidos suspensa</span>}
      {progress?.requested !== undefined && <span>Tickets {progress.completed ?? 0}/{progress.requested} · {progress.pending ?? 0} pendente</span>}
      {progress?.generated !== undefined && <span>Chunks novos {progress.generated}</span>}
      {progress?.stallMs !== undefined && <span>Sem tick concluído há {(progress.stallMs / 1000).toFixed(1)} s</span>}
      {progress?.clientChunks !== undefined && <span>Chunks no cliente {progress.clientChunks}</span>}
      {progress?.mainQueue !== undefined && <span>Fila principal {progress.mainQueue}</span>}
      {progress?.mspt !== undefined && <span>{progress.mspt.toFixed(1)} MSPT · {progress.tps?.toFixed(1)} TPS estimado</span>}
      {progress?.render !== undefined && <span>Render {progress.render} · Simulação {progress.simulation}</span>}
      <span>Preparação {((progress?.elapsedMs ?? session.elapsedMs ?? 0) / 1000).toFixed(1)} s</span>
      {session.closingMs !== undefined && <span>Encerramento {(session.closingMs / 1000).toFixed(1)} s</span>}
      {progress?.overloaded && <strong>{progress?.profile === 'full' ? 'Servidor sobrecarregado' : 'Expansão pausada por sobrecarga'}</strong>}
      {session.state === 'failed' && <strong>{session.error}</strong>}
    </div>}
    {warnings.length > 0 && <details className="live-preview-warnings">
      <summary>Diagnóstico de worldgen ({warnings.length})</summary>
      <ul>{warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
    </details>}
  </div>;
}
