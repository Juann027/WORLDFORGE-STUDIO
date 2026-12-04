import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { binaryResources, dimensionSeed, isTerrainDimension, createProject, parseProject, sha256, minecraftExport, previewDatapackFiles, previewWorldKey, serializeProject, type ModuleId, type Project, type TerrainDimension } from '@worldforge/project-core';
import { previewTerrain, type TerrainSample } from '@worldforge/worldgen';
import { historyReducer } from './state/history';
import { EditorCtx, type BridgeState, type EditorApi, type PreviewRequest, type Selection } from './state/context';
import { BridgeClient, BRIDGE_PROTOCOL, type ApplyStatus } from './lib/bridge';
import { workspace } from './lib/workspace';
import { clampPanel, installCollapsibles, loadUi, saveUi, useDebounced, type UiPrefs } from './lib/ui';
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
export const LS_RECOVERY = 'wf.autosave.recovery';
export const defaultProject = () => createProject({ id: 'ilhas', name: 'Ilhas Oceânicas', namespace: 'wf_islands', goal: 'Dimensão oceânica com ilhas para testes.' });
/** Guarda o texto bruto de um autosave irrecuperável (nunca sobrescrito em silêncio): wf.autosave.recovery.<epoch>. */
export function preserveAutosave(text: string, reason: string): string {
  const key = `${LS_RECOVERY}.${Date.now()}`;
  try { localStorage.setItem(key, text); localStorage.setItem(`${key}.reason`, reason); } catch { /* cota: o texto segue em wf.autosave até o próximo autosave */ }
  return key;
}
let startupNotice: string | null = null;
/** Autosave pelas migrações de parseProject (projetos 0.1–0.6.1). Inválido → preservado para recuperação + projeto novo. */
let initialCache: Project | null = null; // StrictMode inicializa duas vezes: uma única leitura/preservação
const initialProject = (): Project => (initialCache ??= loadInitialProject());
const loadInitialProject = (): Project => {
  let t: string | null = null;
  try { t = localStorage.getItem(LS_AUTOSAVE); } catch { /* armazenamento bloqueado */ }
  if (!t) return defaultProject();
  try { return parseProject(t); }
  catch (e) {
    const key = preserveAutosave(t, String((e as Error).message));
    startupNotice = `Autosave incompatível (${(e as Error).message}). Cópia preservada em localStorage["${key}"]; iniciado projeto novo.`;
    return defaultProject();
  }
};

const previewCache = new Map<string, TerrainSample>();
function cachedPreview(d: TerrainDimension, req: PreviewRequest): TerrainSample {
  const k = `${d.id}|${d.preset.type}|${JSON.stringify(d.preset.params)}|${req.centerX},${req.centerZ},${req.size},${req.step}`;
  let s = previewCache.get(k);
  if (!s) { s = previewTerrain(d.preset.type, d.id, d.preset.params, req); previewCache.set(k, s); if (previewCache.size > 8) previewCache.delete(previewCache.keys().next().value!); }
  return s;
}

/** Alça de redimensionamento de painel lateral (largura persistida em wf.ui). */
function Splitter({ side, width, onChange }: { side: 'left' | 'right'; width: number; onChange: (w: number) => void }) {
  const [drag, setDrag] = useState(false);
  return <div className={`splitter ${drag ? 'drag' : ''}`} title="Arraste para redimensionar · duplo clique = padrão" onDoubleClick={() => onChange(side === 'left' ? 260 : 320)} onMouseDown={(e) => {
    e.preventDefault(); setDrag(true);
    const x0 = e.clientX, w0 = width;
    const move = (ev: MouseEvent) => onChange(clampPanel(w0 + (side === 'left' ? ev.clientX - x0 : x0 - ev.clientX)));
    const up = () => { setDrag(false); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  }} />;
}

export function App() {
  const [history, dispatch] = useReducer(historyReducer, undefined, () => ({ past: [], present: { label: 'Abrir projeto', project: initialProject(), at: 0 }, future: [] }));
  const project = history.present.project;
  const [selection, select] = useState<Selection>({ kind: 'dimension', index: 0 });
  const [ui, setUi] = useState(loadUi);
  const uiRef = useRef(ui); uiRef.current = ui;
  const updateUi = useCallback((patch: Partial<UiPrefs>) => setUi((u) => { const n = { ...u, ...patch }; saveUi(n); return n; }), []);
  const [module, setModuleRaw] = useState<ModuleId>(() => (ui.module as ModuleId) ?? 'terrain');
  const setModule = useCallback((m: ModuleId) => { setModuleRaw(m); updateUi({ module: m }); }, [updateUi]);
  const appRef = useRef<HTMLDivElement>(null);
  useEffect(() => appRef.current ? installCollapsibles(appRef.current, () => uiRef.current.collapsed, (collapsed) => updateUi({ collapsed })) : undefined, [updateUi]);
  const [bridge, setBridge] = useState<BridgeState>({ status: 'off', blocks: new Set(), biomes: [], dimensions: [] });
  const binariesRef = useRef(new Map<string, Uint8Array>());
  const [binVersion, setBinVersion] = useState(0);
  const [preview, setPreview] = useState<PreviewRequest>({ centerX: 0, centerZ: 0, size: 512, step: 4 });
  const [native, setNative] = useState<TerrainSample | null>(null);
  const [nativeWorld, setNativeWorld] = useState<string | null>(null);
  const [nativeJob, setNativeJob] = useState<EditorApi['nativeJob']>(null);
  const nativeAbort = useRef<AbortController | null>(null);
  const [applyStep, setApplyStep] = useState<string | null>(null);
  const [activeBlockField, setActiveBlockField] = useState<string | null>(null);
  const [baseline, setBaseline] = useState<Project>(project);
  const [saved, setSaved] = useState(() => serializeProject(project));
  const [workspaceOk, setWorkspaceOk] = useState(false);
  const [lastAutosave, setLastAutosave] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; level: 'info' | 'error' } | null>(() => (startupNotice ? { msg: startupNotice, level: 'error' } : null));
  /** Binários do projeto atual: carregando do workspace e/ou ausentes/divergentes (bloqueiam exports e Preview). */
  const [binLoading, setBinLoading] = useState(false);
  /** sha256 do worldforge.project.json no disco quando aberto/salvo por este editor (detecta gravação concorrente do MCP/CLI). */
  const diskSha = useRef<string | null>(null);
  const diskReady = useRef(false);
  const [external, setExternal] = useState(false);
  const saveBusy = useRef(false);
  const currentProject = useRef(project); currentProject.current = project;

  const notify = useCallback((msg: string, level: 'info' | 'error' = 'info') => { setToast({ msg, level }); setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 5000); }, []);

  useEffect(() => { workspace.available().then(setWorkspaceOk); }, []);

  /** Restaura do workspace os binários guardados do projeto, conferindo sha256 (bytes divergentes são descartados). */
  const restoreBinaries = useCallback(async (p: Project) => {
    setBinLoading(true);
    try {
      for (const a of p.assets) {
        if (!a.stored || (binariesRef.current.has(a.path) && sha256(binariesRef.current.get(a.path)!) === a.sha256)) continue;
        const b = await workspace.getAsset(p.meta.id, a.path, a.sha256).catch(() => null);
        if (currentProject.current.meta.id === p.meta.id && currentProject.current.assets.some(x=>x.path===a.path && x.sha256===a.sha256) && b && sha256(b) === a.sha256) binariesRef.current.set(a.path, b);
      }
    } finally { setBinLoading(false); setBinVersion((v) => v + 1); }
  }, []);
  // Inicialização: o autosave pode referenciar NBTs; recupera-os do workspace sem exigir reabrir o projeto.
  useEffect(() => { if (workspaceOk) restoreBinaries(project); }, [workspaceOk, project.assets]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!workspaceOk) return;
    let active = true;
    const check = async () => {
      try {
        const h = await workspace.projectSha(project.meta.id);
        if (!active || currentProject.current.meta.id !== project.meta.id) return;
        if (!diskReady.current) {
          let prior: { id: string; localSha: string; diskSha: string | null } | null = null;
          try { prior = JSON.parse(localStorage.getItem('wf.autosave.base') ?? 'null'); } catch { /* metadado legado/inválido */ }
          diskSha.current = prior?.id === project.meta.id && prior.localSha === sha256(serializeProject(project)) ? prior.diskSha : null;
          if (h && h === sha256(serializeProject(project))) diskSha.current = h;
          diskReady.current = true;
        }
        setExternal(h !== diskSha.current);
      } catch { /* conexão indisponível: mantém o hash esperado */ }
    };
    void check(); const timer = setInterval(check, 4000);
    return () => { active = false; clearInterval(timer); };
  }, [workspaceOk, project.meta.id]);

  // Ao abrir o editor com workspace, carrega a base do Delta salva (se existir).
  useEffect(() => { if (workspaceOk) workspace.load(project.meta.id, 'delta-base').then((b) => b && setBaseline(b)); }, [workspaceOk, project.meta.id]);

  // Autosave local (debounce): navegador sempre; disco quando a API de workspace existe.
  const serialized = useMemo(() => serializeProject(project), [project]);
  useEffect(() => {
    const t = setTimeout(() => {
      try { localStorage.setItem(LS_AUTOSAVE, serialized); localStorage.setItem(LS_LAST, project.meta.id); localStorage.setItem('wf.autosave.base', JSON.stringify({ id: project.meta.id, localSha: sha256(serialized), diskSha: diskSha.current })); } catch { /* cota */ }
      if (workspaceOk) workspace.save(project, 'autosave').catch(() => undefined);
      setLastAutosave(Date.now());
    }, 800);
    return () => clearTimeout(t);
  }, [serialized, workspaceOk, project]);

  const dim = project.dimensions[selection.kind === 'dimension' ? selection.index : 0] ?? project.dimensions[0];
  // 0.9.1: preview só depois que a edição para (debounce) + cache das últimas amostras (desfazer/refazer não recalcula).
  const dimForPreview = useDebounced(dim, 120);
  const approx = useMemo(() => (dimForPreview && isTerrainDimension(dimForPreview) ? cachedPreview(dimForPreview, preview) : null), [dimForPreview, preview]);

  // Sincronia: chave determinística do datapack atual × nome do mundo aberto (o Bridge nomeia wf-<ns>-<hash8>).
  const bins = useMemo(() => Object.fromEntries(binariesRef.current), [binVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const binariesMissing = useMemo(() => binaryResources(project, bins).missing, [project, bins]);
  const binariesBlock = binLoading ? 'Binários (NBT) ainda carregando do workspace.' : binariesMissing.length ? `Binários ausentes ou com hash divergente: ${binariesMissing.join(', ')} — reimporte-os ou abra o projeto pelo workspace.` : null;
  const expectedKey = useMemo(() => (dim && !binariesBlock ? previewWorldKey(project, dim.id, bins) : null), [project, dim, bins, binariesBlock]);
  const world = bridge.status === 'on' && bridge.hello?.server.running ? bridge.hello.server.levelName : undefined;
  const ownWorld = (w?: string | null) => !!w && w.includes(`${project.meta.namespace.replace(/\./g, '_')}-`);
  const sync: EditorApi['sync'] = !world ? { state: 'none', expected: expectedKey }
    : expectedKey && world.endsWith(expectedKey) ? { state: 'synced', expected: expectedKey, world }
    : { state: ownWorld(world) ? 'outdated' : 'other', expected: expectedKey, world };
  const nativeStale = !!native && !!dim && native.dimension === dim.id && !(expectedKey && nativeWorld?.endsWith(expectedKey));

  const blockColors = useMemo(() => {
    const m: Record<string, string> = {};
    // Lightweight Rendering: cor representativa reportada pelo Bridge (map color) para blocos de mods; texturas importadas têm prioridade.
    for (const a of project.assets) if (a.blockId && a.color && a.kind === 'texture' && !m[a.blockId]) m[a.blockId] = a.color;
    for (const [id, r] of Object.entries(project.contentRefs ?? {})) if (typeof r.color === 'string' && !m[id]) m[id] = r.color;
    return m;
  }, [project.assets, project.contentRefs]);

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
    addBinaries: (b) => { for (const [k, v] of Object.entries(b)) binariesRef.current.set(k, v); setBinVersion((v) => v + 1); },
    preview, setPreview: (p) => { nativeAbort.current?.abort(); setPreview(p); setNative(null); setNativeJob(null); },
    approx, native, nativeJob, applyStep,
    requestNative: async (dimension, mode) => {
      if (!bridge.client) return;
      nativeAbort.current?.abort();
      const ctl = new AbortController();
      nativeAbort.current = ctl;
      setNative(null);
      setNativeWorld(world ?? null);
      setNativeJob({ state: 'running', mode, startedAt: Date.now(), progress: 0 });
      try {
        const end = await bridge.client.runSample({ dimension, ...preview, mode }, (st) => {
          setNativeJob((j) => ({ ...j, ...st, mode, startedAt: j?.startedAt ?? Date.now() }));
          if (st.sample) setNative(st.sample);
        }, ctl.signal);
        if (end.state === 'timeout') notify(`Amostra ${mode} atingiu o limite do modo; mostrando a última passada completa.`, 'error');
        if (end.state === 'failed') notify(`Amostra falhou no Bridge: ${end.error}`, 'error');
        if (end.state === 'cancelled' && end.cancelReason && !ctl.signal.aborted) notify(`Amostra cancelada: ${end.cancelReason}`, 'error');
      } catch (e) {
        if (ctl.signal.aborted) setNativeJob((j) => (j ? { ...j, state: 'cancelled', cancelReason: 'cancelada pelo editor' } : j));
        else { setNativeJob((j) => (j ? { ...j, state: 'failed', error: String((e as Error).message) } : j)); notify(String((e as Error).message), 'error'); }
      }
    },
    cancelNative: () => nativeAbort.current?.abort(),
    previewInMinecraft: async (dimension) => {
      const client = bridge.client;
      const d = project.dimensions.find((x) => x.id === dimension);
      if (!client || !d) return;
      if (binariesBlock) return notify(`Preview bloqueado: ${binariesBlock}`, 'error');
      try {
        setApplyStep('Exportando datapack…');
        if (workspaceOk) await workspace.writeExport(project.meta.id, 'minecraft', minecraftExport(project, bins)).catch(() => undefined);
        const files = previewDatapackFiles(project, bins);
        const count = Object.keys(files).length, textBytes = Object.values(files).reduce((n,v) => n + (typeof v === 'string' ? new TextEncoder().encode(v).length : 0), 0);
        if (count > 2048 || textBytes > 4 * 1024 * 1024) throw new Error('Preview excede 2048 arquivos ou 4 MiB de JSON. Exporte e teste em uma instância dedicada.');
        let st: ApplyStatus = await client.apply({ namespace: project.meta.namespace, dimension, seed: dimensionSeed(d), files });
        const labels: Record<string, string> = {
          leaving: 'Saindo do mundo descartável atual…', creating: `Criando mundo descartável ${st.world}…`, opening: `Abrindo ${st.world}…`,
          loading: `Minecraft carregando ${st.world} (worldgen novo exige mundo novo no 1.21.1)…`,
        };
        const t0 = Date.now();
        while (st.state !== 'ready') {
          if (st.state === 'failed') throw new Error(`Minecraft não abriu o mundo: ${st.error ?? 'erro desconhecido'}`);
          if (Date.now() - t0 > 180000) throw new Error('O Minecraft não terminou de carregar o mundo em 3 min.');
          setApplyStep(labels[st.state] ?? st.state);
          await new Promise((r) => setTimeout(r, 700));
          st = await client.applyStatus().catch(() => st); // durante a troca de mundo o Bridge pode demorar a responder
        }
        setApplyStep(`Entrando em ${dimension}…`);
        const hello = await client.hello();
        const dims = await client.registry('dimension');
        setBridge((b) => ({ ...b, hello, dimensions: dims }));
        client.registry('biome').then((biomes) => setBridge((b) => ({ ...b, biomes }))).catch(() => undefined);
        if (!dims.includes(dimension)) throw new Error(`O mundo ${st.world} abriu, mas ${dimension} não foi carregada — veja o log do Minecraft (erros do datapack).`);
        for (let i = 0; ; i++) {
          try { await client.teleport(dimension, preview.centerX, preview.centerZ); break; }
          catch (e) { if (i >= 10 || !String((e as Error).message).includes('nenhum jogador')) throw e; await new Promise((r) => setTimeout(r, 1000)); }
        }
        notify(`Você está em ${dimension} no mundo ${st.world}${st.action === 'already-open' ? ' (mesmo datapack, mundo reaproveitado)' : ''}.`);
      } catch (e) {
        notify(String((e as Error).message), 'error');
      } finally {
        setApplyStep(null);
      }
    },
    clearNative: () => setNative(null),
    sync, nativeStale,
    blockColors, activeBlockField, setActiveBlockField,
    baseline,
    markBaseline: () => { setBaseline(project); if (workspaceOk) workspace.save(project, 'delta-base').catch(() => undefined); notify('Base do Delta = estado atual.'); },
    workspaceOk, dirty: serialized !== saved, lastAutosave, notify, binariesBlock,
  };

  // Expostos ao MenuBar para abrir/salvar sem reexplorar o estado.
  const lifecycle = {
    load: async (p: Project, label = 'Abrir projeto', expectedSha256?: string) => {
      if (saveBusy.current) throw new Error('Aguarde o término da gravação antes de abrir outro projeto.');
      if (serialized !== saved || external) { preserveAutosave(serialized, 'Troca de projeto'); if (workspaceOk) await workspace.save(project, 'autosave', undefined, true).catch(() => undefined); }
      diskSha.current = expectedSha256 ?? null; diskReady.current = true; setExternal(false);
      try { localStorage.setItem('wf.diskSha.' + p.meta.id, diskSha.current ?? 'absent'); } catch { /* armazenamento indisponível */ }
      dispatch({ type: 'reset', project: p, label });
      setSaved(serializeProject(p)); setBaseline(p); setNative(null); setNativeJob(null); select({ kind: 'dimension', index: 0 });
      binariesRef.current.clear(); setBinVersion((v) => v + 1);
      if (workspaceOk) {
        const base = await workspace.load(p.meta.id, 'delta-base');
        if (base) setBaseline(base);
        await restoreBinaries(p);
      }
    },
    save: async () => {
      if (saveBusy.current) return;
      if (workspaceOk && !diskReady.current) { notify('Aguarde a verificação do workspace.', 'error'); return; }
      saveBusy.current = true;
      try {
      const next = { ...project, meta: { ...project.meta, revision: project.meta.revision + 1 } };
      if (workspaceOk) {
        try { await workspace.save(next, 'project', diskSha.current); }
        catch (e) { notify(`${(e as Error).message} — salvo só no autosave; reabra o projeto do workspace para ver a versão do disco (MCP/CLI).`, 'error'); return; }
        diskSha.current = sha256(serializeProject(next));
        try { localStorage.setItem('wf.diskSha.' + next.meta.id, diskSha.current); } catch { /* armazenamento indisponível */ }
        setExternal(false);
        notify(`Salvo: workspace/projects/${next.meta.id} (r${next.meta.revision})`);
      }
      else notify('Workspace indisponível: salvo só no autosave do navegador. Use Exportar › Full Project.');
      const latest = currentProject.current;
      dispatch({ type: 'replace', project: latest === project ? next : { ...latest, meta: { ...latest.meta, revision: next.meta.revision } } });
      setSaved(serializeProject(next));
      } finally { saveBusy.current = false; }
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
      <div className="app" ref={appRef} style={{ gridTemplateColumns: `${ui.left}px 1fr ${ui.right}px` }}>
        <MenuBar lifecycle={lifecycle} />
        <aside className="left">
          <Splitter side="left" width={ui.left} onChange={(left) => updateUi({ left })} />
          <Hierarchy />
          <AssetPalette />
        </aside>
        <main className="center">
          <ModuleTabs />
          {module === 'terrain' ? <Viewport /> : <ModulePanel />}
        </main>
        <aside className="right">
          <Splitter side="right" width={ui.right} onChange={(right) => updateUi({ right })} />
          <Inspector />
          <HistoryPanel />
        </aside>
        <StatusBar />
        {external && <div className="toast error">Projeto alterado no disco. Alterações locais preservadas. <button onClick={() => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([serialized], { type: "application/json" })); a.download = project.meta.id + "-local.json"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }}>Baixar cópia local</button> <button onClick={async () => { if (!confirm("Abrir versão do disco? A cópia local ficará na recuperação.")) return; try { const opened = await workspace.open(project.meta.id); preserveAutosave(serialized, "Conflito externo"); await lifecycle.load(opened.project, "Abrir projeto", opened.sha256); } catch (e) { notify(String(e), "error"); } }}>Abrir disco</button></div>}
        {toast && <div className={`toast ${toast.level}`} onClick={() => setToast(null)}>{toast.msg}</div>}
      </div>
    </EditorCtx.Provider>
  );
}
