import { createContext, useContext } from 'react';
import type { Project, ModuleId } from '@worldforge/project-core';
import type { TerrainSample } from '@worldforge/worldgen';
import type { BridgeClient, BridgeHello, SampleMode, SampleStatus } from '../lib/bridge';
import type { HistoryState } from './history';

export type Selection = { kind: 'project' } | { kind: 'dimension'; index: number } | { kind: 'resource'; path: string } | { kind: 'asset'; path: string } | { kind: 'dependencies' };

export interface BridgeState {
  status: 'off' | 'connecting' | 'on' | 'error';
  error?: string;
  client?: BridgeClient;
  hello?: BridgeHello;
  blocks: Set<string>;
  biomes: string[];
  dimensions: string[];
}

export interface PreviewRequest { centerX: number; centerZ: number; size: number; step: number }

export interface EditorApi {
  history: HistoryState;
  project: Project;
  apply(label: string, update: (p: Project) => Project): void;
  undo(): void; redo(): void; jump(i: number): void;
  selection: Selection; select(s: Selection): void;
  module: ModuleId; setModule(m: ModuleId): void;
  bridge: BridgeState; connectBridge(url: string, token: string): Promise<void>; disconnectBridge(): void;
  binaries: Map<string, Uint8Array>; addBinaries(b: Record<string, Uint8Array>): void;
  preview: PreviewRequest; setPreview(p: PreviewRequest): void;
  approx: TerrainSample | null;
  native: TerrainSample | null;
  /** Job nativo atual (progresso real do Bridge); null = nenhum. */
  nativeJob: (Partial<SampleStatus> & { state: SampleStatus['state']; mode: SampleMode; startedAt: number }) | null;
  requestNative(dimension: string, mode: SampleMode): Promise<void>; cancelNative(): void; clearNative(): void;
  /** Exporta, cria/abre o mundo descartável e entra na dimensão. */
  previewInMinecraft(dimension: string): Promise<void>; applyStep: string | null;
  blockColors: Record<string, string>;
  activeBlockField: string | null; setActiveBlockField(f: string | null): void;
  baseline: Project; markBaseline(): void;
  workspaceOk: boolean;
  dirty: boolean;
  lastAutosave: number | null;
  notify(msg: string, level?: 'info' | 'error'): void;
}

export const EditorCtx = createContext<EditorApi | null>(null);
export function useEditor(): EditorApi {
  const e = useContext(EditorCtx);
  if (!e) throw new Error('EditorCtx ausente');
  return e;
}
