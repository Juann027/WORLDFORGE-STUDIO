# REPO_MAP

| Módulo | Caminho | Responsabilidade | Entrada |
|---|---|---|---|
| Editor | `apps/editor/` | UI React+TS (Vite). Hierarquia, viewport 2D/3D (Three.js), inspector, paleta, histórico/undo, autosave, exports, conexão Bridge | `src/App.tsx` |
| Workspace API | `apps/editor/server/workspaceApi.ts` | Plugin Vite: salvar/abrir/duplicar projetos e gravar exports em `workspace/` (127.0.0.1) | `/api/*` |
| Project core | `packages/project-core/src/` | Schema v1, criar/abrir/duplicar/validar, importação (PNG/JSON/ZIP/JAR/pasta como dados), exports Minecraft/Full/AI/Delta, diff, sha256, CLI. 0.4: `dimensions.ts` (terrain × imported), `biomes.ts` (biomas = JSON em `resources`), `worldgenImport.ts` (classificação, campos editáveis, overrides de JAR) | `index.ts`, `cli.ts` |
| Worldgen | `packages/worldgen/src/` | ResourceLocation, motor de terreno com 5 presets (`terrain.ts`: ocean_islands, continents, mountains, flat, floating_islands; `oceanIslands.ts` = wrappers de compatibilidade), preview aproximado, `TerrainSample`, `mergePreserving` | `terrain.ts` |
| Calamidade | `packages/calamidade/src/` | Cenas Calamidade 0.17.1, schemas, runtime Java e detecção de dependência | `index.ts` |
| Bridge | `bridge/` | Mod NeoForge 21.1 `worldforge_bridge`: HTTP local com token, registries, conteúdo modded paginado (`Content.java`: `/v1/content/{kind}`), amostra nativa, teleporte (mundos `wf-*`) | `WorldForgeBridge.java`, `Operations.java` |
| Exemplo | `examples/ocean-islands/` | Projeto + Minecraft Export + AI Context gerados pela CLI (fixture do teste Java) | `worldforge.project.json` |

Arquivos de contrato: `docs/PROJECT_FORMAT.md`, `docs/BRIDGE_PROTOCOL.md`, `docs/EXPORTS.md`, `docs/LIMITATIONS.md`.

## Fluxo de dados
Inspector/aba Biomes → `apply()` (histórico) → `Project` → `previewTerrain` (APROXIMADO) / Bridge `/v1/sample` (NATIVO) → `compareSamples` → exports (`buildResources` = preset gerado ⊕ JSON importado).

## Conteúdo modded e sincronia (0.3)
- `GET /v1/content/{block|fluid|entity|biome|tag|structure|structure_set|configured_feature|placed_feature|density_function}?q=&ns=&mod=&offset=&limit=&registry=` → `bridge.ts` `content()` → aba **Conteúdo** da paleta (`AssetPalette.tsx`). Registries de datapack exigem mundo aberto (409).
- Campos de bloco aceitam `mod:id[prop=v]` (`parseBlockState`, worldgen); escolha no navegador grava `project.contentRefs[id]` (mod, versão, propriedades, cor). `moddedRefs`/`effectiveDependencies` inferem dependências; AI Context (`ids.modded`) e Delta (`moddedRefs`) as levam. Nunca assets de terceiros.
- Sincronia: `previewWorldKey` (project-core) espelha o hash de `ClientWorlds` → `App.tsx` compara com o mundo aberto (`sync`, `nativeStale`) → `SyncBar`/badge DESATUALIZADA em `Viewport.tsx`.

## Terreno, biomas e dimensões importadas (0.4)
- `DimensionDef.preset`: `TerrainPreset` (`type` ∈ `TERRAIN_PRESET_TYPES`, `params: TerrainParams` compartilhado; `TERRAIN_PRESETS[type].unused` esconde campos na UI) ou `ImportedPreset` (`worldforge:imported`, `source` = JSON da dimensão em `resources`; nunca convertido). Guardas: `isTerrainDimension`/`isImportedDimension`.
- ocean_islands gera saída byte-idêntica à 0.3 com os campos novos nos padrões (cavernas off, sem camada profunda, sem clima/transição).
- Biomas: zonas por continentalidade (oceano / transição / terra) + `extraBiomes` por ponto climático → partição 6×6 temperatura×umidade por zona no `multi_noise` (sem lacunas). Ruídos `_temperature`/`_humidity` só com extras.
- Biomas do projeto = `resources["data/<ns>/worldgen/biome/<id>.json"]`, editados por `setPath` (preserva features/spawns/desconhecidos). UI: `BiomesPanel.tsx`.
- Importação: `normalizeImportPath` (src/main/resources, pasta raiz de ZIP); worldgen de JAR entra em `resources` + `resourceOrigins` e só é exportado se modificado (`isUnmodifiedThirdParty`). `analyzeWorldgen` lista editáveis/não suportados; `EDITABLE_FIELDS` alimenta o inspector de dimensão importada.
- Camadas de material (0.4.1): `TerrainParams.layers: MaterialLayer[]` (ID estável `layer-N`, `newLayerId`), modo `surface` (`stone_depth`, acompanha o relevo) ou `absolute` (`y_above`/`not`, estratos). Precedência: bedrock › praia/fundo › camadas na ordem › topo/subsuperfície › profunda › `default_block`. Lista vazia/desligada = surface_rule anterior byte a byte. `materialAt`/`columnBands` = modelo TS (preview + vista lateral em `LayersEditor.tsx`); paleta grava no campo `layer:<id>`. Dimensões importadas não são tocadas.
- Regras procedurais (0.4.2): `MaterialLayer.conditions` (AND; `y_range`→`y_above`/`not`, `biome`→`biome_is`, `noise`→`noise_threshold` com ruído `<dim>_<layer>_<cond>` e firstOctave = -log2(escala), `steep`, `cold`→`temperature`; `negate`→`not`) e `mix` (faixas de `noise_threshold` em sequência, `block` = fallback). Indisponíveis (sem surface rule vanilla): `UNAVAILABLE_CONDITIONS`. Preview: `layerNoiseApprox`; palette grava `layer:<id>:mix:<j>`.

## Minérios (0.5)
- `modules.ores.ores: OreDef[]` (`worldgen/ores.ts`): targets bloco/#tag → blockstate, Y mín/máx (uniform/trapezoid plateau 0), size, count, rarity_filter, discard, biomas, `reuse` (placed_feature existente). Gera `configured_feature/ore_<id>` + `placed_feature/ore_<id>`.
- `project-core/src/ores.ts` `applyOres` (chamado em `buildResources`): biomas exportados pelo projeto recebem a feature em `features[6]` (UNDERGROUND_ORES, sem duplicar, sem mutar `resources`); biomas externos → `data/<ns>/neoforge/biome_modifier/ore_<id>.json` (`neoforge:add_features`, alcance GLOBAL, avisado na validação/UI/AI Context).
- UI: `OresPanel.tsx` (aba Ores); paleta grava campos `ore:<id>:target|state:<j>|biome|reuse` (`setOreField`), inclusive tags/biomas/placed_features do navegador de conteúdo.
- Teste: `WorldgenPresetsTest.oresInRealChunks` coloca a placed_feature real (`placeWithBiomeCheck`) num `WorldGenLevel` mínimo (Proxy) sobre ProtoChunks, com tags de bloco ligadas via `TagLoader`.
- Codecs reais: `npx tsx scripts/preset-packs.ts` → `cd bridge && ./gradlew test --tests '*WorldgenPresetsTest*'` (todos os presets + bioma + clima/transição/cavernas; `materialLayersInRealChunks` gera chunks reais com surface rules e confere blocos por profundidade; `-Pwf.packs=<dir>`).

## Estruturas (0.6.1)
- `modules.structures {structures: StructureDef[], sets: StructureSetDef[]}` (`worldgen/structures.ts`): template NBT (`data/<ns>/structure/*.nbt`) ou `reuse` de structure existente → `template_pool/<id>` (single_pool_element) + `structure/<id>` (`minecraft:jigsaw`, size 1, start_height + heightmap, terrain_adaptation) → `structure_set/<id>` (`random_spread`, peso por entrada). Leitor/escritor NBT mínimo, `spreadCandidate` (= `RandomSpreadStructurePlacement`).
- `project-core/src/structures.ts`: `applyStructures` (em `buildResources`), validação (alcance GLOBAL), `binaryResources` (só NBT do usuário, referenciado por estrutura ativa, sha256 conferido). Exports recebem `binaries`: `minecraftExport/aiContextExport/deltaExport/previewDatapackFiles/previewWorldKey(p, …, binaries)`; `datapackHash` = `ClientWorlds.hash` (bytes). NBT entra como arquivo (nunca texto) em Minecraft/AI Context/Delta.
- Bridge `/v1/apply`: `binaries {caminho: base64}` só `data/<ns>/structure/*.nbt`, validado por `NbtIo.readCompressed` (≤ 1 MiB cada, 3 MiB total), gravado byte a byte.
- UI: `StructuresPanel.tsx` (biblioteca com caixa isométrica + materiais, conjuntos, mapa de tentativas); paleta grava `structure:<id>:biome|reuse|template` e `set:<id>:add`.
- Teste: `StructuresTest` (codecs reais, random_spread × editor, geração real do NBT num chunk, fluxo binário do Preview); fixture em `scripts/preset-packs.ts` (`wf-expect.json`).

## Structure Assembly (0.8.1)
- `worldgen/nbt.ts`: NBT tipado com round-trip byte a byte (MUTF-8, ordem, tipos de lista) + `gunzipBytes`/`gzipStored` síncronos (sem zlib; gzip stored determinístico).
- `worldgen/assembly.ts`: `PieceDef` (template + `connectors?` editados), `PoolDef` (elementos com peso 1..150/projeção, fallback), `AssemblyDef` em `StructureDef.assembly` (start_pool, size 1..20, max_distance ≤128/116, start_jigsaw_name). `readJigsaws`/`applyConnectors` (variante: todos os jigsaws substituídos, removidos viram final_state), `generatePools`, `analyzeConnections` (= JigsawBlock.canAttach estático), `previewAssembly` (BFS por caixas, RNG próprio), `assemblyPreset` (vila/dungeon/ruínas com NBT placeholder).
- `project-core/src/structures.ts`: `piecesOf/poolsOf`, `assemblyReach` (pools/peças alcançáveis de composições ativas → só esses exportam), variantes em `binaryResources` (`data/<ns>/structure/wf_variant/<peça>.nbt`, derivadas dos bytes originais com sha conferido), `validateAssemblies`, `autoAssemblePieces` (NBTs importados → peças + pools pelos conectores), `applyAssemblyPreset`, `refreshNbtJigsaws`. `importEntries` agora resume o NBT (com jigsaws) de forma síncrona. Delta calcula hash das variantes da base.
- UI: `AssemblyPanel.tsx` (modo Assembly da aba Structures: biblioteca, editor de conectores, pools, composição + preview, grafo pools↔peças). Composições aparecem como estruturas no modo Estruturas (biomas/vertical/conjuntos).
- Teste: `project-core/test/assembly.test.ts`; `StructuresTest.assemblyConnectsInRealChunk` monta a vila do fixture pelo JigsawPlacement real (peças/junções, variante carregada, jigsaws substituídos).

## Underground (0.8.2)
- `worldgen/underground.ts`: `TerrainParams.caveGenerators` (cheese/spaghetti/tunnel/fissure → density functions combinadas por `min` no final_density; escala, esticamento vertical, abertura, intensidade = 2ª oitava, frequência = máscara, faixa Y; guarda da bedrock), `aquifer` (aquifers_enabled + router barrier/fluid_level_floodedness/fluid_level_spread/lava com ruídos próprios), `undergroundBiomes` (router `depth` = densidade do terreno/128; multi_noise: superfície depth [-2, d0], faixas [d_i, d_{i+1}) com partição climática, continentalness total). Decoração `CaveDecoSpec` (patch = vegetation_patch/waterlogged, column = block_column, scatter = random_patch, multiface = glow_lichen, feature = configured_feature existente; environment_scan chão/teto, surface_relative_threshold_filter). `UNDERGROUND_PRESET_DATA` (lush, dripstone, flooded, crystal, dry). `terrain.ts`: integração + `undergroundSection` (corte vertical aprox.).
- Vegetation `kind: 'cave'` (`vegStep`: etapas 2/7/9) reaproveita injeção em biomas do projeto e biome modifiers. `project-core/src/underground.ts`: `applyUndergroundPreset` (bioma `<ns>:<kind>_cave` + geradores + aquífero + faixa + decorações).
- UI: `UndergroundPanel.tsx` (aba Underground) + aviso no Inspector. Saída legada byte a byte quando os campos novos estão vazios.
- Teste: `project-core/test/underground.test.ts`; `UndergroundTest` (Bridge): formas avaliadas com NormalNoise real, biomas por profundidade, decoração de chão/teto e aquífero em chunks reais (dimensão `wf_presets:underground` do fixture).

## Advanced Terrain & Biomes (0.8.3)
- `worldgen/relief.ts`: `TerrainParams.relief: ReliefModifier[]` (hills/ridges/valleys/plateaus/cracks/detail; ID estável, enabled, op add|max|min, amplitude, escala, frequência = máscara de cobertura, intensidade = forma, região all|land|ocean por continentalidade, blend = largura da transição). `reliefDensity` encadeia `density_function/<dim>/relief_<id>` (cache_2d; total_i = total_{i-1} + máscara·Δ) e o relevo do preset recebe `+ ref` antes do piso do oceano → cavernas/aquífero/depth/surface rules seguem o relevo final. `ReliefApprox` = modelo TS (preview, `undergroundSection`). Floating ignora.
- `worldgen/climate.ts`: `TerrainParams.climate: AdvancedClimate` (enabled; escala/amplitude/deslocamento por eixo temperature/humidity/erosion/weirdness → router temperature/vegetation/erosion/ridges; continents = ruído-base; depth = densidade/128). `ClimateBiome.intervals` → entrada explícita do multi_noise (offset 0; demais offset `EXPLICIT_PRIORITY`). `terrain.ts biomeRows` monta todas as entradas; `nearestRow` = fitness do multi_noise (preview). `TerrainSample.climate` = mapas aproximados.
- Desligado/vazio = saída anterior byte a byte; migração por padrões (`parseProject`); `switchTerrainPreset` mantém relief/climate.
- UI: `ReliefEditor.tsx` (Inspector: lista ordenável + perfil aproximado), `BiomesPanel` (clima avançado + faixas por bioma), Viewport (seletor Clima…).
- Teste: `project-core/test/relief.test.ts`; `ReliefClimateTest` (Bridge): altura real = preset + density function encadeada, intervalo de erosão respeitado, biomas subterrâneos preservados (dimensão `wf_presets:relief`).

## Dimension Properties (0.8.4)
- `worldgen/dimensionType.ts`: `DIMENSION_TYPE_FIELDS` (chave JSON, grupo, tipo, limites dos codecs, consequência) — também gera `EDITABLE_FIELDS.dimension_type`; `validateDimensionTypeJson` (= DIRECT_CODEC + guardY), `dimensionTypeWarnings` (aceito pelo codec, mas efeito inesperado), `DIMENSION_TYPE_PRESETS` (overworld/nether/end/eternal_night/eternal_day; nunca min_y/height/logical_height), `buildDimensionType` (legado ⊕ `TerrainParams.dimensionType`; vazio = byte a byte; min_y/height sempre do terreno).
- `project-core/src/dimensions.ts`: `dimensionTypeRef/Users`, `effectiveDimensionType`, `setDimensionTypeField` (preset: override; importada: `setPath` no JSON, min_y/height sincronizam `noise.min_y/height` do noise_settings do projeto), `applyDimensionTypePreset`, `duplicateDimensionType` (cópia `<dim>_type` só para a dimensão), `createOwnDimensionType` (tipo externo → próprio), `validateDimensionProperties` (em `validateProject`: codec, sincronia, compartilhamento).
- UI: `DimensionProperties.tsx` nos dois inspectors (grupos, ⓘ, consequências, campos ausentes com ＋/✕, aviso de compartilhamento com Duplicar / "editar compartilhado").
- Teste: `project-core/test/dimensionProps.test.ts`; `DimensionPropertiesTest` (Bridge): validador = codec real em 21 casos; tipos exportados no registry com min_y/height = noise_settings (fixture: flat dia eterno, mountains Nether, floating_islands End).

## Quality of Life (0.9.1)
- Bridge: `DisposableWorlds.java` (lógica pura: listar/proteger/excluir/retenção com todas as travas) + `ClientWorlds` (thread de disco `WorldForge-Worlds`, mundo aberto/alvo do Preview = ocupado) → `/v1/worlds*` (`BridgeServer`/`Operations`). Teste: `DisposableWorldsTest` (saves reais, marcador inválido/link, mundo-link, links internos, traversal, aberto, protegido, retenção).
- Instância de testes reutilizável: `build.gradle` (`-Pwf.instance` > `WF_MC_INSTANCE` > `~/.worldforge/config.json mcInstance` > `run/client`) + `wfInstanceCheck` (`worldforge-instance.json`: MC diferente recusa, NeoForge diferente avisa).
- Workspace: `apps/editor/server/workspaceCore.ts` (`WF_WORKSPACE` > `~/.worldforge/config.json` (`WF_HOME`) > `<repo>/workspace` legado; `migrationPlan`/`migrate` = cópia COPYFILE_EXCL + sha256 + hashes dos assets do projeto, relatório em `migrations/`) → `/api/config`, `/api/migrate` (`workspaceApi.ts`). Teste: `project-core/test/workspaceMigration.test.ts`.
- Editor: `lib/ui.ts` (prefs `wf.ui`: larguras, seções recolhidas, módulo; `useDebounced`; `installCollapsibles` = clique na legenda de qualquer fieldset), splitters em `App.tsx`, preview com debounce 120 ms + cache de 8 amostras, busca de módulos (`ModulePanels`), avisos na `StatusBar` (problemas, NBT ausente, dependências, versão do MC), `ManageDialogs.tsx` (Mundos de teste, Workspace e instância, Diagnóstico do Bridge).
- Windows: `scripts/start-editor.bat` (instala só se `package-lock.json` mudou: `needs-install.mjs`), `start-bridge.bat` (repassa `-P…`), `start-all.bat`.

## AI Integration & Automation (0.9.2)
- `project-core/src/node/apply.ts` (só Node, fora do bundle): `readPackage` (sha256 de origem), `planApply` (ações create/update/delete/skip, conflitos, autorizações, `planSha256`), `apply` (lock, backup, escrita atômica, ledger `.worldforge/ledger.json`, relatório), `rollback`. CLI: `wf plan-apply|apply|rollback` (`cli.ts`).
- `apps/editor/server/projectService.ts`: `loadProject` (bins do workspace), `buildPackage` (AI/Delta do projeto SALVO em `exports/<id>/<kind>`), `planFor/applyFor` (só `consumers` autorizados), `compactPlan`. `workspaceCore.ts`: `consumers`/`mcp.allowWrite` no config do usuário, `writeProjectChecked` (sha esperado + lock). `workspaceApi.ts`: `/api/consumers`, `/api/apply/{plan,run,rollback}` (serviço via `ssrLoadModule`), PUT do projeto com `x-wf-expected-sha256` (editor detecta gravação do MCP/CLI).
- `apps/editor/server/mcp.ts`: servidor MCP stdio (`npm run wf-mcp`), 9 ferramentas, schemas + validação de argumentos, escrita opt-in, respostas compactas.
- UI: `ApplyDialog` em `ManageDialogs.tsx` (Exportar › Aplicar em projeto consumidor…).
- Teste: `project-core/test/apply.test.ts` (apply, conflitos, base, remoção, dependências, links, traversal, origem adulterada, lock, rollback, MCP).

## Vegetação (0.6.2)
- `modules.vegetation.items: VegetationDef[]` (`worldgen/vegetation.ts`): kind `tree` (`minecraft:tree`, trunk placers sem campos extras, foliage placers com o campo de altura de cada um), `plant`/`mushroom` patch (`random_patch` + `simple_block`, weighted_state_provider), `mushroom` gigante (`huge_red/brown_mushroom`), `aquatic` (`seagrass`/`kelp`/`sea_pickle`), `reuse` (placed_feature existente). Compartilhado: biomas, count, rarity_filter, suporte (`matching_blocks` abaixo, blocos/#tags), altitude (superfície = heightmap; faixa = height_range + environment_scan).
- `project-core/src/vegetation.ts` `applyVegetation` (em `buildResources`): biomas do projeto recebem `veg_<id>` em `features[9]` (VEGETAL_DECORATION; `injectOreFeature(..., step)`), externos → `neoforge/biome_modifier/veg_<id>.json` (global, avisado). Paleta: `veg:<id>:tree:trunk|foliage|dirt|mushroom:cap|stem|mat:<j>|support[:<j>]|biome|reuse`.
- UI: `VegetationPanel.tsx` (lista, inspector, silhueta da árvore, tentativas/chunk). Teste: `VegetationTest` gera árvore/flores/cogumelo em chunks reais do bioma mist (fixture em `preset-packs.ts`).

## Mob Spawns (0.7)
- `modules.mob_spawns.rules: SpawnRule[]` (`project-core/src/mobSpawns.ts`): `add` (entidade, categoria, peso, minCount/maxCount, `spawn_costs` opcional) ou `remove` (todas as categorias). `applySpawns` (em `buildResources`): biomas do projeto → cópia do JSON com a entrada substituída/acrescentada em `spawners.<categoria>` e `spawn_costs` (resto preservado); externos → `neoforge/biome_modifier/spawn_<id>.json` (`add_spawns`/`remove_spawns`) + `spawn_cost_<id>.json` (`add_spawn_costs`). Ordem igual ao NeoForge: adições, depois remoções. `removeBiomeSpawn` edita o JSON do bioma do projeto direto (desfazível).
- UI: `MobSpawnsPanel.tsx` (regras por categoria, inspector, caixa da hitbox do Bridge, spawns efetivos + barras de peso por bioma do projeto). Paleta: `spawn:<id>:entity|biome` (entity grava categoria/largura/altura em contentRefs).
- Teste: `MobSpawnsTest` (codecs reais: listas/pesos/grupos/custos do bioma do projeto; modifiers aplicados por `ModifiableBiomeInfo` num bioma vanilla).

## Comandos
- `npm run dev` · `npm test` (vitest: `packages/*/test`) · `npm run typecheck` · `npm run build`
- `npm run wf -- new <arq> --ns <ns>` · `validate <proj>` · `export <proj> --kind minecraft|ai|full --out <dir>` · `delta <base> <atual> --out <dir>`
- `cd bridge && ./gradlew test` → `DatapackCodecTest` (carrega `examples/.../datapack` via `RegistryDataLoader` + vanilla; `-Pwf.datapack=<dir>` para outro) e `BridgeHttpTest`.
- `./gradlew jar` → `bridge/build/libs/worldforge_bridge-1.0.0.jar` · `./gradlew runClient` (instância descartável em `bridge/run/client`).

## Onde estender
- Novo preset: entrada em `TERRAIN_PRESETS` (`terrain.ts`; forma nova = ramo em `generateTerrain`/`previewTerrain`) + caso em `WorldgenPresetsTest` se tiver asserção própria.
- Novo módulo (ores, structures…): reservar em `modules.<id>`; tab já existe em `ModulePanels.tsx`.
- Nova operação do Bridge: `Operations.java` + switch em `BridgeServer.handle` + `apps/editor/src/lib/bridge.ts` + `BRIDGE_PROTOCOL.md`.

## Mod Content Intelligence (1.1.0)
- `apps/editor/server/catalog.ts`: snapshots persistentes `workspace/catalogs/<id>.json`, índices por registry/ID, paginação e metadados declarados. Integra BridgeClient (/v1/hello + /v1/content), CLI, MCP e API de workspace.
- `apps/editor/server/worldgenWorkflow.ts`: criação compacta usando presets/templates, vinculação de catálogo no projeto, contentRefs e validação associada.
- `AssetPalette.tsx`: navegador existente com seleção de catálogo, filtros, sincronização e fallback ao vivo.
- Guia de ferramentas: [MCP_CONTENT_INTELLIGENCE.md](MCP_CONTENT_INTELLIGENCE.md).

## Portable AI Exchange (1.2)
`packages/project-core/src/worldgenCreation.ts` centraliza defaults compartilhados com MCP. `blueprint.ts` resolve operações e produz a revisão, `blueprintSchema.ts` valida os valores, `creationKit.ts` exporta o contrato e `portablePackage.ts` lê arquivos de dados. Entradas: `PortableDialog.tsx` e `node/portableCli.ts`. Para atualizar tipos derivados, execute `node scripts/blueprint-schema.mjs`; para recriar exemplos, `node --import tsx scripts/portable-examples.ts`.

## Worldgen avançado e edição sem perdas (1.3)
- `worldgen/src/density.ts`: catálogo de nós (`DENSITY_NODE_SPECS`), `densityComponents` (analisa max/min/add do `final_density` em ground/floating/band/caverns), `composeComponents`/`compileComponent` (componentes + union/intersection/subtract/blend + máscara Y), `DensityEvaluator`/`densitySection` (APROXIMADO).
- `worldgen/src/surfaceRules.ts` (inspeção, modelos, editar, `SurfaceEvaluator`), `worldgen/src/carvers.ts` (`buildCarver`, `CARVER_FIELDS`). `terrain.ts`: `params.components`/`params.surfaceRules` (vazio = saída 1.2).
- `project-core/src/worldgenImport.ts`: `nativeBaseline` (`recordBaseline`, `unchangedNativeText` usado em `buildResources`).
- `project-core/src/nativeWorldgen.ts`: `changeSet`/`resourceDiff`/`revertResource`/`verifyRoundTrip`, `selectiveExport` (datapack|modified|mod|patch), `projectFromWorldgen`.
- `project-core/src/worldgenPatch.ts`: `worldforge-patch` v1 (`applyWorldgenPatch`, `PATCH_SCHEMA`, `resourcePath('@kind/ns:id')`). `worldgenContext.ts`: contexto compacto para IA.
- `node/apply.ts`: delta `native-baseline` reconhece arquivos do consumidor pela baseline.
- CLI: `import-worldgen`, `changes`, `patch`, `context`, `export --kind modified|mod|patch`. MCP (`server/mcp.ts`): `list_native_resources`, `get_worldgen_context`, `get_terrain_components`, `apply_worldgen_patch`, `export_modified`.
- UI: `WorldgenPanel.tsx` (Composição/Density/Superfície/Carvers/Recursos nativos), `BiomeGeneration.tsx`.
- Aceitação: `examples/inverted-realm/` + `project-core/test/invertedRealm.test.ts`; `worldgen/test/composition.test.ts`.

## Plataforma unificada (1.4)
- API única: `apps/editor/server/mcp.ts` `createMcp(root)` → `{ tools, call, handle }`. `call()` = MCP stdio (`handle`), HTTP `/api/ai/*` (`workspaceApi.ts`), CLI `wf op` (`cli.ts`) e `wf-mcp.mjs call`. Novas: `list_operations`, `propose_worldgen_patch`, `list/get/review_proposal`, `preview_approximate`, `request_native_preview`, `native_preview_status`. Guia: [AI_API.md](AI_API.md).
- `apps/editor/server/proposals.ts`: propostas em `<projeto>/proposals/*.json`, `checkPatch` (patch + validação sem novos erros), `compactChanges`.
- `project-core/src/worldgenPatch.ts`: ops semânticas `component.shift`, `spawn.scale|set`, `biome.create`, `structure.add`. `worldgenContext.ts`: `alvo#/ponteiro`, `schema` opcional.
- UI: `ProposalsTab.tsx` (Worldgen › Propostas IA), `ShiftBand` em `WorldgenPanel.tsx`, `BridgeInstall` em `ManageDialogs.tsx`.
- `workspaceApi.ts`: `workspaceHandler(repoRoot, loaders)` (Vite dev e standalone), `/api/bridge-jar`. `server/standalone.ts`: servidor sem Vite (dist + API, 127.0.0.1, `WORLDFORGE_READY <url>`).
- Desktop: `desktop/src-tauri` (Rust: inicia `node server/worldforge-server.mjs`, navega para a URL, encerra junto), `desktop/ui` (tela de carregamento), `scripts/build-desktop.mjs` (esbuild + Node oficial com SHA-256 + Bridge → `desktop/staging`). Guia: [DESKTOP.md](DESKTOP.md).
- Medição: `scripts/measure-context.ts` → [TOKEN_EFFICIENCY.md](TOKEN_EFFICIENCY.md). Nativo: `scripts/ir-native-fixture.ts` → `bridge/.../InvertedRealmNativeTest.java`.
- Comandos: `npm run desktop:prepare|desktop:build`, `npm run wf -- op <ferramenta> '<json>'`.

## Recuperação Desktop & Preview Nativo (1.4.1)
- Bridge 1.4.1 (`bridge/`): `NativePreview.java`, `PreviewBudget.java`, `PreviewFluidQueue.java`, `mixin/*` (`IntegratedPreviewMixin`, `PreviewChunkMixin`, `PreviewGameRulesMixin`, `PreviewTicksMixin`), `worldforge_bridge.mixins.json`, `PreviewBudgetTest.java` (perfis `FAST`/`BALANCED`/`FULL`, limites de chunks/fluidos, teleporte seguro, cancelamento com limpeza de tickets).
- Runtime Minecraft (`apps/editor/server/minecraftRuntime.ts` + `desktop/preview-runtime/`): Managed Development Preview (ModDevGradle `prepareWorldForgePreview` → cache `launch.json`, detecção/download verificado de JDK 21) e External Minecraft Instance (inspeção de versões MC/NeoForge, compatibilidade, mods, instalação de Bridge e leitura de `session.json`).
- Gerenciamento manual de projetos: `POST /api/projects/save-session` (`storageId` UUID independente, sem autosave permanente nem polling de 4 s em disco), `App.tsx`, `MenuBar.tsx`.
- Conectividade IA: `apps/editor/src/components/AiIntegrationDialog.tsx`, `GET /api/ai/status`, `POST /api/ai/permissions`, `WF_API_TOKEN` opcional e histórico em memória de chamadas `/api/ai/call`.
- Testes: `packages/project-core/test/desktop141.test.ts`; relatório de recuperação em [RECOVERY-1.4.1.md](RECOVERY-1.4.1.md).

## Biblioteca modular & composição (1.5.0) — guia: [MODULES.md](MODULES.md)
- `project-core/src/composition/`: `contract.ts` (formatos, tipos de parâmetro, `evalExpr` seguro, `resolveTemplate`, `validateModuleDef`), `registry.ts` (`ModuleRegistry` builtin ⊕ workspace ⊕ projeto ⊕ importado, `extends`, `discoverModules`, `moduleSchema`), `compiler.ts` (`compileComposition`, `expandComposition`, `uncompile`, `compositionStore` = `project.modules.composition`, `Owned`), `ops.ts` (`COMPOSITION_OPS` → `applyCompositionOp`, delegado por `worldgenPatch.ts`), `recipes.ts` (`recipeFromComposition`, `exportRecipe`, `importLibrary` com remapeamento, `configuredModule`), `kit.ts` (Creation Kit 2.0), `preview.ts` (`compositionPreview`), `library/*.json` (56 módulos + 3 receitas).
- API: `apps/editor/server/compositionTools.ts` (14 ferramentas, incluídas em `mcp.ts`; biblioteca de workspace em `<workspace>/modules|recipes`). CLI: `modules`, `patch` (aceita composição), `module-save`, `recipe-save`, `recipe-export`, `recipe-import`.
- UI: `apps/editor/src/components/CompositionPanel.tsx` (aba **Modules** em `ModulePanels.tsx`); `ProposalsTab.tsx` aceita composição colada.
- Testes: `project-core/test/composition15.test.ts`; nativo: `scripts/composition-pack.ts` → `bridge/.../CompositionNativeTest.java`, `scripts/ir-native-fixture.ts` (`composed/`) → `InvertedRealmNativeTest`. Exemplos: `examples/composition/`, `examples/inverted-realm/compositions/`. Medição: `scripts/measure-context.ts` (seção 1.5).
