import { useState } from 'react';
import { applyDimensionTypePreset, createOwnDimensionType, dimensionTypeRef, dimensionTypeUsers, duplicateDimensionType, effectiveDimensionType, setDimensionTypeField, validateProject } from '@worldforge/project-core';
import { DIMENSION_TYPE_FIELDS, DIMENSION_TYPE_PRESETS, type DimTypeField } from '@worldforge/worldgen';
import { useEditor } from '../state/context';

const GROUPS = ['Tempo e luz', 'Mundo', 'Mobs', 'Visual', 'Altura'] as const;
const DEFAULTS: Record<string, unknown> = { fixed_time: 6000, effects: 'minecraft:overworld', has_skylight: true, has_ceiling: false, ambient_light: 0, natural: true, ultrawarm: false, coordinate_scale: 1, bed_works: true, respawn_anchor_works: false, piglin_safe: false, has_raids: true, monster_spawn_light_level: 7, monster_spawn_block_light_limit: 0, infiniburn: '#minecraft:infiniburn_overworld', logical_height: 384, min_y: -64, height: 384 };

/** Consequências no jogo das propriedades atuais (só mecânicas nativas do dimension_type). */
function consequences(j: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof j.fixed_time === 'number') out.push(`Tempo congelado no tick ${j.fixed_time} (camas não pulam a noite).`);
  if (j.has_skylight === false) out.push('Sem luz do céu: escuro sem fontes de luz.');
  if (j.bed_works === false) out.push('Camas explodem.');
  if (j.respawn_anchor_works === false) out.push('Âncoras de renascimento explodem.');
  if (j.ultrawarm === true) out.push('Água evapora; lava flui mais longe.');
  if (j.natural === false) out.push('Bússolas e relógios giram sem rumo.');
  if (j.piglin_safe === false) out.push('Piglins/hoglins zumbificam.');
  if (typeof j.coordinate_scale === 'number' && j.coordinate_scale !== 1) out.push(`Portais escalam coordenadas ×${j.coordinate_scale}.`);
  if (j.has_ceiling === true) out.push('Dimensão com teto (mapas/spawn de phantoms como no Nether).');
  return out;
}

/** Painel Dimension Properties (0.8.4): dimension_type nativo, agrupado, para presets e dimensões importadas. */
export function DimensionProperties({ dimId }: { dimId: string }) {
  const ed = useEditor();
  const [unlock, setUnlock] = useState(false);
  const d = ed.project.dimensions.find((x) => x.id === dimId);
  if (!d) return null;
  const ref = dimensionTypeRef(ed.project, d);
  const json = effectiveDimensionType(ed.project, d);
  const issues = validateProject(ed.project).filter((i) => i.path === `dimensions[${ed.project.dimensions.indexOf(d)}].dimensionType` || i.path.endsWith('.params.dimensionType'));
  const run = (label: string, f: () => ReturnType<typeof createOwnDimensionType>) => { try { const r = f(); ed.apply(`${dimId}: ${label} ${r.typeId}`, () => r.project); } catch (e) { ed.notify(String((e as Error).message), 'error'); } };
  if (!json) return (
    <fieldset><legend>Dimension Properties</legend>
      <p className="hint">dimension_type externo <code>{ref.id ?? '?'}</code> (vanilla/mod): não editável aqui.</p>
      <button onClick={() => run('dimension_type próprio', () => createOwnDimensionType(ed.project, dimId))} title="Cria um dimension_type do projeto (valores Overworld, altura do noise_settings) e aponta a dimensão para ele">Criar dimension_type próprio</button>
    </fieldset>
  );
  const users = ref.id ? dimensionTypeUsers(ed.project, ref.id) : [];
  const shared = users.length > 1, locked = shared && !unlock;
  const put = (k: string, v: unknown) => ed.apply(`${dimId}: dimension_type.${k}`, (q) => setDimensionTypeField(q, dimId, k, v));
  const field = (f: DimTypeField) => {
    const v = json[f.key];
    const heightFromTerrain = ref.generated && (f.key === 'min_y' || f.key === 'height');
    if (v === undefined) return <span className="hint">ausente {!locked && <button className="icon tiny" title="Definir" onClick={() => put(f.key, f.key === 'logical_height' ? json.height ?? DEFAULTS.logical_height : DEFAULTS[f.key])}>＋</button>}</span>;
    const dis = locked || heightFromTerrain;
    let ctl;
    if (f.type === 'bool') ctl = <input type="checkbox" disabled={dis} checked={v === true} onChange={(e) => put(f.key, e.target.checked)} />;
    else if (f.type === 'tag' || f.type === 'rl') ctl = <input disabled={dis} style={{ width: '12em' }} list={f.key === 'effects' ? 'dl-effects' : undefined} value={String(v)} onChange={(e) => put(f.key, e.target.value)} />;
    else if (f.type === 'light') {
      const u = typeof v === 'object' && v !== null ? v as { type: string; min_inclusive?: number; max_inclusive?: number } : null;
      ctl = u && u.type.endsWith('uniform') ? <>
        <input type="number" disabled={dis} min={0} max={15} style={{ width: '3.5em' }} value={u.min_inclusive ?? 0} onChange={(e) => put(f.key, { ...u, min_inclusive: Number(e.target.value) })} />…
        <input type="number" disabled={dis} min={0} max={15} style={{ width: '3.5em' }} value={u.max_inclusive ?? 0} onChange={(e) => put(f.key, { ...u, max_inclusive: Number(e.target.value) })} />
        <button className="icon tiny" disabled={dis} title="Valor único" onClick={() => put(f.key, u.max_inclusive ?? 7)}>=</button></>
        : u ? <code title="IntProvider preservado">{u.type}</code>
        : <><input type="number" disabled={dis} min={0} max={15} style={{ width: '3.5em' }} value={Number(v)} onChange={(e) => put(f.key, Number(e.target.value))} /><button className="icon tiny" disabled={dis} title="Faixa uniforme" onClick={() => put(f.key, { type: 'minecraft:uniform', min_inclusive: 0, max_inclusive: Number(v) })}>…</button></>;
    } else ctl = <input type="number" disabled={dis} style={{ width: '6em' }} step={f.type === 'number' ? 0.05 : f.key === 'fixed_time' ? 1000 : f.key === 'min_y' || f.key === 'height' ? 16 : 1} min={f.min} max={f.max} value={Number(v)} onChange={(e) => put(f.key, Number(e.target.value))} />;
    return <>{ctl}{f.optional && !locked && <button className="icon tiny" title="Remover (ausente = padrão do jogo)" onClick={() => put(f.key, undefined)}>✕</button>}{heightFromTerrain && <small> do terreno</small>}</>;
  };
  return (
    <fieldset><legend>Dimension Properties <small>{ref.id}</small></legend>
      <datalist id="dl-effects">{['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end'].map((e) => <option key={e} value={e} />)}</datalist>
      {shared && <div className="warn small">
        <p>⚠ dimension_type compartilhado por {users.join(', ')}. Editar aqui altera todas.</p>
        <div className="row">
          {!ref.generated && <button onClick={() => { run('duplicar dimension_type', () => duplicateDimensionType(ed.project, dimId)); setUnlock(false); }}>Duplicar (independente)</button>}
          <label className="inline"><input type="checkbox" checked={unlock} onChange={(e) => setUnlock(e.target.checked)} /> editar compartilhado</label>
        </div>
      </div>}
      {issues.filter((i) => i.level === 'error').map((i) => <p key={i.message} className="err small">{i.message}</p>)}
      {issues.filter((i) => i.level === 'warning' && !i.message.includes('compartilhado')).map((i) => <p key={i.message} className="hint small">⚠ {i.message}</p>)}
      <div className="row small" title="Presets alteram só o dimension_type (não terreno, biomas, materiais nem altura)">
        Preset: {Object.entries(DIMENSION_TYPE_PRESETS).map(([k, pr]) => <button key={k} disabled={locked} title={pr.tip} onClick={() => ed.apply(`${dimId}: propriedades ${pr.label}`, (q) => applyDimensionTypePreset(q, dimId, k))}>{pr.label}</button>)}
      </div>
      {GROUPS.map((g) => (
        <div key={g}><b className="small">{g}</b>
          {DIMENSION_TYPE_FIELDS.filter((f) => f.group === g).map((f) => (
            <label key={f.key} className="inline small" title={f.tip}><span className="lbl">{f.label} ⓘ</span>{field(f)}</label>
          ))}
        </div>
      ))}
      {consequences(json).length > 0 && <ul className="hint small">{consequences(json).map((c) => <li key={c}>{c}</li>)}</ul>}
      <p className="hint small">Só propriedades nativas do dimension_type 1.21.1. Gravidade, velocidade do tempo e efeitos de ambiente personalizados exigem Java (não suportados).</p>
    </fieldset>
  );
}
