import { lazy, Suspense, useEffect, useState } from 'react';
import { createProject, duplicateProject, parseProject, type Project } from '@worldforge/project-core';
import { useEditor } from '../state/context';
import { workspace } from '../lib/workspace';
const PortableDialog=lazy(()=>import('./PortableDialog').then(m=>({default:m.PortableDialog})));
import { Modal } from './Modal';
import { ExportDialog, type ExportKind } from './ExportDialog';
import { BridgeDialog } from './BridgeDialog';
import { ApplyDialog, TestWorldsDialog, WorkspaceDialog } from './ManageDialogs';
import { AiIntegrationDialog } from './AiIntegrationDialog';

interface Lifecycle {
  load(p: Project, label?: string, persisted?: { id: string; sha256: string }): Promise<void>;
  save(): Promise<void>;
  saveAs(): void;
  close(discard?: boolean): Promise<void>;
}
type Dialog = 'kit' | 'blueprint' | 'ai' | null | 'new' | 'open' | 'duplicate' | 'bridge' | 'worlds' | 'workspace' | 'apply' | { export: ExportKind };

export function MenuBar({ lifecycle }: { lifecycle: Lifecycle }) {
  const ed = useEditor();
  const [menu, setMenu] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  useEffect(() => {
    const close = () => setMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const openFile = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      try { await lifecycle.load(parseProject(await f.text()), `Abrir ${f.name}`); } catch (e) { ed.notify(String((e as Error).message), 'error'); }
    };
    inp.click();
  };

  const item = (label: string, action: () => void, opts: { key?: string; disabled?: boolean } = {}) => (
    <button className="menu-item" disabled={opts.disabled} onClick={() => { setMenu(null); action(); }}>
      <span>{label}</span>{opts.key && <kbd>{opts.key}</kbd>}
    </button>
  );
  const top = (id: string, label: string, children: React.ReactNode) => (
    <div className="menu" onClick={(e) => e.stopPropagation()}>
      <button className={`menu-top ${menu === id ? 'open' : ''}`} onClick={() => setMenu(menu === id ? null : id)} onMouseEnter={() => menu && setMenu(id)}>{label}</button>
      {menu === id && <div className="menu-drop">{children}</div>}
    </div>
  );

  return (
    <header className="menubar">
      <span className="brand">⛰ WorldForge <small>1.4.1</small></span>
      {top('project', 'Projeto', <>
        {item('Novo…', () => setDialog('new'))}
        {item('Abrir do workspace…', () => setDialog('open'), { disabled: !ed.workspaceOk })}
        {item('Abrir arquivo…', openFile)}
        {item('Importar AI Blueprint / pacote de assets…', () => setDialog('blueprint'))}
        <hr />
        {item('Salvar', () => void lifecycle.save(), { key: 'Ctrl+S', disabled: !ed.workspaceOk })}
        {item('Salvar como…', () => lifecycle.saveAs(), { key: 'Ctrl+Shift+S', disabled: !ed.workspaceOk })}
        {item('Duplicar…', () => setDialog('duplicate'))}
        {item('Descartar sessão', () => void lifecycle.close(true))}
        <hr />
        {item('Workspace e instância…', () => setDialog('workspace'), { disabled: !ed.workspaceOk })}
      </>)}
      {top('edit', 'Editar', <>
        {item('Desfazer', ed.undo, { key: 'Ctrl+Z', disabled: !ed.history.past.length })}
        {item('Refazer', ed.redo, { key: 'Ctrl+Y', disabled: !ed.history.future.length })}
      </>)}
      {top('export', 'Exportar', <>
        {item('Minecraft Export (datapack)', () => setDialog({ export: 'minecraft' }))}
        {item('Addon Calamidade (.jar)…', () => ed.setModule('calamidade'))}
        {item('Full Project', () => setDialog({ export: 'full' }))}
        {item('AI Creation Kit…', () => setDialog('kit'))}
        {item('AI Context', () => setDialog({ export: 'ai' }))}
        {item('Delta (base → atual)', () => setDialog({ export: 'delta' }))}
        {item('Só modificados (worldgen importado)', () => setDialog({ export: 'modified' }))}
        {item('Recursos do mod consumidor', () => setDialog({ export: 'mod' }))}
        {item('Patch portátil (worldforge-patch)', () => setDialog({ export: 'patch' }))}
        <hr />
        {item('Marcar estado atual como base do Delta', ed.markBaseline)}
        {item('Aplicar em projeto consumidor…', () => setDialog('apply'), { disabled: !ed.workspaceOk || !ed.storageId || ed.dirty })}
      </>)}
      {top('mc', 'Minecraft', <>
        {item(ed.bridge.status === 'on' ? 'Conexão…' : 'Conectar ao Bridge…', () => setDialog('bridge'))}
        {item('Mundos de teste…', () => setDialog('worlds'), { disabled: ed.bridge.status !== 'on' })}
        {item('Instância e runtime…', () => setDialog('workspace'), { disabled: !ed.workspaceOk })}
        {item('Desconectar', ed.disconnectBridge, { disabled: ed.bridge.status !== 'on' })}
      </>)}
      <button className="menu-top" onClick={() => setDialog('ai')} title="API HTTP local, configuração MCP, permissões, propostas e troca portátil">IA & API</button>
      <span className="menubar-title">{ed.project.meta.name}{ed.dirty ? ' •' : ''} <small>{ed.project.meta.namespace} · {ed.storageId ? `r${ed.project.meta.revision}` : 'sessão temporária'}</small></span>
      <button className={`conn-pill ${ed.bridge.status}`} onClick={() => setDialog('bridge')}>
        ● {ed.bridge.status === 'on' ? `MC ${ed.bridge.hello?.minecraft}${ed.bridge.hello?.server.running ? ` · ${ed.bridge.hello.server.levelName}` : ' · menu'}` : ed.bridge.status === 'connecting' ? 'conectando…' : ed.bridge.status === 'error' ? 'erro no Bridge' : 'Minecraft desconectado'}
      </button>
      {(dialog === 'kit' || dialog === 'blueprint') && <Suspense fallback={null}><PortableDialog kit={dialog === 'kit'} close={()=>setDialog(null)} load={(p, label) => lifecycle.load(p, label)}/></Suspense>}
      {dialog === 'ai' && <AiIntegrationDialog onClose={() => setDialog(null)} onOpenKit={() => setDialog('kit')} onOpenBlueprint={() => setDialog('blueprint')} onOpenProposals={() => ed.setModule('worldgen')} />}
      {dialog === 'new' && <NewDialog onClose={() => setDialog(null)} onCreate={(p) => void lifecycle.load(p, 'Novo projeto')} />}
      {dialog === 'open' && <OpenDialog onClose={() => setDialog(null)} onOpen={(p, id, sha) => void lifecycle.load(p, undefined, { id, sha256: sha })} />}
      {dialog === 'duplicate' && <DuplicateDialog onClose={() => setDialog(null)} onDone={(p, id, sha) => void lifecycle.load(p, 'Duplicar projeto', id && sha ? { id, sha256: sha } : undefined)} />}
      {dialog === 'bridge' && <BridgeDialog onClose={() => setDialog(null)} />}
      {dialog === 'worlds' && <TestWorldsDialog onClose={() => setDialog(null)} />}
      {dialog === 'workspace' && <WorkspaceDialog onClose={() => setDialog(null)} />}
      {dialog === 'apply' && <ApplyDialog onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === 'object' && <ExportDialog kind={dialog.export} onClose={() => setDialog(null)} />}
    </header>
  );
}

function NewDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (p: Project) => void }) {
  const [name, setName] = useState('Ilhas Oceânicas');
  const [ns, setNs] = useState('wf_islands');
  const [goal, setGoal] = useState('');
  const id = ns.replace(/[^a-z0-9_-]/g, '_');
  const [err, setErr] = useState('');
  return (
    <Modal title="Novo projeto" onClose={onClose}>
      <label>Nome<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Namespace (ResourceLocation)<input value={ns} onChange={(e) => setNs(e.target.value.toLowerCase())} /></label>
      <label>Objetivo (vai para o AI Context)<textarea rows={2} value={goal} onChange={(e) => setGoal(e.target.value)} /></label>
      <p className="hint">Preset inicial: dimensão oceânica com ilhas <code>{ns}:islands</code>. ID do projeto: <code>{id}</code>.</p>
      {err && <p className="err">{err}</p>}
      <div className="row end"><button className="primary" onClick={() => { try { onCreate(createProject({ id, name, namespace: ns, goal })); onClose(); } catch (e) { setErr(String((e as Error).message)); } }}>Criar</button></div>
    </Modal>
  );
}

function OpenDialog({ onClose, onOpen }: { onClose: () => void; onOpen: (p: Project, id: string, sha: string) => void }) {
  const ed = useEditor();
  const [list, setList] = useState<{ id: string; name: string; revision: number }[] | null>(null);
  useEffect(() => { workspace.list().then(setList).catch((e) => ed.notify(String(e.message), 'error')); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal title="Abrir projeto (workspace/projects)" onClose={onClose}>
      {!list ? <p>Carregando…</p> : list.length === 0 ? <p className="hint">Nenhum projeto salvo ainda.</p> : (
        <ul className="pick">{list.map((p) => <li key={p.id}><button onClick={async () => { const opened = await workspace.open(p.id); onOpen(opened.project, p.id, opened.sha256); onClose(); }}>{p.name} <small>{p.id} · r{p.revision}</small></button></li>)}</ul>
      )}
    </Modal>
  );
}

function DuplicateDialog({ onClose, onDone }: { onClose: () => void; onDone: (p: Project, id?: string, sha?: string) => void }) {
  const ed = useEditor();
  const [id, setId] = useState(`${ed.project.meta.id}_copia`);
  const [name, setName] = useState(`${ed.project.meta.name} (cópia)`);
  return (
    <Modal title="Duplicar projeto" onClose={onClose}>
      <label>Novo ID<input value={id} onChange={(e) => setId(e.target.value.toLowerCase())} /></label>
      <label>Novo nome<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="row end"><button className="primary" onClick={async () => {
        try {
          if (!/^[a-z0-9_-]+$/.test(id)) throw new Error('ID: a-z 0-9 _ -');
          const p = duplicateProject(ed.project, id, name);
          if (ed.workspaceOk && ed.storageId) { await workspace.copyAssets(ed.storageId, id); await workspace.save(p); }
          const sha = ed.workspaceOk && ed.storageId ? await workspace.projectSha(p.meta.id) ?? undefined : undefined;
          onDone(p, sha ? p.meta.id : undefined, sha); onClose();
        } catch (e) { ed.notify(String((e as Error).message), 'error'); }
      }}>Duplicar</button></div>
    </Modal>
  );
}
