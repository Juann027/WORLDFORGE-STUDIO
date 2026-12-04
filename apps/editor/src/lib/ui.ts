// Preferências de interface (0.9.1): só conveniências por navegador; nunca afetam o projeto nem os exports.
import { useEffect, useState } from 'react';

export interface UiPrefs { left: number; right: number; collapsed: string[]; module?: string }
const KEY = 'wf.ui';
const DEFAULTS: UiPrefs = { left: 260, right: 320, collapsed: [] };
export function loadUi(): UiPrefs {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return { ...DEFAULTS, ...(v && typeof v === 'object' ? v : {}) }; } catch { return { ...DEFAULTS }; }
}
export function saveUi(p: UiPrefs) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* armazenamento bloqueado */ } }
export const clampPanel = (w: number) => Math.round(Math.min(720, Math.max(180, w)));

/** Valor atrasado: recomputações caras (preview) só depois que a edição para por `ms`. */
export function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => { if (d === v) return; const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]); // eslint-disable-line react-hooks/exhaustive-deps
  return d;
}

/** Seções recolhíveis: clique na legenda de um fieldset; estado persistido pelo texto da legenda. */
export function installCollapsibles(root: HTMLElement, get: () => string[], set: (c: string[]) => void): () => void {
  const keyOf = (fs: Element) => (fs.querySelector(':scope > legend')?.textContent ?? '').trim().slice(0, 48);
  let raf = 0;
  const apply = (cur?: string[]) => { raf = 0; const c = new Set(cur ?? get()); root.querySelectorAll('fieldset').forEach((fs) => { const k = keyOf(fs); fs.classList.toggle('collapsed', !!k && c.has(k)); }); };
  const obs = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(() => apply()); });
  obs.observe(root, { childList: true, subtree: true });
  const click = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName !== 'LEGEND' || t.parentElement?.tagName !== 'FIELDSET') return;
    const k = keyOf(t.parentElement); if (!k) return;
    const c = new Set(get()); if (c.has(k)) c.delete(k); else c.add(k);
    set([...c]); apply([...c]);
  };
  root.addEventListener('click', click);
  apply();
  return () => { obs.disconnect(); root.removeEventListener('click', click); if (raf) cancelAnimationFrame(raf); };
}
