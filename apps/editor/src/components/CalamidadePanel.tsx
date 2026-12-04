import { useState } from 'react';
import { sceneDefaults, sceneProperties, type Scene } from '@worldforge/calamidade';
import { calamidadeAddon, createWorldgen } from '@worldforge/project-core';
import { downloadZip } from '../lib/files';
import { useEditor } from '../state/context';

const labels = {
  dimension:'Dimensão', sky:'Ativar perfil de céu', skyTop:'Cor do zênite', horizon:'Cor do horizonte',
  stars:'Estrelas', color:'Cor do efeito', duration:'Duração (ticks)', radius:'Raio (blocos)',
  light:'Luz pontual', fog:'Névoa durante o efeito', crater:'Raio da cratera (0 desativa)',
  worldEvent:'Permitir evento dimensional', boss:'Permitir fase de boss a 50% de vida',
  geometry:'Geometria (.geo.json)', texture:'Textura (.png)', modelMode:'Posição do modelo',
};
export function CalamidadePanel() {
  const ed = useEditor();
  const [selected, select] = useState('');
  const [newId, setId] = useState('');
  const mod = ed.project.modules.calamidade;
  const scenes = mod.scenes ?? [];
  const scene = scenes.find(s => s.id === selected) ?? scenes[0];
  const update = (key: keyof typeof labels, value: string | boolean | number) => ed.apply(labels[key], p => {
    const c = structuredClone(p);
    Object.assign(c.modules.calamidade.scenes!.find(s => s.id === scene.id)!, { [key]: value });
    return c;
  });
  const installed = ed.bridge.hello?.mods.find(m => m.id === 'calamidade_awakening');
  const addonInstalled = ed.bridge.hello?.mods.some(m => m.id === 'worldforge_scenes');
  const dims = [...new Set([...ed.project.dimensions.map(d => d.id), ...ed.bridge.dimensions, 'minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end'])];
  return <section className="module-panel"><h2>Calamidade Awakening</h2>
    <p>Motor alvo 0.17.1 · {ed.bridge.hello ? installed?.version ?? 'ausente na instância' : 'Bridge desconectado'}</p>
    <label><input type="checkbox" checked={mod.enabled} onChange={e => {
      const enabled = e.target.checked;
      ed.apply('Habilitar módulo Calamidade', p => ({...p, modules:{...p.modules, calamidade:{...p.modules.calamidade, enabled}}}));
    }}/> Habilitar Calamidade</label>
    <label>ID da nova cena <input value={newId} placeholder="aurora" onChange={e => setId(e.target.value)} /></label>
    <button disabled={!/^[a-z0-9_]{1,48}$/.test(newId) || scenes.some(s => s.id === newId) || scenes.length >= 128}
      onClick={() => { ed.apply('Criar cena', p => createWorldgen(p, 'calamidade_scene', newId,
        { dimension:p.dimensions[0]?.id ?? sceneDefaults.dimension })); select(newId); setId(''); }}>Criar cena</button>
    {scene && <><label>Cena <select value={scene.id} onChange={e => select(e.target.value)}>
      {scenes.map(s => <option key={s.id}>{s.id}</option>)}</select></label>
    <datalist id="cal-dimensions">{dims.map(d => <option key={d} value={d}/>)}</datalist>
    <fieldset>{(Object.keys(labels) as (keyof typeof labels)[]).map(key => {
      const field = sceneProperties[key], value: Scene[typeof key] = scene[key];
      return <label key={key} style={{display:'block'}}>{labels[key]} {' '}
        {typeof value === 'boolean' ? <input type="checkbox" checked={value} onChange={e => update(key,e.target.checked)} /> :
          'enum' in field ? <select value={value} onChange={e => update(key,e.target.value)}>{field.enum.map(s => <option key={s}>{s}</option>)}</select> :
          ['color','skyTop','horizon'].includes(key) ? <input type="color" value={'#'+Number(value).toString(16).padStart(6,'0')}
            onChange={e => update(key,parseInt(e.target.value.slice(1),16))} /> :
          'minimum' in field ? <input type="number" min={field.minimum} max={field.maximum} value={value}
            onChange={e => {if (e.target.value && e.target.validity.valid) update(key,e.target.valueAsNumber);}} /> :
          <input list={key === 'dimension' ? 'cal-dimensions' : undefined} value={value} onChange={e => update(key,e.target.value)} />}</label>;
    })}</fieldset>
    <button onClick={() => ed.apply('Remover cena', p => {const c=structuredClone(p);
      c.modules.calamidade.scenes=c.modules.calamidade.scenes!.filter(s=>s.id!==scene.id); return c;})}>Remover cena</button>
    <button onClick={async () => {try {await downloadZip(ed.project.meta.id+'-scenes.jar',
      calamidadeAddon(ed.project,Object.fromEntries(ed.binaries)));} catch(e){ed.notify((e as Error).message,'error');}}}>Exportar addon (.jar)</button>
    <p>Instale o addon na pasta mods do cliente e servidor e reinicie o jogo. Na dimensão {scene.dimension}, use:</p>
    <ul><li><code>/wfscene {scene.id} play</code></li>
      {scene.worldEvent && <li><code>/wfscene {scene.id} event</code></li>}
      {scene.boss && <li><code>/wfscene {scene.id} boss &lt;entidade&gt;</code></li>}</ul>
    {ed.bridge.hello && <p className="hint">{addonInstalled ? 'Addon detectado. Reexporte e reinicie após alterar cenas.' : 'Addon ainda não instalado nesta instância.'}</p>}
    {ed.bridge.hello && <button disabled={!addonInstalled || installed?.version !== '0.17.1' || !ed.project.dimensions.some(d => d.id === scene.dimension)}
      onClick={() => ed.previewInMinecraft(scene.dimension)}>▶ Abrir dimensão no Minecraft</button>}</>}
  </section>;
}
