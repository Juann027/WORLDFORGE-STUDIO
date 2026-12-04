import { useEffect, useState } from 'react';
import { useEditor } from '../state/context';
import { BRIDGE_PROTOCOL, BridgeClient, type TestWorld, type WorldsList } from '../lib/bridge';
import { workspace, type CompactPlan, type ConsumerInfo, type WorkspaceConfig } from '../lib/workspace';
import { Modal } from './Modal';

const size = (b?: number) => b === undefined ? '—' : b > 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GiB` : b > 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MiB` : `${Math.ceil(b / 1024)} KiB`;
const STATE: Record<TestWorld['state'], string> = { disposable: 'descartável', protected: '🔒 protegido', open: '▶ aberto', unmarked: '⚠ sem marcador' };

/** Test Worlds Manager (0.9.1): mundos descartáveis da instância conectada. Excluir exige confirmação; o Bridge recusa o resto. */
export function TestWorldsDialog({ onClose }: { onClose: () => void }) {
  const ed = useEditor();
  const c = ed.bridge.client;
  const [list, setList] = useState<WorldsList | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState(0);
  const run = async (f: () => Promise<WorldsList | { list: WorldsList; refused: { name: string; reason: string }[]; deleted: string[] }>) => {
    setBusy(true);
    try {
      const r = await f();
      if ('list' in r) {
        setList(r.list);
        ed.notify(`Excluídos: ${r.deleted.length}${r.refused.length ? ` · recusados: ${r.refused.map((x) => `${x.name} (${x.reason})`).join('; ')}` : ''}`, r.refused.length ? 'error' : 'info');
      } else { setList(r); setDays(r.retentionDays); }
      setSel(new Set());
    } catch (e) { ed.notify(String((e as Error).message), 'error'); } finally { setBusy(false); }
  };
  useEffect(() => { if (c) run(() => c.worlds()); }, [c]); // eslint-disable-line react-hooks/exhaustive-deps
  const del = (names: string[]) => c && confirm(`Excluir DEFINITIVAMENTE ${names.length} mundo(s) de teste?\n\n${names.join('\n')}\n\nSaves reais, mundos protegidos e o mundo aberto são sempre recusados.`) && run(() => c.deleteWorlds(names));
  return (
    <Modal title="Mundos de teste (instância conectada)" onClose={onClose} wide>
      {!c ? <p className="err">Conecte o Bridge para gerenciar os mundos descartáveis da instância.</p> : !list ? <p className="hint">{busy ? 'Lendo saves/…' : '—'}</p> : <>
        <p className="hint">Só mundos com <code>worldforge-disposable.json</code> válido aparecem como excluíveis. {list.realSaves} save(s) real(is) na instância (nunca listados nem tocados). <code>{list.saves}</code></p>
        <table className="tbl small"><thead><tr><th /><th>Mundo</th><th>Projeto</th><th>Tamanho</th><th>Data</th><th>Estado</th><th /></tr></thead><tbody>
          {list.worlds.map((w) => (
            <tr key={w.name}>
              <td><input type="checkbox" disabled={!w.deletable} checked={sel.has(w.name)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(w.name); else n.delete(w.name); setSel(n); }} /></td>
              <td><code>{w.name}</code></td>
              <td title={w.dimension}>{w.namespace ?? '—'}</td>
              <td>{size(w.sizeBytes)}</td>
              <td>{w.modified ? new Date(w.modified).toLocaleString() : '—'}</td>
              <td title={w.state === 'unmarked' ? 'Prefixo de teste, mas sem marcador válido: tratado como save real' : undefined}>{STATE[w.state]}</td>
              <td>
                {(w.state === 'disposable' || w.state === 'protected') && <button className="tiny" disabled={busy} onClick={() => run(() => c.protectWorld(w.name, w.state !== 'protected'))}>{w.state === 'protected' ? 'Desproteger' : 'Proteger'}</button>}
                {w.deletable && <button className="tiny danger" disabled={busy} onClick={() => del([w.name])}>Excluir</button>}
              </td>
            </tr>
          ))}
        </tbody></table>
        <div className="row">
          <button className="danger" disabled={busy || !sel.size} onClick={() => del([...sel])}>Excluir selecionados ({sel.size})</button>
          <button disabled={busy} onClick={() => run(() => c.worlds())}>Atualizar</button>
          <span className="grow" />
          <label className="inline small" title="Exclui automaticamente mundos descartáveis não protegidos e fechados sem uso há N dias (0 = desligada). Roda em segundo plano no Minecraft.">Retenção (dias)
            <input type="number" min={0} max={3650} style={{ width: '5em' }} value={days} onChange={(e) => setDays(Math.max(0, Number(e.target.value)))} />
            <button className="tiny" disabled={busy || days === list.retentionDays} onClick={() => (days === 0 || confirm(`Excluir automaticamente mundos de teste sem uso há mais de ${days} dias?`)) && run(() => c.setRetention(days))}>Salvar</button>
          </label>
        </div>
      </>}
    </Modal>
  );
}

/** Workspace persistente + instância de testes + migração explícita de workspaces antigos. */
export function WorkspaceDialog({ onClose }: { onClose: () => void }) {
  const ed = useEditor();
  const [cfg, setCfg] = useState<WorkspaceConfig | null>(null);
  const [ws, setWs] = useState(''); const [mc, setMc] = useState(''); const [from, setFrom] = useState('');
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof workspace.migratePlan>> | null>(null);
  const load = async () => { const c = await workspace.config(); setCfg(c); setWs(c.workspace); setMc(c.mcInstance); if (!from && c.legacy) setFrom(c.legacy.path); };
  useEffect(() => { if (ed.workspaceOk) load().catch((e) => ed.notify(String(e.message), 'error')); }, [ed.workspaceOk]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (f: () => Promise<unknown>) => { try { await f(); await load(); } catch (e) { ed.notify(String((e as Error).message), 'error'); } };
  if (!ed.workspaceOk) return <Modal title="Workspace" onClose={onClose}><p className="err">API de workspace indisponível (editor aberto sem o servidor local).</p></Modal>;
  return (
    <Modal title="Workspace e instância de testes" onClose={onClose} wide>
      {cfg && <>
        <p className="small">Atual: <code>{cfg.workspace}</code> <span className="badge">{cfg.source === 'env' ? 'WF_WORKSPACE' : cfg.source === 'config' ? 'configurado' : 'legado (dentro da instalação)'}</span></p>
        {cfg.insideInstall && <p className="warn small">⚠ O workspace está dentro da pasta da versão instalada: ao atualizar o WorldForge, configure uma pasta persistente e migre os projetos.</p>}
        <label className="inline" title="Projetos, assets (NBT), autosaves, bases do Delta e exports. Mudar a pasta NÃO move arquivos.">Pasta persistente<input style={{ flex: 1 }} value={ws} onChange={(e) => setWs(e.target.value)} disabled={cfg.source === 'env'} /></label>
        <label className="inline" title="Pasta do jogo usada pelo start-bridge (runClient) e para ler o token. Reutilizável entre versões do WorldForge da mesma linha do Minecraft (1.21.1).">Instância Minecraft<input style={{ flex: 1 }} value={mc} onChange={(e) => setMc(e.target.value)} /></label>
        <div className="row"><button className="primary" disabled={ws === cfg.workspace && mc === cfg.mcInstance} onClick={() => act(() => workspace.setConfig({ workspace: cfg.source === 'env' ? undefined : ws, mcInstance: mc }))}>Salvar em {cfg.configFile}</button></div>
        <BridgeInstall instance={mc} />
        <h3>Migrar de um workspace antigo</h3>
        <p className="hint">Cópia arquivo a arquivo com sha256 conferido (NBT incluído). O original nunca é movido nem apagado; projetos que já existem aqui são pulados.</p>
        <div className="row"><input style={{ flex: 1 }} placeholder="pasta do workspace antigo" value={from} onChange={(e) => setFrom(e.target.value)} /><button onClick={() => act(async () => setPlan(await workspace.migratePlan(from || undefined)))}>Analisar</button></div>
        {plan && <>
          <table className="tbl small"><tbody>{plan.plan.map((x) => <tr key={x.id}><td>{x.id}</td><td>{x.files} arquivos · {size(x.bytes)}</td><td>{x.conflict ? <span className="warn">pulado: {x.reason}</span> : 'copiar'}</td></tr>)}</tbody></table>
          {!plan.plan.length && <p className="hint">Nenhum projeto encontrado (ou origem = destino).</p>}
          <button className="primary" disabled={!plan.plan.some((x) => !x.conflict)} onClick={() => confirm(`Copiar ${plan.plan.filter((x) => !x.conflict).length} projeto(s) de\n${plan.from}\npara\n${plan.to}?`) && act(async () => {
            const r = await workspace.migrate(plan.from);
            ed.notify(`Migrados: ${r.copied.join(', ') || 'nenhum'} · ${r.verified} arquivos e ${r.assetsChecked} binários conferidos${r.skipped.length ? ` · pulados: ${r.skipped.map((s) => s.id).join(', ')}` : ''}${r.warnings.length ? ` · avisos: ${r.warnings.join('; ')}` : ''}. Relatório: ${r.report}`, r.skipped.length || r.warnings.length ? 'error' : 'info');
            setPlan(await workspace.migratePlan(plan.from));
          })}>Migrar</button>
        </>}
      </>}
    </Modal>
  );
}

/** Diagnóstico passo a passo da conexão com o Bridge (com dica para cada falha). */
export function BridgeDiagnostics({ url, token, gameDir }: { url: string; token: string; gameDir?: string }) {
  const ed = useEditor();
  const [steps, setSteps] = useState<{ ok: boolean; label: string; hint?: string }[] | null>(null);
  const run = async () => {
    const out: { ok: boolean; label: string; hint?: string }[] = [];
    const push = (ok: boolean, label: string, hint?: string) => { out.push({ ok, label, hint }); setSteps([...out]); return ok; };
    if (ed.workspaceOk) {
      try { const s = await workspace.bridgeSession(gameDir || undefined); push(true, `session.json encontrado (${s.url})`, s.token !== token ? 'O token salvo difere do da instância: use "Ler token da instância".' : undefined); }
      catch (e) { push(false, 'session.json da instância não encontrado', `${(e as Error).message}. O Minecraft com o WorldForge Bridge já iniciou nesta pasta? (Workspace… → Instância Minecraft)`); }
    }
    let c: BridgeClient;
    try { c = new BridgeClient(url, token); } catch (e) { push(false, 'URL inválida', (e as Error).message); return; }
    try { await c.ping(); push(true, 'Bridge responde em ' + url); }
    catch { push(false, 'Sem resposta do Bridge', 'Minecraft fechado, porta diferente (config.properties) ou firewall bloqueando 127.0.0.1.'); return; }
    try {
      const h = await c.hello();
      push(true, 'Token aceito');
      push(h.protocol === BRIDGE_PROTOCOL, `Protocolo ${h.protocol}`, h.protocol !== BRIDGE_PROTOCOL ? `Editor espera ${BRIDGE_PROTOCOL}: atualize o Bridge (bridge/build/libs) ou o editor.` : undefined);
      push(h.minecraft === '1.21.1', `Minecraft ${h.minecraft} · NeoForge ${h.loaderVersion}`, h.minecraft !== '1.21.1' ? 'WorldForge exporta para 1.21.1: worldgen pode falhar em outra versão.' : undefined);
      push(true, h.server.running ? `Mundo aberto: ${h.server.levelName}${h.server.disposable ? ' (descartável)' : ' — NÃO descartável: Preview/teleporte bloqueados'}` : 'No menu (amostras nativas exigem um mundo; Preview in Minecraft cria um)');
    } catch (e) { push(false, 'Token recusado', `${(e as Error).message}. O token muda a cada início do jogo.`); }
  };
  return (
    <div>
      <button onClick={run}>Diagnosticar conexão</button>
      {steps && <ul className="small diag">{steps.map((s, i) => <li key={i} className={s.ok ? 'good' : 'err'}>{s.ok ? '✓' : '✗'} {s.label}{s.hint && <div className="hint">{s.hint}</div>}</li>)}</ul>}
    </div>
  );
}

/** Deterministic Apply (0.9.2): consumidor escolhido explicitamente, plano revisado, aplicação com backup e rollback. */
export function ApplyDialog({ onClose }: { onClose: () => void }) {
  const ed = useEditor();
  const [consumers, setConsumers] = useState<ConsumerInfo[]>([]);
  const [consumer, setConsumer] = useState('');
  const [kind, setKind] = useState<'ai' | 'delta' | 'modified'>('delta');
  const [allowRemove, setAllowRemove] = useState(false);
  const [adopt, setAdopt] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<CompactPlan | null>(null);
  const [add, setAdd] = useState({ name: '', path: '', layout: '' });
  const act = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { ed.notify(String((e as Error).message), 'error'); } };
  useEffect(() => { if (ed.workspaceOk) act(async () => { const l = await workspace.consumers(); setConsumers(l); setConsumer((c) => c || l[0]?.name || ''); }); }, [ed.workspaceOk]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPlan(null); setAdopt({}); }, [consumer, kind, allowRemove]);
  const req = { project: ed.storageId ?? ed.project.meta.id, kind, consumer, allowRemove, adopt };
  const cur = consumers.find((c) => c.name === consumer);
  if (!ed.workspaceOk) return <Modal title="Aplicar em projeto consumidor" onClose={onClose}><p className="err">Exige a API de workspace.</p></Modal>;
  return (
    <Modal title="Aplicar em projeto consumidor" onClose={onClose} wide>
      <p className="hint">Usa o projeto SALVO no workspace{ed.dirty ? ' — há alterações não salvas (Ctrl+S antes)' : ''}. Só recursos data/ e assets/ (nunca Java); conflito interrompe antes de escrever; backup em <code>.worldforge/</code> do consumidor; nada de commit/push.</p>
      <div className="row">
        <label className="inline">Consumidor<select value={consumer} onChange={(e) => setConsumer(e.target.value)}><option value="">—</option>{consumers.map((c) => <option key={c.name} value={c.name}>{c.name} · {c.path}</option>)}</select></label>
        <label className="inline">Pacote<select value={kind} onChange={(e) => setKind(e.target.value as 'ai' | 'delta' | 'modified')}><option value="delta">Delta (base → atual)</option><option value="ai">AI Context (completo)</option></select></label>
        <label className="inline" title="Sem isto, operações REMOVE do Delta bloqueiam a aplicação"><input type="checkbox" checked={allowRemove} onChange={(e) => setAllowRemove(e.target.checked)} /> autorizar exclusões</label>
        <button disabled={!consumer} onClick={() => act(async () => setPlan(await workspace.planApply(req)))}>Planejar</button>
        <button disabled={!consumer} onClick={() => confirm("Recuperar aplicação interrompida?") && act(async () => { await workspace.recover(consumer); setPlan(null); ed.notify("Recuperação concluída."); })}>Recuperar</button>
      </div>
      <details><summary className="small">Autorizar novo consumidor</summary>
        <div className="row small">
          <input placeholder="nome" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} style={{ width: '8em' }} />
          <input placeholder="caminho absoluto (mod ou pasta do datapack)" value={add.path} onChange={(e) => setAdd({ ...add, path: e.target.value })} style={{ flex: 1 }} />
          <select value={add.layout} onChange={(e) => setAdd({ ...add, layout: e.target.value })}><option value="">auto</option><option value="mod">mod</option><option value="datapack">datapack</option></select>
          <button disabled={!add.name || !add.path} onClick={() => act(async () => { setConsumers(await workspace.setConsumer({ name: add.name, path: add.path, ...(add.layout ? { layout: add.layout as 'mod' } : {}) })); setConsumer(add.name); })}>Autorizar</button>
          {cur && <button className="danger" onClick={() => act(async () => { setConsumers(await workspace.setConsumer({ name: cur.name, remove: true })); setConsumer(''); })}>Remover “{cur.name}” da lista</button>}
        </div>
      </details>
      {plan && <>
        <p className="small"><b>Plano</b> <code>{plan.planSha256.slice(0, 16)}</code> ({plan.layout}): criar {plan.summary.create} · atualizar {plan.summary.update} · excluir {plan.summary.delete} · inalterados {plan.summary.skip}</p>
        {plan.conflicts.map((c) => <p key={c.path + c.reason} className="err small">✗ {c.path}: {c.reason} {c.adoptSha256 && <button onClick={() => { if (confirm("Adotar recurso existente " + c.path + " com SHA-256 " + c.adoptSha256 + "?")) { setAdopt(a => ({ ...a, [c.path]: c.adoptSha256! })); setPlan(null); } }}>Confirmar hash e adotar</button>}</p>)}
        {plan.needsAuthorization.map((p) => <p key={p} className="warn small">⚠ exclusão exige autorização: {p}</p>)}
        {plan.warnings.map((w) => <p key={w} className="hint small">⚠ {w}</p>)}
        <table className="tbl small"><tbody>{plan.ops.map((o) => <tr key={o.target}><td>{o.action}</td><td><code>{o.target}</code>{o.binary ? ' (binário)' : ''}</td></tr>)}</tbody></table>
        <div className="row">
          <button className="primary" disabled={!!plan.conflicts.length || !!plan.needsAuthorization.length || !(plan.summary.create + plan.summary.update + plan.summary.delete + plan.summary.skip)} onClick={() => confirm("Aplicar o plano revisado em " + plan.consumer + "?") && act(async () => {
            const r = await workspace.runApply({ ...req, planSha256: plan.planSha256 });
            ed.notify(`Aplicado ${r.applyId}: ${r.written} escritos, ${r.deleted} excluídos. Relatório: ${r.report}`);
            setPlan(null); setConsumers(await workspace.consumers());
          })}>Aplicar plano revisado</button>
        </div>
      </>}
      {cur?.applies.length ? <div className="row small">Última aplicação: <code>{cur.applies[cur.applies.length - 1]}</code>
        <button onClick={() => confirm('Desfazer a última aplicação neste consumidor? (interrompe se algum arquivo foi editado depois)') && act(async () => { const r = await workspace.rollback(cur.name); ed.notify(`Desfeito ${r.applyId}: ${r.restored} restaurados, ${r.removed} removidos`); setConsumers(await workspace.consumers()); })}>Desfazer</button></div> : null}
    </Modal>
  );
}

/** 1.4.1: diagnóstico dos dois modos de preview (Managed Development Preview × Instância Externa NeoForge) + instalação do Bridge. */
function BridgeInstall({ instance }: { instance: string }) {
  const [rt, setRt] = useState<Awaited<ReturnType<typeof workspace.minecraftRuntime>> | null>(null);
  const [ext, setExt] = useState<Awaited<ReturnType<typeof workspace.minecraftInstance>> | null>(null);
  const [msg, setMsg] = useState('');
  const refresh = () => {
    workspace.minecraftRuntime().then(setRt).catch(() => undefined);
    if (instance) workspace.minecraftInstance(instance).then(setExt).catch(() => setExt(null));
    else setExt(null);
  };
  useEffect(refresh, [instance]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div style={{ marginTop: 8 }}>
    <p className="small">
      <b>Modo ativo:</b> {instance ? 'Instância Minecraft Externa (NeoForge 21.1)' : 'Managed Development Preview (NeoForge oficial, sem login Microsoft)'}
      {rt && <> · Java 21: <code>{rt.java21 ?? 'automático no 1º preparo'}</code> · Toolchain: <code>{rt.toolchainPrepared ? 'em cache ✓' : rt.previewRuntimeBundled ? 'pronto para preparar' : 'dev/gradle'}</code></>}
    </p>
    {ext && <div className="small" style={{ marginBottom: 6 }}>
      <span>MC: <code>{ext.minecraftVersion ?? 'não detectado'}</code> · NeoForge: <code>{ext.neoforgeVersion ?? 'não detectado'}</code> · Mods em <code>mods/</code>: <b>{ext.mods.length}</b> · Bridge: <code>{ext.bridgeInstalled ?? 'não instalado'}</code>{ext.sessionFound ? ' · session.json ✓' : ''}</span>
      {ext.compatibilityErrors.map((e) => <p key={e} className="err small">✗ {e}</p>)}
      {ext.compatibilityWarnings.map((w) => <p key={w} className="warn small">⚠ {w}</p>)}
    </div>}
    <div className="row">
      <button disabled={!rt?.bridgeBundled || !instance} title="Copia o JAR do Bridge para a pasta mods/ da instância NeoForge 21.1 (versões antigas viram .disabled)."
        onClick={() => workspace.installBridgeRuntime(instance).then((r) => { setMsg(`Bridge instalado: ${r.jarName}${r.disabled.length ? ` (desativados: ${r.disabled.join(', ')})` : ''}`); refresh(); }, (e) => setMsg(String((e as Error).message)))}>
        Instalar Bridge nesta instância
      </button>
      <span className="hint">{rt?.bridgeBundled ? msg || rt.bridgeBundled : 'Bridge não incluído nesta instalação.'}</span>
    </div>
  </div>;
}
