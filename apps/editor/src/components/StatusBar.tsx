import { validateProject } from '@worldforge/project-core';
import { useEditor } from '../state/context';

export function StatusBar() {
  const ed = useEditor();
  const issues = validateProject(ed.project);
  const errors = issues.filter((i) => i.level === 'error').length;
  const h = ed.bridge.hello;
  return (
    <footer className="status">
      <span className={`dot ${ed.bridge.status}`} />
      <span>{ed.bridge.status === 'on' ? `Bridge: MC ${h?.minecraft} · NeoForge ${h?.loaderVersion} · ${h?.server.running ? `mundo ${h.server.levelName}${h.server.disposable ? ' (descartável)' : ''}` : 'sem mundo aberto'}` : ed.bridge.status === 'error' ? `Bridge: ${ed.bridge.error}` : 'Bridge desconectado'}</span>
      <span className="sep" />
      <span>{ed.workspaceOk ? 'workspace local ✓' : 'workspace indisponível (só autosave do navegador)'}</span>
      <span className="sep" />
      <span>{ed.dirty ? 'alterações não salvas' : 'salvo'} · r{ed.project.meta.revision}{ed.lastAutosave ? ` · autosave ${new Date(ed.lastAutosave).toLocaleTimeString()}` : ''}</span>
      <span className="sep" />
      <span className={errors ? 'err' : ''}>{errors ? `${errors} erro(s)` : 'válido'}{issues.length - errors ? ` · ${issues.length - errors} aviso(s)` : ''}</span>
      <span className="grow" />
      <span>Minecraft 1.21.1 · NeoForge 21.1 · Java 21</span>
    </footer>
  );
}
