import { useState } from 'react';
import { detectCalamidade } from '@worldforge/calamidade';
import { useEditor } from '../state/context';
import { workspace } from '../lib/workspace';
import { Modal } from './Modal';
import { BridgeDiagnostics } from './ManageDialogs';

export function BridgeDialog({ onClose }: { onClose: () => void }) {
  const ed = useEditor();
  const saved = (() => { try { return JSON.parse(localStorage.getItem('wf.bridge') ?? '{}'); } catch { return {}; } })();
  const [url, setUrl] = useState<string>(saved.url ?? 'http://127.0.0.1:47821');
  const [token, setToken] = useState<string>(saved.token ?? '');
  const [gameDir, setGameDir] = useState('');
  const h = ed.bridge.hello;
  const cal = h ? detectCalamidade(h.mods) : null;
  return (
    <Modal title="Minecraft Bridge" onClose={onClose} wide>
      <div className="grid2">
        <label>URL local<input value={url} onChange={(e) => setUrl(e.target.value)} /></label>
        <label>Token da sessão<input value={token} onChange={(e) => setToken(e.target.value)} type="password" placeholder="worldforge-bridge/session.json" /></label>
      </div>
      <div className="row">
        <input placeholder="Pasta do jogo (vazio = instância configurada em Projeto › Workspace)" value={gameDir} onChange={(e) => setGameDir(e.target.value)} style={{ flex: 1 }} />
        <button disabled={!ed.workspaceOk} onClick={async () => {
          try { const s = await workspace.bridgeSession(gameDir || undefined); setUrl(s.url); setToken(s.token); } catch (e) { ed.notify(String((e as Error).message), 'error'); }
        }}>Ler token da instância</button>
        <button className="primary" onClick={() => ed.connectBridge(url, token)}>{ed.bridge.status === 'connecting' ? 'Conectando…' : 'Conectar'}</button>
      </div>
      {ed.bridge.status === 'error' && <p className="err">{ed.bridge.error} — o Minecraft com o WorldForge Bridge está aberto?</p>}
      <BridgeDiagnostics url={url} token={token} gameDir={gameDir} />
      {h && (
        <div className="kv">
          <div><b>Minecraft</b> {h.minecraft} · {h.loader} {h.loaderVersion} · Bridge {h.bridgeVersion} (protocolo {h.protocol})</div>
          <div><b>Servidor</b> {h.server.running ? `mundo "${h.server.levelName}" ${h.server.disposable ? '(descartável ✓)' : '(NÃO descartável: teleporte bloqueado)'} · ${h.server.players} jogador(es)` : 'nenhum mundo aberto (menu principal) — amostras exigem um mundo'}</div>
          <div><b>Registries</b> {ed.bridge.blocks.size} blocos · {ed.bridge.biomes.length} biomas · {ed.bridge.dimensions.length} dimensões</div>
          <div><b>Dimensões</b> {ed.bridge.dimensions.join(', ') || '—'}</div>
          <div><b>Calamidade</b> {cal?.present ? `${cal.version}${cal.inTestedRange ? '' : ' (fora da faixa testada)'}` : 'não instalado'}</div>
          <details><summary>{h.mods.length} mods</summary><div className="mods">{h.mods.map((m) => <code key={m.id}>{m.id} {m.version}</code>)}</div></details>
        </div>
      )}
      <p className="hint">Conexão só em 127.0.0.1. O token muda a cada início do jogo (fixe-o em worldforge-bridge/config.properties se preferir).</p>
    </Modal>
  );
}
