# WorldForge Studio 1.4.1 — Recovery Report (1.2.1–1.3.3 → 1.4.0)

## Recovery Archive Inspected

Source archive downloaded and verified:
- `release-1.3.0/WORLDFORGE-STUDIO-1.3.0-source.zip` (full unminified source of 1.3.0 including 1.2.1 Adaptive Native Preview)
- `release-1.3.0/WORLDFORGE-1.3.0-against-1.2.1.patch`
- `release-1.3.3/WorldForge-Studio-Setup.exe` (NSIS installer inspected via 7-Zip: `runtime/desktop.cjs`, `runtime/preview-runtime/*`, `runtime/wf.cmd`, `runtime/wf-mcp.cmd`, `runtime/worldforge_bridge-1.2.1.jar`, `runtime/ui/*`)
- `release-1.3.3/terrain-atlas.json`

All bundled binaries, caches, `node_modules`, `node.exe`, and `MicrosoftEdgeWebView2RuntimeInstaller.exe` were ignored during source analysis.

## Recovered Implementations & Integration

| Area | Origin | Recovered into 1.4.1 | Notes |
|---|---|---|---|
| **Adaptive Native Preview (Bridge)** | 1.2.1 / 1.3.0 (`bridge/`) | `NativePreview.java`, `PreviewBudget.java`, `PreviewFluidQueue.java`, `mixin/*` (`IntegratedPreviewMixin`, `PreviewChunkMixin`, `PreviewGameRulesMixin`, `PreviewTicksMixin`), `worldforge_bridge.mixins.json`, `PreviewBudgetTest.java`, `BridgeServer.java`, `ClientWorlds.java`, `Operations.java`, `WorldForgeBridge.java`, `neoforge.mods.toml` | Integrated cleanly into 1.4.0 Bridge while preserving `InvertedRealmNativeTest.java` and all 1.4.0 codecs. Bumped Bridge to **1.4.1** (protocol 1). |
| **Adaptive Native Preview (UI)** | 1.2.1 / 1.3.0 (`apps/editor/src/`) | `lib/livePreview.ts`, `components/LivePreviewBar.tsx`, `lib/bridge.ts` (`PreviewProfile`, `LivePreviewOptions`, `PreviewProgress`, `cancelPreview`, `movePreview`), `styles.css`, `Viewport.tsx`, `App.tsx` | Restores FAST / BALANCED / FULL profiles, render/simulation/spawns/fluids controls, live MSPT/TPS/ticket/stall diagnostics, safe teleport (`movePreview`), and cancellation with ticket cleanup. Does not alter exported worldgen. |
| **Managed Development Preview Runtime** | 1.3.1–1.3.3 (`runtime/preview-runtime/`, `desktop.cjs`) | `desktop/preview-runtime/` (`build.gradle` with `prepareWorldForgePreview`, `settings.gradle`, Gradle 9.2.1 wrapper), `apps/editor/server/minecraftRuntime.ts`, `scripts/build-desktop.mjs`, `desktop/src-tauri/tauri.conf.json` | Official `net.neoforged.moddev` (`2.0.148`, NeoForge `21.1.267`, Java 21) prepares and caches `launch.json` once, reuses `~/.gradle` (`--offline` first), auto-detects JDK 21 or downloads SHA-256 verified Temurin 21, and launches Minecraft directly without repeated Gradle builds or Microsoft login. |
| **External Minecraft Instance Support** | 1.3.0–1.3.3 (`minecraftRuntime.ts`, `desktop.cjs`) | `apps/editor/server/minecraftRuntime.ts`, `workspaceApi.ts` (`/api/minecraft-runtime`, `/api/minecraft-instance`, `/api/minecraft-connect`), `ManageDialogs.tsx` | Detects Minecraft & NeoForge versions (`mmc-pack.json` / `minecraftinstance.json`), reports clear compatibility errors, discovers mods in `mods/`, installs compatible Bridge JAR (disabling older JARs as `.disabled`), and auto-resolves `worldforge-bridge/session.json`. Prism Launcher is **not** mandatory. |
| **Manual Project Management** | 1.3.0–1.3.3 (`portableService.ts`, `App.tsx`, `MenuBar.tsx`) | `POST /api/projects/save-session` in `workspaceApi.ts`, `App.tsx`, `MenuBar.tsx`, `ProposalsTab.tsx`, `ManageDialogs.tsx` | Manual saving by default (no 800ms autosave loop, no 4s disk polling). Opening a Blueprint creates an independent temporary session (`storageId = undefined`). Save and Save As (`Ctrl+Shift+S`) assign independent UUID `storageId`s, preventing ID conflicts on repeated Blueprint imports while keeping Minecraft namespaces & resource IDs unchanged. Unsaved-changes confirmation before switching/closing. |
| **Desktop Security & Lifecycle** | 1.3.0–1.3.3 (`desktop.ts`, `src-tauri/src/main.rs`) | `apps/editor/server/standalone.ts`, `desktop/src-tauri/src/main.rs`, `scripts/build-desktop.mjs` (`wf.cmd`, `wf-mcp.cmd`) | Localhost-only (`127.0.0.1`), security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`), per-session `HttpOnly; SameSite=Strict` cookie (`WF_DESKTOP_SESSION`), `NODE_OPTIONS`/`NODE_PATH` sanitization, graceful close confirmation (`worldforge-close` → `/desktop-exit`), and stdin-tied child shutdown + kill/wait to eliminate orphan processes. |
| **AI Connectivity Panel (New in 1.4.1)** | Consolidated onto 1.4.0 unified API | `components/AiIntegrationDialog.tsx`, `GET /api/ai/status`, `POST /api/ai/permissions`, `WF_API_TOKEN` Bearer auth, in-memory `recentActivity` ring buffer | Exposes local HTTP API endpoint & status, ready-to-copy MCP JSON config, `mcp.allowWrite` toggle, observable agent activity, proposal counts/shortcut, Creation Kit export, compact context export/copy, and Blueprint/patch import — reusing `apps/editor/server/mcp.ts` with zero duplicate APIs. |

## What Was Preserved from 1.4.0 (Not Downgraded)

- Advanced Worldgen & Lossless Editing (`nativeBaseline`, modular terrain composition, density functions, surface rules, carvers, `worldforge-patch`, selective exports).
- Unified AI operation registry (`apps/editor/server/mcp.ts` powering MCP, HTTP `/api/ai`, and CLI `wf op`).
- AI Proposal workflow (`apps/editor/server/proposals.ts` + `ProposalsTab.tsx` with manual review & approval).
- Deterministic Apply, conflict detection, journal, and rollback.
- Mod Content Intelligence catalogs and Portable AI Exchange.
- RespectCraft / Inverted Realm acceptance fixtures and `InvertedRealmNativeTest`.
