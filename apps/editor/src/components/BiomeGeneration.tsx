// 1.3: geração do bioma — features por etapa (ordem nativa), carvers, spawners e spawn_costs. IDs modded vêm do catálogo
// (datalist do navegador de conteúdo); features customizadas são mantidas por ID, nunca convertidas.
import { useState } from 'react';
import { DECORATION_STEPS, SPAWN_CATEGORIES, getPath, setPath } from '@worldforge/project-core';
import { useEditor } from '../state/context';

type Spawn = { type: string; weight: number; minCount: number; maxCount: number };
export function BiomeGeneration({ path }: { path: string }) {
  const ed = useEditor();
  const json = ed.project.resources[path];
  const id = path.replace(/^data\/([^/]+)\/worldgen\/biome\/(.+)\.json$/, '$1:$2');
  const put = (label: string, key: string[], v: unknown) => ed.apply(`${id}: ${label}`, (q) => ({ ...q, resources: { ...q.resources, [path]: setPath(q.resources[path], key, v) } }));
  const feats = ((getPath(json, ['features']) as string[][] | undefined) ?? []).map((s) => (Array.isArray(s) ? s : [s]));
  const steps = Array.from({ length: Math.max(11, feats.length) }, (_, i) => feats[i] ?? []);
  const setSteps = (label: string, next: string[][]) => { let len = feats.length; next.forEach((s, i) => { if (s.length) len = Math.max(len, i + 1); }); put(label, ['features'], next.slice(0, len)); };
  const [newFeat, setNewFeat] = useState(''), [step, setStep] = useState(9), [newCarver, setNewCarver] = useState('');
  const placed = Object.keys(ed.project.resources).map((k) => /^data\/([^/]+)\/worldgen\/placed_feature\/(.+)\.json$/.exec(k)).filter(Boolean).map((m) => `${m![1]}:${m![2]}`);
  const carversCur = getPath(json, ['carvers', 'air']);
  const carvers = Array.isArray(carversCur) ? (carversCur as string[]) : typeof carversCur === 'string' ? [carversCur] : [];
  const spawners = (getPath(json, ['spawners']) ?? {}) as Record<string, Spawn[]>;
  const costs = (getPath(json, ['spawn_costs']) ?? {}) as Record<string, { energy_budget: number; charge: number }>;
  return (
    <div className="biome-gen">
      <fieldset><legend>Features por etapa <small>ordem = ordem de geração</small></legend>
        <datalist id="dl-placed">{[...new Set([...placed, ...Object.keys(ed.project.contentRefs ?? {}).filter((k) => ed.project.contentRefs![k].kind === 'placed_feature')])].map((f) => <option key={f} value={f} />)}</datalist>
        {steps.map((s, i) => s.length > 0 && (
          <div key={i}><small className="dkey">{i} · {DECORATION_STEPS[i] ?? 'extra'}</small>
            {s.map((f, j) => (
              <div key={f} className="dhead small"><span>{f}{ed.project.resources[`data/${f.split(':')[0]}/worldgen/placed_feature/${f.split(':')[1]}.json`] ? '' : ' · externa'}</span>
                <span className="dtools">
                  <button className="icon tiny" disabled={j === 0} onClick={() => setSteps('ordem', steps.map((x, k) => (k === i ? (() => { const c = [...x]; [c[j - 1], c[j]] = [c[j], c[j - 1]]; return c; })() : x)))}>↑</button>
                  <button className="icon tiny" disabled={j === s.length - 1} onClick={() => setSteps('ordem', steps.map((x, k) => (k === i ? (() => { const c = [...x]; [c[j + 1], c[j]] = [c[j], c[j + 1]]; return c; })() : x)))}>↓</button>
                  <button className="icon tiny" onClick={() => setSteps(`− ${f}`, steps.map((x, k) => (k === i ? x.filter((y) => y !== f) : x)))}>✕</button>
                </span></div>))}
          </div>))}
        <div className="row"><input list="dl-placed" placeholder="ns:placed_feature" value={newFeat} onChange={(e) => setNewFeat(e.target.value)} />
          <select value={step} onChange={(e) => setStep(Number(e.target.value))}>{DECORATION_STEPS.map((s, i) => <option key={s} value={i}>{i} · {s}</option>)}</select>
          <button disabled={!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(newFeat) || steps[step].includes(newFeat)} onClick={() => { setSteps(`+ ${newFeat}`, steps.map((x, k) => (k === step ? [...x, newFeat] : x))); setNewFeat(''); }}>＋ Feature</button></div>
      </fieldset>
      <fieldset><legend>Carvers (air)</legend>
        {carvers.map((c) => <div key={c} className="dhead small">{c}<span className="dtools"><button className="icon tiny" onClick={() => put(`− ${c}`, ['carvers', 'air'], carvers.filter((x) => x !== c))}>✕</button></span></div>)}
        <div className="row"><input placeholder="minecraft:cave" value={newCarver} onChange={(e) => setNewCarver(e.target.value)} />
          <button disabled={!newCarver.includes(':') || carvers.includes(newCarver)} onClick={() => { put(`+ ${newCarver}`, ['carvers', 'air'], [...carvers, newCarver]); setNewCarver(''); }}>＋ Carver</button></div>
      </fieldset>
      <fieldset><legend>Spawners e custos</legend>
        {SPAWN_CATEGORIES.filter((c) => (spawners[c] ?? []).length).map((c) => (
          <div key={c}><small className="dkey">{c}</small>
            {(spawners[c] ?? []).map((s, i) => (
              <div key={`${s.type}${i}`} className="dhead small"><span>{s.type}</span>
                {(['weight', 'minCount', 'maxCount'] as const).map((k) => <label key={k} className="inline">{k}<input type="number" min={0} value={s[k]} style={{ width: 56 }} onChange={(e) => put(`${s.type} ${k}`, ['spawners', c, String(i), k], Math.max(0, Math.round(Number(e.target.value))))} /></label>)}
                <span className="dtools"><button className="icon tiny" onClick={() => put(`− ${s.type}`, ['spawners', c], (spawners[c] ?? []).filter((_, j) => j !== i))}>✕</button></span>
              </div>))}
          </div>))}
        {Object.entries(costs).map(([e, v]) => <div key={e} className="dhead small">custo {e}: <label className="inline">energy_budget<input type="number" step={0.01} value={v.energy_budget} onChange={(x) => put(`custo ${e}`, ['spawn_costs', e, 'energy_budget'], Number(x.target.value))} /></label><label className="inline">charge<input type="number" step={0.01} value={v.charge} onChange={(x) => put(`custo ${e}`, ['spawn_costs', e, 'charge'], Number(x.target.value))} /></label></div>)}
        <p className="hint">Novas regras de spawn (inclusive em biomas externos): aba Mob Spawns.</p>
      </fieldset>
    </div>
  );
}
