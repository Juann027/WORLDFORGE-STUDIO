import { Component, type ReactNode } from 'react';

const AUTOSAVE = 'wf.autosave';
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

/** Falha de renderização: diagnóstico + exportar o autosave + projeto novo (o autosave é preservado, nunca apagado). */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error('[WorldForge] erro de renderização', error); }
  private download() {
    const text = read(AUTOSAVE) ?? '';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = 'worldforge-autosave-recuperado.json';
    a.click();
  }
  private fresh() {
    const text = read(AUTOSAVE);
    try {
      if (text) { const key = `wf.autosave.recovery.${Date.now()}`; localStorage.setItem(key, text); localStorage.setItem(`${key}.reason`, String(this.state.error?.message)); }
      localStorage.removeItem(AUTOSAVE);
    } catch { /* armazenamento bloqueado */ }
    location.reload();
  }
  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    const size = read(AUTOSAVE)?.length ?? 0;
    return (
      <div className="crash" style={{ padding: 24, maxWidth: 760, margin: '40px auto', fontFamily: 'system-ui', color: '#ddd', background: '#222', borderRadius: 8 }}>
        <h2>WorldForge encontrou um erro</h2>
        <p>Seus dados não foram apagados. Autosave atual: {size ? `${(size / 1024).toFixed(1)} KiB` : 'nenhum'}. Projetos do workspace não foram tocados.</p>
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, background: '#111', padding: 8 }}>{e.message}{'\n'}{e.stack?.split('\n').slice(0, 6).join('\n')}</pre>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => this.download()} disabled={!size}>Exportar autosave (.json)</button>
          <button onClick={() => this.fresh()}>Iniciar projeto novo (autosave preservado em wf.autosave.recovery.*)</button>
          <button onClick={() => location.reload()}>Recarregar</button>
        </div>
      </div>
    );
  }
}
