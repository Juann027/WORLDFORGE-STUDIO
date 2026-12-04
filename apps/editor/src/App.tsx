import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { binaryResources, dimensionSeed, isTerrainDimension, createProject, sha256, previewDatapackFiles, previewWorldKey, serializeProject, type ModuleId, type Project, type TerrainDimension } from '@worldforge/project-core';
import { previewTerrain, type TerrainSample } from '@worldforge/worldgen';
import { historyReducer } from './state/history';
import { EditorCtx, type BridgeState, type EditorApi, type PreviewRequest, type Selection } from './state/context';
import { BridgeClient, BRIDGE_PROTOCOL, type ApplyStatus } from './lib/bridge';
import { DEFAULT_LIVE_PROFILES, matchesPreviewWorld } from './lib/livePreview';
import { toBase64, workspace } from './lib/workspace';
import { clampPanel, installCollapsibles, loadUi, saveUi, useDebounced, type UiPrefs } from './lib/ui';
import { MenuBar } from './components/MenuBar';
import { Hierarchy } from './components/Hierarchy';
import { Inspector } from './components/Inspector';
import { Viewport } from './components/Viewport';
import { AssetPalette } from './components/AssetPalette';
import { HistoryPanel } from './components/HistoryPanel';
import { StatusBar } from './components/StatusBar';
import { ModuleTabs, ModulePanel } from './components/ModulePanels';
import { Modal } from './components/Modal';

export const LS_RECOVERY = 'wf.autosave.recovery';
export const defaultProject = () => createProject({ id: 'ilhas', name: 'Ilhas Oceânicas', namespace: 'wf_islands', goal: 'Dimensão oceânica com ilhas para testes.' });
/** Guarda uma cópia de recuperação sob demanda (em erro ou conflito explícito). */
export function preserveAutosave(text: string, reason: string): string {
  const key = `${LS_RECOVERY}.${Date.now()}`;
  try { localStorage.setItem(key, text); localStorage.setItem(`${key}.reason`, reason); } catch { /* cota */ }
  return key;
}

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

const PREVIEW_LABELS: Record<string, string> = {
  leaving: 'Saindo do mundo descartável atual…',
  creating: 'Criando mundo descartável…',
  opening: 'Abrindo mundo descartável…',
  loading: 'Minecraft carregando worldgen…',
  arming: 'Aplicando perfil de preview…',
  preparing: 'Preparando chunks iniciais…',
  arriving: 'Teleportando com segurança…',
  closing: 'Encerrando preview e limpando tickets…',
};

export function App() {
  // 1.4.1 (recuperado de 1.3.0): sessão limpa e salvamento manual por padrão — sem autosave permanente nem polling em disco.
  const [history, dispatch] = useReducer(historyReducer, undefined, () => ({ past: [], present: { label: 'Nova sessão', project: defaultProject(), at: 0 }, future: [] }));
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
  const [previewSession, setPreviewSession] = useState<ApplyStatus | null>(null);
  const previewBusy = useRef(false);
  const previewCancel = useRef(false);
  const [activeBlockField, setActiveBlockField] = useState<string | null>(null);
  const [baseline, setBaseline] = useState<Project>(project);
  const baselineDirty = useRef(false);
  const [saved, setSaved] = useState(() => serializeProject(project));
  const [storageId, setStorageId] = useState<string | undefined>(undefined);
  const [workspaceOk, setWorkspaceOk] = useState(false);
  const [toast, setToast] = useState<{ msg: string; level: 'info' | 'error' } | null>(null);
  const [binLoading, setBinLoading] = useState(false);
  const [copyName, setCopyName] = useState<string | null>(null);
  const [leavePrompt, setLeavePrompt] = useState<((choice: 'save' | 'discard' | 'cancel') => void) | null>(null);
  const diskSha = useRef<string | null>(null);
  const saveBusy = useRef(false);
  const sessionToken = useRef(globalThis.crypto.randomUUID());
  const currentProject = useRef(project); currentProject.current = project;

  const notify = useCallback((msg: string, level: 'info' | 'error' = 'info') => { setToast({ msg, level }); setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 5000); }, []);

  useEffect(() => { workspace.available().then(setWorkspaceOk); }, []);

  // Restaura binários guardados somente para projetos persistidos (com storageId).
  useEffect(() => {
    if (!workspaceOk || !storageId) return;
    const token = sessionToken.current;
    let active = true;
    setBinLoading(true);
    (async () => {
      try {
        for (const a of project.assets) {
          if (!active || sessionToken.current !== token) return;
          if (!a.stored || (binariesRef.current.has(a.path) && sha256(binariesRef.current.get(a.path)!) === a.sha256)) continue;
          const b = await workspace.getAsset(storageId, a.path, a.sha256).catch(() => null);
          if (active && sessionToken.current === token && b && sha256(b) === a.sha256) binariesRef.current.set(a.path, b);
        }
      } finally {
        if (active && sessionToken.current === token) { setBinLoading(false); setBinVersion((v) => v + 1); }
      }
    })();
    return () => { active = false; };
  }, [workspaceOk, storageId, project.assets]);

  const serialized = useMemo(() => serializeProject(project), [project]);
  const dim = project.dimensions[selection.kind === 'dimension' ? selection.index : 0] ?? project.dimensions[0];
  const dimForPreview = useDebounced(dim, 120);
  const approx = useMemo(() => (dimForPreview && isTerrainDimension(dimForPreview) ? cachedPreview(dimForPreview, preview) : null), [dimForPreview, preview]);

  const bins = useMemo(() => Object.fromEntries(binariesRef.current), [binVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const binariesMissing = useMemo(() => binaryResources(project, bins).missing, [project, bins]);
  const binariesBlock = binLoading ? 'Binários (NBT) ainda carregando do workspace.' : binariesMissing.length ? `Binários ausentes ou com hash divergente: ${binariesMissing.join(', ')} — reimporte-os ou abra o projeto pelo workspace.` : null;
  const expectedKey = useMemo(() => (dim && !binariesBlock ? previewWorldKey(project, dim.id, bins) : null), [project, dim, bins, binariesBlock]);
  const world = bridge.status === 'on' && bridge.hello?.server.running ? bridge.hello.server.levelName : undefined;
  const ownWorld = (w?: string | null) => !!w && w.includes(`${project.meta.namespace.replace(/\./g, '_')}-`);
  const sync: EditorApi['sync'] = !world ? { state: 'none', expected: expectedKey }
    : matchesPreviewWorld(world, expectedKey) ? { state: 'synced', expected: expectedKey, world }
    : { state: ownWorld(world) ? 'outdated' : 'other', expected: expectedKey, world };
  const nativeStale = !!native && !!dim && native.dimension === dim.id && !matchesPreviewWorld(nativeWorld, expectedKey);

  const blockColors = useMemo(() => {
    const m: Record<string, string> = {};
    for (const a of project.assets) if (a.blockId && a.color && a.kind === 'texture' && !m[a.blockId]) m[a.blockId] = a.color;
    for (const [id, r] of Object.entries(project.contentRefs ?? {})) if (typeof r.color === 'string' && !m[id]) m[id] = r.color;
    return m;
  }, [project.assets, project.contentRefs]);

  const connectBridge = useCallback(async (url: string, token: string): Promise<BridgeClient> => {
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
      return client;
    } catch (e) {
      setBridge({ status: 'error', error: String((e as Error).message), blocks: new Set(), biomes: [], dimensions: [] });
      throw e;
    }
  }, [notify]);

  const refreshBridgeState = useCallback(async (client: BridgeClient) => {
    const hello = await client.hello();
    const dims = hello.server.running ? await client.registry('dimension').catch(() => []) : [];
    const biomes = hello.server.running ? await client.registry('biome').catch(() => []) : [];
    setBridge((b) => ({ ...b, status: 'on', client, hello, dimensions: dims, biomes }));
    return { hello, dims };
  }, []);

  /** Garante Bridge conectado: usa cliente atual, descobre session.json ou inicia o Managed Development Preview. */
  const ensureBridgeClient = useCallback(async (): Promise<{ client: BridgeClient; hello: NonNullable<BridgeState['hello']> }> => {
    if (bridge.status === 'on' && bridge.client && bridge.hello) return { client: bridge.client, hello: bridge.hello };
    if (!workspaceOk) throw new Error('Conecte o Bridge em Minecraft › Conectar ao Bridge…');
    setApplyStep('Verificando instância Minecraft…');
    let conn = await workspace.minecraftConnect(false);
    if (conn.state === 'connected' && conn.session) {
      const client = await connectBridge(conn.session.url, conn.session.token);
      return { client, hello: await client.hello() };
    }
    if (conn.state === 'external') {
      throw new Error(`Instância externa (${conn.instancePath}) não está em execução com o Bridge. Inicie o Minecraft pelo seu launcher ou limpe o caminho da instância externa para usar o Managed Development Preview.`);
    }
    setApplyStep('Preparando/iniciando Minecraft NeoForge (Managed Development Preview)…');
    await workspace.minecraftConnect(true);
    const deadline = Date.now() + 240_000;
    while (Date.now() < deadline) {
      if (previewCancel.current) throw new Error('Inicialização cancelada.');
      await new Promise((r) => setTimeout(r, 1500));
      conn = await workspace.minecraftConnect(false, true);
      if (conn.state === 'connected' && conn.session) {
        const client = await connectBridge(conn.session.url, conn.session.token);
        return { client, hello: await client.hello() };
      }
    }
    throw new Error('O Minecraft gerenciado não conectou ao Bridge no tempo limite.');
  }, [bridge, workspaceOk, connectBridge]);

  const runPreviewTransition = useCallback(async (client: BridgeClient, start: () => Promise<ApplyStatus>, onReady?: (st: ApplyStatus) => Promise<void>): Promise<ApplyStatus | null> => {
    if (previewBusy.current) return null;
    previewBusy.current = true;
    previewCancel.current = false;
    let sentCancel = false;
    try {
      let st = await start();
      setPreviewSession(st);
      const t0 = Date.now();
      while (!['ready', 'closed', 'idle', 'failed'].includes(st.state)) {
        if (previewCancel.current && st.id && !sentCancel) {
          sentCancel = true;
          setApplyStep('Cancelando preview e limpando tickets…');
          await client.cancelPreview(st.id).catch(() => undefined);
        }
        if (Date.now() - t0 > 240_000) throw new Error('O Minecraft não concluiu a preparação do preview em 4 min.');
        setApplyStep(PREVIEW_LABELS[st.state] ?? st.state);
        await new Promise((r) => setTimeout(r, 600));
        st = await client.applyStatus().catch(() => st);
        setPreviewSession(st);
      }
      if (st.state === 'failed') throw new Error(`Minecraft não abriu o mundo: ${st.error ?? 'erro desconhecido'}`);
      if (st.state === 'ready' && onReady) await onReady(st);
      if (st.state === 'closed') {
        await refreshBridgeState(client).catch(() => undefined);
        notify('Preview encerrado e tickets limpos.');
      }
      return st;
    } catch (e) {
      notify(String((e as Error).message), 'error');
      return null;
    } finally {
      previewBusy.current = false;
      previewCancel.current = false;
      setApplyStep(null);
    }
  }, [notify, refreshBridgeState]);

  const resetSession = useCallback((p: Project, label: string, persisted?: { id: string; sha256: string }) => {
    sessionToken.current = globalThis.crypto.randomUUID();
    diskSha.current = persisted?.sha256 ?? null;
    baselineDirty.current = false;
    setStorageId(persisted?.id);
    binariesRef.current.clear();
    setBinVersion((v) => v + 1);
    dispatch({ type: 'reset', project: p, label });
    setSaved(serializeProject(p));
    setBaseline(p);
    nativeAbort.current?.abort();
    setNative(null);
    setNativeJob(null);
    select({ kind: 'dimension', index: 0 });
    if (workspaceOk && persisted?.id) {
      const token = sessionToken.current;
      workspace.load(persisted.id, 'delta-base').then((b) => { if (b && token === sessionToken.current) setBaseline(b); }).catch(() => undefined);
    }
  }, [workspaceOk]);

  const encodeBinaries = () => Object.fromEntries([...binariesRef.current.entries()].map(([k, v]) => [k, toBase64(v)]));

  const saveProject = useCallback(async (asName?: string): Promise<boolean> => {
    if (saveBusy.current) return false;
    if (!workspaceOk) {
      notify('Workspace indisponível: use Exportar › Full Project.', 'error');
      return false;
    }
    if (asName === undefined && storageId && serialized === saved && !baselineDirty.current) return true;
    saveBusy.current = true;
    try {
      const next: Project = { ...project, meta: { ...project.meta, name: asName ?? project.meta.name, revision: project.meta.revision + 1 } };
      const res = await workspace.saveSession({
        project: serializeProject(next),
        storageId: asName === undefined ? storageId : undefined,
        expectedDisk: asName === undefined ? diskSha.current : null,
        binaries: encodeBinaries(),
        ...(baselineDirty.current || asName !== undefined || !storageId ? { baseline: serializeProject(baseline) } : {}),
      });
      baselineDirty.current = false;
      diskSha.current = res.sha256;
      setStorageId(res.storageId);
      const latest = currentProject.current;
      dispatch({ type: 'replace', project: latest === project ? next : { ...latest, meta: { ...latest.meta, revision: next.meta.revision, name: next.meta.name } } });
      setSaved(serializeProject(next));
      notify(`Projeto salvo (r${next.meta.revision} · id ${res.storageId.slice(0, 8)}…).`);
      return true;
    } catch (e) {
      notify(String((e as Error).message), 'error');
      return false;
    } finally {
      saveBusy.current = false;
    }
  }, [workspaceOk, storageId, serialized, saved, project, baseline, notify]);

  const canLeave = useCallback(async (forceDiscard = false): Promise<boolean> => {
    if (saveBusy.current || previewBusy.current || leavePrompt) return false;
    if (!forceDiscard && (serialized !== saved || baselineDirty.current)) {
      const choice = await new Promise<'save' | 'discard' | 'cancel'>((resolveChoice) => setLeavePrompt(() => resolveChoice));
      if (choice === 'cancel' || (choice === 'save' && !(await saveProject()))) return false;
    }
    if (previewSession?.id && previewSession.state === 'ready' && bridge.client) {
      const closed = await runPreviewTransition(bridge.client, () => bridge.client!.cancelPreview(previewSession.id));
      if (closed?.state !== 'closed') return false;
    }
    return true;
  }, [serialized, saved, leavePrompt, saveProject, previewSession, bridge.client, runPreviewTransition]);

  const api: EditorApi = {
    history, project,
    apply: (label, update) => dispatch({ type: 'apply', label, update }),
    undo: () => dispatch({ type: 'undo' }), redo: () => dispatch({ type: 'redo' }), jump: (index) => dispatch({ type: 'jump', index }),
    selection, select, module, setModule, bridge,
    connectBridge: async (url, token) => { await connectBridge(url, token); },
    disconnectBridge: () => { setPreviewSession(null); setBridge({ status: 'off', blocks: new Set(), biomes: [], dimensions: [] }); },
    binaries: binariesRef.current,
    addBinaries: (b) => { for (const [k, v] of Object.entries(b)) binariesRef.current.set(k, v); setBinVersion((v) => v + 1); },
    preview, setPreview: (p) => { nativeAbort.current?.abort(); setPreview(p); setNative(null); setNativeJob(null); },
    approx, native, nativeJob, applyStep, previewSession,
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
    previewInMinecraft: async (dimension, options = DEFAULT_LIVE_PROFILES.fast) => {
      const d = project.dimensions.find((x) => x.id === dimension);
      if (!d) return;
      if (binariesBlock) return notify(`Preview bloqueado: ${binariesBlock}`, 'error');
      let client: BridgeClient;
      let hello: NonNullable<BridgeState['hello']>;
      try {
        ({ client, hello } = await ensureBridgeClient());
      } catch (e) {
        setApplyStep(null);
        return notify(String((e as Error).message), 'error');
      }
      await runPreviewTransition(client, async () => {
        setApplyStep('Exportando datapack para preview…');
        const files = previewDatapackFiles(project, bins);
        const count = Object.keys(files).length;
        const textBytes = Object.values(files).reduce((n, v) => n + (typeof v === 'string' ? new TextEncoder().encode(v).length : 0), 0);
        if (count > 2048 || textBytes > 4 * 1024 * 1024) throw new Error('Preview excede 2048 arquivos ou 4 MiB de JSON. Exporte e teste em uma instância dedicada.');
        const supportsAdaptive = hello.operations.includes('POST /v1/preview/cancel');
        const previewOpts = supportsAdaptive ? { ...options, x: Math.trunc(preview.centerX), z: Math.trunc(preview.centerZ) } : undefined;
        return client.apply({ namespace: project.meta.namespace, dimension, seed: dimensionSeed(d), files, preview: previewOpts });
      }, async (st) => {
        const { dims } = await refreshBridgeState(client);
        if (!dims.includes(dimension)) throw new Error(`O mundo ${st.world} abriu, mas ${dimension} não foi carregada — veja o log do Minecraft (erros do datapack).`);
        if (!st.id) {
          for (let i = 0; ; i++) {
            try { await client.teleport(dimension, Math.trunc(preview.centerX), Math.trunc(preview.centerZ)); break; }
            catch (e) { if (i >= 10 || !String((e as Error).message).includes('nenhum jogador')) throw e; await new Promise((r) => setTimeout(r, 800)); }
          }
        }
        notify(`Preview disponível em ${dimension} (${st.world ?? 'mundo descartável'}).`);
      });
    },
    moveInPreview: async (dimension) => {
      const client = bridge.client;
      if (!client) return;
      const x = Math.trunc(preview.centerX), z = Math.trunc(preview.centerZ);
      if (!previewSession?.id || previewSession.state !== 'ready') {
        try { await client.teleport(dimension, x, z); notify(`Você está em ${dimension}.`); }
        catch (e) { notify(String((e as Error).message), 'error'); }
        return;
      }
      await runPreviewTransition(client, () => client.movePreview(dimension, x, z), async () => notify(`Você está em ${dimension}.`));
    },
    closePreview: async () => {
      const client = bridge.client;
      if (!client) return;
      if (previewBusy.current) {
        previewCancel.current = true;
        setApplyStep('Cancelando o preview…');
      } else if (previewSession?.id) {
        await runPreviewTransition(client, () => client.cancelPreview(previewSession.id));
      }
    },
    clearNative: () => setNative(null),
    sync, nativeStale,
    blockColors, activeBlockField, setActiveBlockField,
    baseline,
    markBaseline: () => { baselineDirty.current = true; setBaseline(project); notify('Base do Delta = estado atual (será gravada ao salvar).'); },
    workspaceOk, storageId, dirty: serialized !== saved, lastAutosave: null, notify, binariesBlock,
  };

  const lifecycle = {
    load: async (p: Project, label = 'Abrir projeto', persisted?: { id: string; sha256: string }) => {
      if (!(await canLeave())) return;
      resetSession(p, label, persisted);
    },
    save: async () => { await saveProject(); },
    saveAs: () => setCopyName(project.meta.name),
    close: async (discard = false) => {
      if (discard && !window.confirm('Descartar as alterações desta sessão temporária?')) return;
      if (!(await canLeave(discard))) return;
      resetSession(defaultProject(), 'Nova sessão');
      notify('Sessão descartada. Nenhum arquivo foi salvo.');
    },
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); dispatch({ type: 'undo' }); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); dispatch({ type: 'redo' }); }
      else if (k === 's') { e.preventDefault(); if (e.shiftKey) lifecycle.saveAs(); else void lifecycle.save(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Fechamento seguro da janela desktop Tauri (1.3.0–1.3.3): confirma alterações não salvas e fecha preview ativo antes de sair.
  useEffect(() => {
    (window as unknown as { __wfCloseHandler?: boolean }).__wfCloseHandler = true;
    const onClose = async () => { if (await canLeave()) window.location.assign('/desktop-exit'); };
    window.addEventListener('worldforge-close', onClose);
    return () => {
      delete (window as unknown as { __wfCloseHandler?: boolean }).__wfCloseHandler;
      window.removeEventListener('worldforge-close', onClose);
    };
  }, [canLeave]);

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
        {leavePrompt && (
          <Modal title="Salvar alterações antes de sair?" onClose={() => { leavePrompt('cancel'); setLeavePrompt(null); }}>
            <p className="hint">Há alterações não salvas nesta sessão. Escolha salvar no workspace, descartar ou cancelar.</p>
            <div className="row end">
              <button onClick={() => { leavePrompt('cancel'); setLeavePrompt(null); }}>Cancelar</button>
              <button className="danger" onClick={() => { leavePrompt('discard'); setLeavePrompt(null); }}>Descartar</button>
              <button className="primary" onClick={() => { leavePrompt('save'); setLeavePrompt(null); }}>Salvar</button>
            </div>
          </Modal>
        )}
        {copyName !== null && (
          <Modal title="Salvar como (identidade independente)" onClose={() => setCopyName(null)}>
            <p className="hint">Cria uma cópia independente no workspace (novo ID de armazenamento). Namespaces e ResourceLocations do Minecraft permanecem inalterados.</p>
            <label>Nome do projeto<input value={copyName} onChange={(e) => setCopyName(e.target.value)} /></label>
            <div className="row end">
              <button onClick={() => setCopyName(null)}>Cancelar</button>
              <button className="primary" disabled={!copyName.trim()} onClick={async () => { if (await saveProject(copyName.trim())) setCopyName(null); }}>Salvar cópia</button>
            </div>
          </Modal>
        )}
        {toast && <div className={`toast ${toast.level}`} onClick={() => setToast(null)}>{toast.msg}</div>}
      </div>
    </EditorCtx.Provider>
  );
}
