// 1.4.1: Painel dedicado de conectividade para agentes de IA (HTTP API local, MCP, permissões, atividade observável,
// propostas, Creation Kit, contexto compacto e importação de Blueprints/patches). Reutiliza o registro unificado /api/ai.
import { useEffect, useState } from 'react';
import { worldgenContext } from '@worldforge/project-core';
import { useEditor } from '../state/context';
import { ai, type AiStatusInfo, type ProposalInfo } from '../lib/workspace';
import { Modal } from './Modal';

export function AiIntegrationDialog({ onClose, onOpenKit, onOpenBlueprint, onOpenProposals }: {
  onClose: () => void;
  onOpenKit: () => void;
  onOpenBlueprint: () => void;
  onOpenProposals: () => void;
}) {
  const ed = useEditor();
  const [status, setStatus] = useState<AiStatusInfo | null>(null);
  const [proposals, setProposals] = useState<ProposalInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const projectKey = ed.storageId ?? ed.project.meta.id;

  const refresh = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = await ai.status();
      setStatus(s);
      if (ed.storageId) {
        const list = await ai.call<ProposalInfo[]>('list_proposals', { project: ed.storageId }).catch(() => []);
        setProposals(list);
      } else {
        setProposals([]);
      }
    } catch (e) {
      setErr(String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { if (ed.workspaceOk) void refresh(); }, [ed.workspaceOk, ed.storageId]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      ed.notify(`${label} copiado para a área de transferência.`);
    } catch {
      ed.notify(`Não foi possível copiar automaticamente (${label}).`, 'error');
    }
  };

  const toggleAllowWrite = async (allowWrite: boolean) => {
    try {
      await ai.setPermissions(allowWrite);
      await refresh();
      ed.notify(allowWrite ? 'Escrita direta do MCP habilitada (propostas continuam exigindo revisão manual).' : 'Modo somente leitura + propostas habilitado para agentes externos.');
    } catch (e) {
      ed.notify(String((e as Error).message), 'error');
    }
  };

  const exportCompactContext = () => {
    try {
      const ctx = worldgenContext(ed.project, [], { schema: false });
      const text = JSON.stringify(ctx, null, 2);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = `${ed.project.meta.id}-worldgen-context.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      ed.notify(`Contexto compacto exportado (${(text.length / 1024).toFixed(1)} KiB).`);
    } catch (e) {
      ed.notify(String((e as Error).message), 'error');
    }
  };

  const copyCompactContext = () => {
    try {
      const ctx = worldgenContext(ed.project, [], { schema: false });
      void copy('Contexto compacto', JSON.stringify(ctx));
    } catch (e) {
      ed.notify(String((e as Error).message), 'error');
    }
  };

  if (!ed.workspaceOk) {
    return (
      <Modal title="IA & Conectividade" onClose={onClose} wide>
        <p className="err">Serviço local indisponível. Inicie o WorldForge Studio desktop ou <code>npm run dev</code> para habilitar a API HTTP/MCP.</p>
      </Modal>
    );
  }

  const mcpJson = status ? JSON.stringify(status.mcpConfig, null, 2) : '';
  const pendingCount = (proposals ?? []).filter((p) => p.status === 'pending').length;

  return (
    <Modal title="IA & Conectividade (API Unificada · MCP · CLI)" onClose={onClose} wide>
      {err && <p className="err">{err}</p>}
      <div className="row">
        <span className="badge">{status?.ok ? '● HTTP API ativa (127.0.0.1)' : 'Verificando…'}</span>
        {status && <code style={{ flex: 1 }}>{status.endpoint}</code>}
        {status && <button className="tiny" onClick={() => copy('Endpoint HTTP', status.endpoint)}>Copiar URL</button>}
        <button className="tiny" disabled={busy} onClick={() => void refresh()}>Atualizar</button>
      </div>
      {status && <>
        <p className="hint">
          Acesso restrito a <code>127.0.0.1</code> ({status.toolCount} operações compartilhadas entre MCP, HTTP <code>/api/ai/call</code> e CLI <code>wf op</code>).
          {status.authRequired ? ' Autenticação Bearer ativa (WF_API_TOKEN).' : ' Sem token extra configurado (defina WF_API_TOKEN para exigir Bearer em clientes locais).'}
        </p>

        <h3>Configuração MCP pronta para copiar</h3>
        <pre style={{ maxHeight: 140, overflow: 'auto', fontSize: 11, background: '#111', padding: 8, borderRadius: 4 }}>{mcpJson}</pre>
        <div className="row">
          <button className="primary" onClick={() => copy('Configuração MCP', mcpJson)}>Copiar config MCP (JSON)</button>
          {status.authToken && <button onClick={() => copy('Token Bearer', status.authToken!)}>Copiar Bearer Token</button>}
        </div>

        <h3>Permissões e revisão humana</h3>
        <div className="row">
          <label className="inline" title="Permite que agentes MCP/HTTP gravem diretamente em projetos/consumidores autorizados. Propostas sempre exigem aprovação manual no editor.">
            <input type="checkbox" checked={status.permissions.allowWrite} onChange={(e) => void toggleAllowWrite(e.target.checked)} />
            Permitir escrita direta por agentes (<code>mcp.allowWrite</code>)
          </label>
          <span className="badge">Aprovação manual de propostas: obrigatória</span>
        </div>
        <p className="hint">
          Consumidores autorizados ({status.permissions.consumers.length}): {status.permissions.consumers.length ? status.permissions.consumers.map((c) => c.name).join(', ') : 'nenhum (configure em Exportar › Aplicar em projeto consumidor…)'}.
        </p>

        <h3>Propostas de IA ({proposals ? proposals.length : '…'}{pendingCount ? ` · ${pendingCount} pendente(s)` : ''})</h3>
        {!ed.storageId ? (
          <p className="hint">Sessão temporária não salva no workspace. Salve o projeto para receber e revisar propostas de agentes em <code>proposals/</code>.</p>
        ) : (
          <div className="row">
            <span className="hint">Projeto no workspace: <code>{projectKey}</code></span>
            <span className="grow" />
            <button className={pendingCount ? 'primary' : ''} onClick={() => { onClose(); onOpenProposals(); }}>
              Abrir Propostas IA ({pendingCount} pendente{pendingCount === 1 ? '' : 's'})
            </button>
          </div>
        )}

        <h3>Troca portátil & contexto compacto</h3>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button onClick={() => { onClose(); onOpenKit(); }}>Exportar AI Creation Kit…</button>
          <button onClick={exportCompactContext}>Baixar contexto compacto (.json)</button>
          <button onClick={copyCompactContext}>Copiar contexto compacto</button>
          <button onClick={() => { onClose(); onOpenBlueprint(); }}>Importar Blueprint / Patch…</button>
        </div>

        <h3>Atividade recente de agentes (observável nesta sessão)</h3>
        {status.recentActivity.length === 0 ? (
          <p className="hint">Nenhuma chamada HTTP <code>/api/ai/call</code> registrada nesta sessão. Agentes via MCP stdio executam em processo próprio.</p>
        ) : (
          <table className="tbl small">
            <thead><tr><th>Hora</th><th>Agente</th><th>Operação</th><th>Tempo</th><th>Status</th></tr></thead>
            <tbody>
              {status.recentActivity.map((a, idx) => (
                <tr key={idx}>
                  <td>{new Date(a.at).toLocaleTimeString()}</td>
                  <td><code>{a.client}</code></td>
                  <td><code>{a.tool}</code></td>
                  <td>{a.durationMs} ms</td>
                  <td className={a.ok ? 'good' : 'err'} title={a.error}>{a.ok ? '✓ ok' : `✗ ${a.error ?? 'erro'}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </>}
    </Modal>
  );
}
