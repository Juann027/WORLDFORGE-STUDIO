import type { Project } from '@worldforge/project-core';

export interface Snapshot { label: string; project: Project; at: number }
export interface HistoryState { past: Snapshot[]; present: Snapshot; future: Snapshot[] }

const MAX = 100;
const COALESCE_MS = 700;

export type HistoryAction =
  | { type: 'reset'; project: Project; label: string }
  | { type: 'apply'; label: string; update: (p: Project) => Project }
  | { type: 'replace'; project: Project }
  | { type: 'undo' } | { type: 'redo' } | { type: 'jump'; index: number };

/** Undo/redo por snapshots imutáveis. Edições contínuas com o mesmo rótulo (sliders) são agrupadas. */
export function historyReducer(s: HistoryState, a: HistoryAction): HistoryState {
  switch (a.type) {
    case 'reset': return { past: [], present: { label: a.label, project: a.project, at: Date.now() }, future: [] };
    // Substitui o estado atual sem nova entrada (ex.: revisão incrementada ao salvar).
    case 'replace': return { ...s, present: { ...s.present, project: a.project } };
    case 'apply': {
      const next = a.update(s.present.project);
      if (next === s.present.project) return s;
      const now = Date.now();
      if (s.past.length && s.present.label === a.label && now - s.present.at < COALESCE_MS) return { ...s, present: { label: a.label, project: next, at: now }, future: [] };
      return { past: [...s.past, s.present].slice(-MAX), present: { label: a.label, project: next, at: now }, future: [] };
    }
    case 'undo': return s.past.length ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] } : s;
    case 'redo': return s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s;
    case 'jump': {
      const all = [...s.past, s.present, ...s.future];
      if (a.index < 0 || a.index >= all.length) return s;
      return { past: all.slice(0, a.index), present: all[a.index], future: all.slice(a.index + 1) };
    }
  }
}
