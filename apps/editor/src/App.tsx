import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createProject, serializeProject, type ModuleId, type Project } from '@worldforge/project-core';
import { previewOceanIslands, type TerrainSample } from '@worldforge/worldgen';
import { historyReducer } from './state/history';
import { EditorCtx, type BridgeState, type EditorApi, type PreviewRequest, type Selection } from './state/context';
import { BridgeClient, BRIDGE_PROTOCOL } from './lib/bridge';
import { workspace } from './lib/workspace';
import { MenuBar } from './components/MenuBar';
import { Hierarchy } from './components/Hierarchy';
import { Inspector } from './components/Inspector';
import { Viewport } from './components/Viewport';
import { AssetPalette } from './components/AssetPalette';
import { HistoryPanel } from './components/HistoryPanel';
import { StatusBar } from './components/StatusBar';
import { ModuleTabs, ModulePanel } from './components/ModulePanels';

const LS_LAST = 'wf.lastProject';
const LS_AUTOSAVE = 'wf.autosave';
const initialProject = (): Project => {
  try { const t = localStorage.getItem(LS_AUTOSAVE); if (t) return JSON.parse(t) as Project; } catch { /* sem autosave */ }
  return createProject({ id: 'ilhas', name: 'Ilhas Oceânicas', namespace: 'wf_islands', goal: 'Dimensão oceânica com ilhas para testes.' });
};

export function App() {
  const [history, dispatch] = useReducer(historyReducer, undefined, () => ({ past: [], present: { label: 'Abrir projeto', project: initialProject(), at: 0 }, future: [] }));
  const project = history.present.project;
  const [selection, select] = useState<Selection>({ kind: 'dimension', index: 0 });
  const [module, setModule] = useState<ModuleId>('terrain');
  const [bridge, setBridge] = useState<BridgeState>({ status: 'off', blocks: new Set(), biomes: [], dimensions: [] });
  const binariesRef = useRef(new Map<string, Uint8Array>());
  const [binVersion, setBinVersion] = useState(0);
  const [preview, setPreview] = useState<PreviewRequest>({ centerX: 0, centerZ: 0, size: 512, step: 4 });
  const [native, setNative] = useState<TerrainSample | null>(null);
  const [nativeBusy, setNativeBusy] = useState(false);
  const [activeBlockField, setActiveBlockField] = useState<string | null>(null);
  const [baseline, setBaseline] = useState<Project>(project);
  const [saved, setSaved] = useState(() => serializeProject(project));
  const [workspaceOk, setWorkspaceOk] = useState(false);
  const [lastAutosave, setLastAutosave] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; level: 'info' | 'error' } | null>(null);

  const notify = useCallback((msg: string, level: 'info' | 'error' = 'info') => { setToast({ msg, level }); setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 5000); }, []);

  useEffect(() => { workspace.available().then(setWorkspaceOk); }, []);

  // Ao abrir o editor com workspace, carrega a base do Delta salva (se existir).
  useEffect(() => { if (workspaceOk) workspace.load(project.meta.id, 'delta-base').then((b) => b && setBaseline(b)); }, [workspaceOk, project.meta.id]);

  // Autosave local (debounce): navegador sempre; disco quando a API de workspace existe.
  const serialized = useMemo(() => serializeProject(project), [project]);
  useEffect(() => {
    const t = setTimeout(() => {
      try { localStorage.setItem(LS_AUTOSAVE, serialized); localStorage.setItem(LS_LAST, project.meta.id); } catch { /* cota */ }
      if (workspaceOk) workspace.save(project, 'autosave').catch(() => undefined);
      setLastAutosave(Date.now());
    }, 800);
    return () => clearTimeout(t);
  }, [serialized, workspaceOk, project]);

  const dim = project.dimensions[selection.kind === 'dimension' ? selection.index : 0] ?? project.dimensions[0];
  const approx = useMemo(() => (dim ? previewOceanIslands(dim.id, dim.preset.params, preview) : null), [dim, preview]);

  const blockColors = useMemo(() => {
    const m: Record<string, string> = {};
    for (const a of project.assets) if (a.blockId && a.color && a.kind === 'texture' && !m[a.blockId]) m[a.blockId] = a.color;
    return m;
  }, [project.assets]);

  const connectBridge = useCallback(async (url: string, token: string) => {
    setBridge((b) => ({ ...b, status: 'connecting', error: undefined }));
    try {
      const client = new BridgeClient(url, token);
      const hello = await client.hello();
      if (hello.protocol !== BRIDGE_PROTOCOL) throw new Error(`Protocolo ${hello.protocol} ≠ ${BRIDGE_PROTOCOL}`);
      const blocks = new Set(await client.registry('block'));
      const running = hello.server.running;
      const biomes = running ? await client.registry('biome') : [];
      const dimensions = running ? await client.registry('dimension') : [];
      setBridge({ status: 'on', client, hello, blocks, biomes, dimensions });
      localStorage.setItem('wf.bridge', JSON.stringify({ url, token }));
      notify(`Conectado: Minecraft ${hello.minecraft} · ${hello.mods.length} mods · ${blocks.size} blocos`);
    } catch (e) {
      setBridge({ status: 'error', error: String((e as Error).message), blocks: new Set(), biomes: [], dimensions: [] });
    }
  }, [notify]);

  const api: EditorApi = {
    history, project,
    apply: (label, update) => dispatch({ type: 'apply', label, update }),
    undo: () => dispatch({ type: 'undo' }), redo: () => dispatch({ type: 'redo' }), jump: (index) => dispatch({ type: 'jump', index }),
    selection, select, module, setModule, bridge, connectBridge,
    disconnectBridge: () => setBridge({ status: 'off', blocks: new Set(), biomes: [], dimensions: [] }),
    binaries: binariesRef.current,
    addBinaries: (b) => { for (const [k, v] of Object.entries(b)) binariesRef.current.set(k, v); setBinVersion(binVersion + 1); },
    preview, setPreview: (p) => { setPreview(p); setNative(null); },
    approx, native, nativeBusy,
    requestNative: async (dimension) => {
      if (!bridge.client) return;
      setNativeBusy(true);
      try { setNative(await bridge.client.sample(dimension, preview.centerX, preview.centerZ, preview.size, preview.step)); }
      catch (e) { notify(String((e as Error).message), 'error'); }
      finally { setNativeBusy(false); }
    },
    clearNative: () => setNative(null),
    blockColors, activeBlockField, setActiveBlockField,
    baseline,
    markBaseline: () => { setBaseline(project); if (workspaceOk) workspace.save(project, 'delta-base').catch(() => undefined); notify('Base do Delta = estado atual.'); },
    workspaceOk, dirty: serialized !== saved, lastAutosave, notify,
  };

  // Expostos ao MenuBar para abrir/salvar sem reexplorar o estado.
  const lifecycle = {
    load: async (p: Project, label = 'Abrir projeto') => {
      dispatch({ type: 'reset', project: p, label });
      setSaved(serializeProject(p)); setBaseline(p); setNative(null); select({ kind: 'dimension', index: 0 });
      binariesRef.current.clear();
      if (workspaceOk) {
        const base = await workspace.load(p.meta.id, 'delta-base');
        if (base) setBaseline(base);
        for (const a of p.assets) if (a.stored) { const b = await workspace.getAsset(p.meta.id, a.path); if (b) binariesRef.current.set(a.path, b); }
        setBinVersion((v) => v + 1);
      }
    },
    save: async () => {
      const next = { ...project, meta: { ...project.meta, revision: project.meta.revision + 1 } };
      dispatch({ type: 'replace', project: next });
      if (workspaceOk) { await workspace.save(next); notify(`Salvo: workspace/projects/${next.meta.id} (r${next.meta.revision})`); }
      else notify('Workspace indisponível: salvo só no autosave do navegador. Use Exportar › Full Project.');
      setSaved(serializeProject(next));
    },
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); dispatch({ type: 'undo' }); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); dispatch({ type: 'redo' }); }
      else if (k === 's') { e.preventDefault(); lifecycle.save(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    try { const s = localStorage.getItem('wf.bridge'); if (s) { const { url, token } = JSON.parse(s); connectBridge(url, token).catch(() => undefined); } } catch { /* nada salvo */ }
  }, [connectBridge]);

  return (
    <EditorCtx.Provider value={api}>
      <div className="app">
        <MenuBar lifecycle={lifecycle} />
        <aside className="left">
          <Hierarchy />
          <AssetPalette />
        </aside>
        <main className="center">
          <ModuleTabs />
          {module === 'terrain' ? <Viewport /> : <ModulePanel />}
        </main>
        <aside className="right">
          <Inspector />
          <HistoryPanel />
        </aside>
        <StatusBar />
        {toast && <div className={`toast ${toast.level}`} onClick={() => setToast(null)}>{toast.msg}</div>}
      </div>
    </EditorCtx.Provider>
  );
}
