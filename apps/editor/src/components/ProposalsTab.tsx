// 1.4: Propostas da IA (fluxo humano–IA). A IA propõe um worldforge-patch (MCP/API: propose_worldgen_patch; offline: colar
// o patch ou o arquivo .patch.json do Creation Kit). Aqui o usuário vê as mudanças, confere no preview, aprova (entra no
// histórico: desfazível, salvo manualmente) ou rejeita. Nada muda no projeto sem a decisão do usuário.
import { useEffect, useMemo, useState } from 'react';
import { applyWorldgenPatch, validateProject, type PatchResult } from '@worldforge/project-core';
import { useEditor } from '../state/context';
import { ai, type ProposalInfo } from '../lib/workspace';

type Local = { id: string; title: string; patch: unknown; source: 'servidor' | 'colado' };

function tryPatch(project: Parameters<typeof applyWorldgenPatch>[0], patch: unknown): { ok: true; r: PatchResult; newErrors: string[] } | { ok: false; error: string } {
  try {
    const r = applyWorldgenPatch(project, patch);
    const before = new Set(validateProject(project).filter((i) => i.level === 'error').map((i) => i.path + i.message));
    return { ok: true, r, newErrors: validateProject(r.project).filter((i) => i.level === 'error' && !before.has(i.path + i.message)).map((i) => `${i.path}: ${i.message}`) };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export function ProposalsTab() {
  const ed = useEditor();
  const [server, setServer] = useState<ProposalInfo[]>([]);
  const [pasted, setPasted] = useState<Local[]>([]);
  const [sel, setSel] = useState<Local | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const pid = ed.storageId ?? ed.project.meta.id;

  const refresh = () => { if (ed.workspaceOk) ai.call<ProposalInfo[]>('list_proposals', { project: pid, status: 'pending' }).then(setServer).catch(() => setServer([])); };
  useEffect(refresh, [pid, ed.workspaceOk]); // sob demanda: sem polling em segundo plano

  const open = async (p: ProposalInfo) => {
    setBusy(true);
    try { const full = await ai.call<{ patch: unknown }>('get_proposal', { project: pid, proposal: p.id }); setSel({ id: p.id, title: p.title, patch: full.patch, source: 'servidor' }); }
    catch (e) { ed.notify(String((e as Error).message), 'error'); } finally { setBusy(false); }
  };
  const addPasted = () => {
    try {
      const parsed = JSON.parse(text);
      // 1.5: documento worldforge-composition colado (IA offline) = composition.set
      const patch = parsed?.format === 'worldforge-composition' ? { format: 'worldforge-patch', version: 1, description: `Composição ${parsed.id ?? parsed.dimension}`, ops: [{ op: 'composition.set', value: parsed }] } : parsed;
      const l: Local = { id: `local-${Date.now()}`, title: (patch.description as string | undefined)?.slice(0, 120) ?? 'Patch colado', patch, source: 'colado' };
      setPasted((x) => [...x, l]); setSel(l); setText('');
    } catch (e) { ed.notify(`JSON inválido: ${(e as Error).message}`, 'error'); }
  };
  const result = useMemo(() => (sel ? tryPatch(ed.project, sel.patch) : null), [sel, ed.project]);

  const decide = async (approve: boolean) => {
    if (!sel || !result) return;
    if (approve) {
      if (!result.ok || result.newErrors.length) return;
      ed.apply(`Proposta IA: ${sel.title}`, (p) => applyWorldgenPatch(p, sel.patch).project);
    }
    if (sel.source === 'servidor') await ai.decision(pid, sel.id, approve ? 'approved' : 'rejected').catch((e) => ed.notify(String((e as Error).message), 'error'));
    else setPasted((x) => x.filter((y) => y.id !== sel.id));
    ed.notify(approve ? 'Proposta aplicada (desfaça com Ctrl+Z; salve para gravar).' : 'Proposta rejeitada.');
    setSel(null); refresh();
  };

  return (
    <div className="proposals">
      <p className="hint">A IA propõe; você decide. Propostas não alteram o projeto até a aprovação. Aprovar entra no histórico (Ctrl+Z desfaz) e só é gravado quando você salvar.</p>
      <div className="row">
        <b>Pendentes</b> <button onClick={refresh} disabled={!ed.workspaceOk} title="Recarregar a lista (sem verificação automática)">↻</button>
        {!ed.workspaceOk && <span className="hint">API local indisponível: cole o patch abaixo.</span>}
      </div>
      <ul className="list">
        {server.map((p) => <li key={p.id} className={sel?.id === p.id ? 'on' : ''}><button disabled={busy} onClick={() => open(p)}>{p.title}</button> <small>{p.author} · {p.touched.length} recurso(s)</small></li>)}
        {pasted.map((p) => <li key={p.id} className={sel?.id === p.id ? 'on' : ''}><button onClick={() => setSel(p)}>{p.title}</button> <small>colado</small></li>)}
        {!server.length && !pasted.length && <li className="hint">Nenhuma proposta pendente.</li>}
      </ul>
      <details>
        <summary>Colar worldforge-patch ou worldforge-composition (IA offline / Creation Kit)</summary>
        <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder='{"format":"worldforge-patch","version":1,"ops":[…]}' />
        <button disabled={!text.trim()} onClick={addPasted}>Revisar</button>
      </details>
      {sel && result && (
        <fieldset>
          <legend>{sel.title}</legend>
          {!result.ok ? <p className="error">Não aplica ao projeto atual: {result.error}</p> : <>
            <p>Recursos tocados: {result.r.touched.map((t) => <code key={t}>{t.replace(/^data\//, '')} </code>)}</p>
            <table className="diff"><thead><tr><th>op</th><th>recurso</th><th>campo</th><th>antes</th><th>depois</th></tr></thead><tbody>
              {result.r.changes.slice(0, 60).map((c, i) => <tr key={i}><td>{c.op}</td><td>{c.resource.split('/').pop()}</td><td title={c.path.join('.')}>{c.path.length > 3 ? '…' + c.path.slice(-3).join('.') : c.path.join('.')}</td><td><code>{JSON.stringify(c.before ?? null).slice(0, 60)}</code></td><td><code>{JSON.stringify(c.after ?? null).slice(0, 60)}</code></td></tr>)}
            </tbody></table>
            {result.r.warnings.map((w) => <p key={w} className="hint">⚠ {w}</p>)}
            {result.newErrors.map((w) => <p key={w} className="error">✕ {w}</p>)}
            <p className="hint">Confira a forma na aba Composição (corte APROXIMADO) e, se quiser, no Preview in Minecraft depois de aprovar.</p>
          </>}
          <div className="row">
            <button className="primary" disabled={!result.ok || result.newErrors.length > 0} onClick={() => decide(true)}>Aprovar</button>
            <button onClick={() => decide(false)}>Rejeitar</button>
            <button onClick={() => setSel(null)}>Fechar</button>
          </div>
        </fieldset>
      )}
    </div>
  );
}
