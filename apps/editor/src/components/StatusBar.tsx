import { effectiveDependencies, validateProject } from '@worldforge/project-core';
import { useEditor } from '../state/context';

export function StatusBar() {
  const ed = useEditor();
  const issues = validateProject(ed.project);
  const errors = issues.filter((i) => i.level === 'error').length;
  const h = ed.bridge.hello;
  const deps = effectiveDependencies(ed.project).filter((d) => d.kind === 'mod');
  const missing = h ? deps.filter((d) => !h.mods.some((m) => m.id === d.id)).map((d) => d.id) : [];
  return (
    <footer className="status">
      <span className={`dot ${ed.bridge.status}`} />
      <span>{ed.bridge.status === 'on' ? `Bridge: MC ${h?.minecraft} · NeoForge ${h?.loaderVersion} · ${h?.server.running ? `mundo ${h.server.levelName}${h.server.disposable ? ' (descartável)' : ''}` : 'sem mundo aberto'}` : ed.bridge.status === 'error' ? `Bridge: ${ed.bridge.error}` : 'Bridge desconectado'}</span>
      <span className="sep" />
      <span>{ed.workspaceOk ? 'workspace local ✓' : 'workspace indisponível (só autosave do navegador)'}</span>
      <span className="sep" />
      <span>{ed.dirty ? 'alterações não salvas' : 'salvo'} · r{ed.project.meta.revision}{ed.lastAutosave ? ` · autosave ${new Date(ed.lastAutosave).toLocaleTimeString()}` : ''}</span>
      <span className="sep" />
      <span className={`chip ${errors ? 'err' : ''}`} title={issues.slice(0, 15).map((i) => `${i.level === 'error' ? '✗' : '⚠'} ${i.path}: ${i.message}`).join('\n') || 'Sem problemas'}>{errors ? `${errors} erro(s)` : 'válido'}{issues.length - errors ? ` · ${issues.length - errors} aviso(s)` : ''}</span>
      {ed.binariesBlock && <><span className="sep" /><span className="chip err" title={ed.binariesBlock}>⚠ arquivos ausentes</span></>}
      {h && h.minecraft !== '1.21.1' && <><span className="sep" /><span className="chip err" title="WorldForge exporta worldgen para 1.21.1; a instância conectada é outra versão.">⚠ MC {h.minecraft} incompatível</span></>}
      {deps.length > 0 && <><span className="sep" /><span className="chip" title={`Dependências do datapack exportado:\n${deps.map((d) => `${d.id} ${d.versionRange}`).join('\n')}${missing.length ? `\n\nAusentes no Minecraft conectado: ${missing.join(', ')}` : ''}`}>{missing.length ? `⚠ ${missing.length} dependência(s) ausente(s)` : `${deps.length} dependência(s)`}</span></>}
      <span className="grow" />
      <span>Minecraft 1.21.1 · NeoForge 21.1 · Java 21</span>
    </footer>
  );
}
