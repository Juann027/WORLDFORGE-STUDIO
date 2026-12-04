import { useMemo } from 'react';
import { useDebounced } from '../lib/ui';
import { RELIEF_KINDS, RELIEF_LABELS, RELIEF_OPS, RELIEF_REGIONS, TERRAIN_PRESETS, newReliefModifier, previewTerrain, type ReliefKind, type ReliefModifier, type TerrainParams, type TerrainPresetType } from '@worldforge/worldgen';

const NUM: { k: keyof ReliefModifier; label: string; step: number; tip: string }[] = [
  { k: 'amplitude', label: 'Amp.', step: 1, tip: 'Deslocamento vertical máximo (blocos)' },
  { k: 'scale', label: 'Escala', step: 16, tip: 'Tamanho horizontal típico (blocos)' },
  { k: 'frequency', label: 'Freq.', step: 0.05, tip: 'Fração do mundo coberta (máscara regional de ruído)' },
  { k: 'intensity', label: 'Int.', step: 0.05, tip: 'Forma: rugosidade (colinas/irregularidades), estreiteza (cristas/vales/fissuras), borda (planaltos)' },
  { k: 'blend', label: 'Trans.', step: 0.05, tip: 'Largura das transições das máscaras (maior = mais gradual)' },
];

/** Editor modular de relevo (0.8.3): lista ordenável de modificadores + perfil aproximado (linha central do preview). */
export function ReliefEditor({ type, dimId, p, set }: { type: TerrainPresetType; dimId: string; p: TerrainParams; set: (label: string, relief: ReliefModifier[]) => void }) {
  const info = TERRAIN_PRESETS[type];
  const list = p.relief;
  const upd = (i: number, patch: Partial<ReliefModifier>, label: string) => set(label, list.map((m, k) => (k === i ? { ...m, ...patch } : m)));
  const move = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= list.length) return; const n = [...list]; [n[i], n[j]] = [n[j], n[i]]; set('reordenar relevo', n); };
  const pd = useDebounced(p, 200);
  const profile = useMemo(() => {
    if (info.shape === 'floating') return null;
    const req = { centerX: 0, centerZ: 0, size: 1024, step: 8 };
    const row = (q: TerrainParams) => { const s = previewTerrain(type, dimId, q, req); const j = Math.floor(s.depth / 2) * s.width; return s.heights.slice(j, j + s.width); };
    return { base: row({ ...pd, relief: [] }), mod: row(pd), sea: pd.seaLevel };
  }, [type, dimId, pd, info.shape]);
  if (info.shape === 'floating') return <fieldset><legend>Relevo modular</legend><p className="hint">Ilhas flutuantes usam densidade 3D: modificadores de relevo não se aplicam.</p></fieldset>;
  return (
    <fieldset><legend>Relevo modular</legend>
      <p className="hint">Somados ao relevo do preset em ordem (density functions nativas encadeadas). Cavernas, aquíferos, materiais e bedrock continuam valendo.</p>
      {list.map((m, i) => (
        <div key={m.id} className="row small" style={{ flexWrap: 'wrap', gap: 4, borderBottom: '1px solid #8883', paddingBottom: 4, opacity: m.enabled ? 1 : 0.55 }}>
          <label className="inline"><input type="checkbox" checked={m.enabled} onChange={(e) => upd(i, { enabled: e.target.checked }, `relevo ${m.id}: ativo`)} /> <b title={m.id}>{RELIEF_LABELS[m.kind]}</b></label>
          <select title="add = soma; max = eleva até a forma; min = corta até a forma" value={m.op} onChange={(e) => upd(i, { op: e.target.value as ReliefModifier['op'] }, `relevo ${m.id}: op`)}>{RELIEF_OPS.map((o) => <option key={o}>{o}</option>)}</select>
          <select title="Máscara por continentalidade (transição gradual)" value={m.region} disabled={!info.hasOcean} onChange={(e) => upd(i, { region: e.target.value as ReliefModifier['region'] }, `relevo ${m.id}: região`)}>{RELIEF_REGIONS.map((o) => <option key={o}>{o}</option>)}</select>
          <span><button className="icon tiny" title="Subir" onClick={() => move(i, -1)}>↑</button><button className="icon tiny" title="Descer" onClick={() => move(i, 1)}>↓</button><button className="icon tiny" title="Remover" onClick={() => set('remover modificador', list.filter((_, k) => k !== i))}>✕</button></span>
          {NUM.map((f) => <label key={f.k} className="inline" title={f.tip}>{f.label}<input type="number" style={{ width: '4.5em' }} step={f.step} value={m[f.k] as number} onChange={(e) => upd(i, { [f.k]: Number(e.target.value) }, `relevo ${m.id}: ${f.k}`)} /></label>)}
        </div>
      ))}
      <select value="" onChange={(e) => e.target.value && set('modificador de relevo', [...list, { ...newReliefModifier(e.target.value as ReliefKind, list), ...(info.hasOcean ? {} : { region: 'all' as const }) }])}>
        <option value="">＋ Modificador…</option>{RELIEF_KINDS.map((k) => <option key={k} value={k}>{RELIEF_LABELS[k]}</option>)}
      </select>
      {profile && list.some((m) => m.enabled) && <Profile {...profile} />}
    </fieldset>
  );
}

/** Perfil APROXIMADO (z = 0, 1024 blocos): cinza = preset, verde = com modificadores, azul = nível do mar. */
function Profile({ base, mod, sea }: { base: number[]; mod: number[]; sea: number }) {
  const all = [...base, ...mod, sea], lo = Math.min(...all) - 4, hi = Math.max(...all) + 4, W = 256, H = 80;
  const pts = (a: number[]) => a.map((h, i) => `${(i / (a.length - 1)) * W},${H - ((h - lo) / (hi - lo)) * H}`).join(' ');
  const ys = H - ((sea - lo) / (hi - lo)) * H;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} style={{ background: 'var(--bg2, #0002)' }} aria-label="Perfil aproximado do relevo">
      <line x1={0} x2={W} y1={ys} y2={ys} stroke="#4a8fd6" strokeWidth={0.8} />
      <polyline points={pts(base)} fill="none" stroke="#888" strokeWidth={1} />
      <polyline points={pts(mod)} fill="none" stroke="#7fb238" strokeWidth={1.4} />
      <text x={2} y={9} fontSize={8} fill="currentColor">Y {Math.round(lo)}..{Math.round(hi)} · aproximado</text>
    </svg>
  );
}
