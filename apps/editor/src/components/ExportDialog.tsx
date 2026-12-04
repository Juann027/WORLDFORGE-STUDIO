import { useMemo, useState } from 'react';
import { aiContextExport, deltaExport, fullProjectExport, minecraftExport, selectiveExport, STATUS_LABELS, validateProject, type FileMap } from '@worldforge/project-core';
import { useEditor } from '../state/context';
import { workspace } from '../lib/workspace';
import { downloadZip } from '../lib/files';
import { Modal } from './Modal';

export type ExportKind = 'minecraft' | 'full' | 'ai' | 'delta' | 'modified' | 'mod' | 'patch';
const TITLES: Record<ExportKind, string> = { minecraft: 'Minecraft Export', full: 'Full Project', ai: 'AI Context', delta: 'Delta Export', modified: 'Só modificados (vs. original importado)', mod: 'Recursos do mod consumidor', patch: 'Patch portátil' };
const DESC: Record<ExportKind, string> = {
  minecraft: 'Datapack 1.21.1 (pack_format 48) com dimension, dimension_type, noise e noise_settings nos caminhos data/ corretos.',
  full: 'Projeto editável completo + texturas do próprio usuário (nunca assets vanilla nem de JARs de terceiros).',
  ai: 'Pacote compacto para IA: manifest.json + AI_APPLY.md + recursos prontos para aplicar. Sem binários.',
  delta: 'Somente o que mudou desde a base: parâmetros (antes/depois), arquivos add/modify/remove com hashes da base.',
  modified: 'Só recursos modificados, adicionados ou removidos em relação ao worldgen importado (nativos intactos ficam de fora). Formato Delta: aplicável com Exportar › Aplicar (hash da base, backup, ledger, rollback).',
  mod: 'Árvore src/main/resources/ completa: recursos nativos inalterados saem byte a byte iguais ao original; inclui relatório de mudanças.',
  patch: 'worldforge-patch com as mudanças campo a campo (set/remove/create/delete) e hashes da base: revisão humana ou por IA, reaplicável em outro projeto.',
};

export function ExportDialog({ kind, onClose }: { kind: ExportKind; onClose: () => void }) {
  const ed = useEditor();
  const [out, setOut] = useState('');
  // Full Project leva só o que existe; os demais não podem omitir NBT (Delta leria a ausência como exclusão).
  const issues = [...validateProject(ed.project).filter((i) => i.level === 'error'), ...(kind !== 'full' && ed.binariesBlock ? [{ path: 'binaries', message: ed.binariesBlock }] : [])];
  const { files, info } = useMemo((): { files: FileMap; info: string[] } => {
    const bins = Object.fromEntries(ed.binaries);
    if (kind === 'delta') {
      const d = deltaExport(ed.baseline, ed.project, bins);
      return { files: d.files, info: [...d.changes.map((c) => `${c.op} ${c.path}: ${JSON.stringify(c.before ?? null)} → ${JSON.stringify(c.after ?? null)}`.slice(0, 160)), ...d.operations.map((o) => `${o.op.toUpperCase()} ${o.path}`)] };
    }
    if (kind === 'modified' || kind === 'mod' || kind === 'patch') {
      const r = selectiveExport(ed.project, kind, bins);
      const touched = r.changes.filter((c) => c.status !== 'native');
      return { files: r.files, info: touched.length ? touched.map((c) => `${c.status.toUpperCase().padEnd(9)} ${c.path} — ${STATUS_LABELS[c.status]}`) : ['Nenhuma mudança em relação ao original importado.'] };
    }
    const f = kind === 'minecraft' ? minecraftExport(ed.project, bins) : kind === 'ai' ? aiContextExport(ed.project, bins) : fullProjectExport(ed.project, bins);
    return { files: f, info: [] };
  }, [kind, ed.project, ed.baseline, ed.binaries]);
  const size = Object.values(files).reduce((s, v) => s + (typeof v === 'string' ? v.length : v.length), 0);
  const zipName = `${ed.project.meta.id}-${kind}-r${ed.project.meta.revision}.zip`;
  return (
    <Modal title={`Exportar — ${TITLES[kind]}`} onClose={onClose} wide>
      <p>{DESC[kind]}</p>
      {kind === "minecraft" && ed.project.modules.calamidade.enabled && !!ed.project.modules.calamidade.scenes?.length && <p className="hint">Para incluir as cenas do Calamidade, exporte o addon JAR pela aba Calamidade. O JAR inclui o worldgen deste projeto.</p>}
      {issues.length > 0 && <div className="err">Erros de validação:<ul>{issues.map((i) => <li key={i.path}>{i.path}: {i.message}</li>)}</ul></div>}
      {kind === 'delta' && <p className="hint">Base: r{ed.baseline.meta.revision} ({ed.baseline === ed.project ? 'igual ao atual' : 'estado marcado/aberto'}). {info.length === 0 && 'Nada mudou.'}</p>}
      {info.length > 0 && <pre className="list">{info.join('\n')}</pre>}
      <pre className="list small">{Object.keys(files).join('\n')}</pre>
      <p className="hint">{Object.keys(files).length} arquivos · {(size / 1024).toFixed(1)} KiB</p>
      {out && <p className="ok">Gravado em <code>{out}</code></p>}
      <div className="row end">
        <button disabled={!ed.workspaceOk || issues.length > 0} onClick={async () => {
          try { setOut(await workspace.writeExport(ed.project.meta.id, kind, files)); } catch (e) { ed.notify(String((e as Error).message), 'error'); }
        }}>Gravar em workspace/exports</button>
        <button className="primary" disabled={issues.length > 0} onClick={() => downloadZip(zipName, files)}>Baixar {zipName}</button>
      </div>
    </Modal>
  );
}
