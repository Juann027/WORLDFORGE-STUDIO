# REPO_MAP

| Módulo | Caminho | Responsabilidade | Entrada |
|---|---|---|---|
| Editor | `apps/editor/` | UI React+TS (Vite). Hierarquia, viewport 2D/3D (Three.js), inspector, paleta, histórico/undo, autosave, exports, conexão Bridge | `src/App.tsx` |
| Workspace API | `apps/editor/server/workspaceApi.ts` | Plugin Vite: salvar/abrir/duplicar projetos e gravar exports em `workspace/` (127.0.0.1) | `/api/*` |
| Project core | `packages/project-core/src/` | Schema v1, criar/abrir/duplicar/validar, importação (PNG/JSON/ZIP/JAR como dados), exports Minecraft/Full/AI/Delta, diff, sha256, CLI | `index.ts`, `cli.ts` |
| Worldgen | `packages/worldgen/src/` | ResourceLocation, preset `ocean_islands` (gera JSON 1.21.1), preview aproximado, `TerrainSample`, `mergePreserving` | `oceanIslands.ts` |
| Calamidade | `packages/calamidade/src/` | Adaptadores versionados reservados (sky, atmosphere, light, effects, timeline, world_events, terrain, boss), detecção de dependência | `index.ts` |
| Bridge | `bridge/` | Mod NeoForge 21.1 `worldforge_bridge`: HTTP local com token, registries, conteúdo modded paginado (`Content.java`: `/v1/content/{kind}`), amostra nativa, teleporte (mundos `wf-*`) | `WorldForgeBridge.java`, `Operations.java` |
| Exemplo | `examples/ocean-islands/` | Projeto + Minecraft Export + AI Context gerados pela CLI (fixture do teste Java) | `worldforge.project.json` |

Arquivos de contrato: `docs/PROJECT_FORMAT.md`, `docs/BRIDGE_PROTOCOL.md`, `docs/EXPORTS.md`, `docs/LIMITATIONS.md`.

## Fluxo de dados
Inspector → `apply()` (histórico) → `Project` → `previewOceanIslands` (APROXIMADO) / Bridge `/v1/sample` (NATIVO) → `compareSamples` → exports (`buildResources` = preset gerado ⊕ JSON importado).

## Conteúdo modded e sincronia (0.3)
- `GET /v1/content/{block|fluid|entity|biome|tag|structure|structure_set|configured_feature|placed_feature|density_function}?q=&ns=&mod=&offset=&limit=&registry=` → `bridge.ts` `content()` → aba **Conteúdo** da paleta (`AssetPalette.tsx`). Registries de datapack exigem mundo aberto (409).
- Campos de bloco aceitam `mod:id[prop=v]` (`parseBlockState`, worldgen); escolha no navegador grava `project.contentRefs[id]` (mod, versão, propriedades, cor). `moddedRefs`/`effectiveDependencies` inferem dependências; AI Context (`ids.modded`) e Delta (`moddedRefs`) as levam. Nunca assets de terceiros.
- Sincronia: `previewWorldKey` (project-core) espelha o hash de `ClientWorlds` → `App.tsx` compara com o mundo aberto (`sync`, `nativeStale`) → `SyncBar`/badge DESATUALIZADA em `Viewport.tsx`.

## Comandos
- `npm run dev` · `npm test` (vitest: `packages/*/test`) · `npm run typecheck` · `npm run build`
- `npm run wf -- new <arq> --ns <ns>` · `validate <proj>` · `export <proj> --kind minecraft|ai|full --out <dir>` · `delta <base> <atual> --out <dir>`
- `cd bridge && ./gradlew test` → `DatapackCodecTest` (carrega `examples/.../datapack` via `RegistryDataLoader` + vanilla; `-Pwf.datapack=<dir>` para outro) e `BridgeHttpTest`.
- `./gradlew jar` → `bridge/build/libs/worldforge_bridge-0.2.0.jar` · `./gradlew runClient` (instância descartável em `bridge/run/client`).

## Onde estender
- Novo preset: `packages/worldgen/src/<preset>.ts` + `DimensionDef.preset` union em `project-core/src/schema.ts` + `buildResources`.
- Novo módulo (ores, structures…): reservar em `modules.<id>`; tab já existe em `ModulePanels.tsx`.
- Nova operação do Bridge: `Operations.java` + switch em `BridgeServer.handle` + `apps/editor/src/lib/bridge.ts` + `BRIDGE_PROTOCOL.md`.
