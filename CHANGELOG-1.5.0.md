# WorldForge Studio 1.5.0 — Modular Worldgen Library & Semantic Composition

Base: `v1.4.1`. Tudo da 1.4.1 continua igual: desktop, preview nativo, edição sem perdas, salvamento manual, propostas de IA e export determinístico. Sem composição, a serialização do projeto não muda.

## Arquitetura (reuso, sem motor paralelo)
- `packages/project-core/src/composition/`: contrato (`contract.ts`), registro (`registry.ts`), compilador (`compiler.ts`), ops (`ops.ts`), receitas/pacotes (`recipes.ts`), Creation Kit 2.0 (`kit.ts`), preview (`preview.ts`).
- O compilador só **emite para as estruturas que já existiam** (componentes de densidade, cavernas, relevo, camadas, surface rules, clima/biomas, vegetação, minérios, spawns, estruturas, recursos nativos); `packages/worldgen` continua sendo o único gerador. Saída nativa sem dependência de runtime do WorldForge.
- Composições salvas em `project.modules.composition` com propriedade (`owned`) por recurso: recompilação incremental, remoção limpa, recursos não relacionados byte a byte idênticos, edição manual detectada por sha (só sobrescreve com `force`).

## Contrato de módulo (`worldforge-module` v1)
ID com namespace estável, `moduleVersion`, categoria, descrição + linha `ai` compacta, parâmetros tipados (13 tipos, padrão, faixa, `advanced`), `provides/requires/recommends/conflicts/exclusive`, emissões declarativas com expressões seguras (sem `eval`) e metadados visuais. Módulos configurados por `extends` (sem código). Validação com mensagens `caminho: mensagem`.

## Biblioteca built-in — 56 módulos + 3 receitas
- Terreno (12): rolling_terrain, mountain_ranges, extreme_mountains, plateaus, deep_valleys, fractured_highlands, floating_islands, floating_continents, vertical_terrain_bands, overhangs, archipelago, craters_basins.
- Subterrâneo (8): organic_caverns, mega_caverns, interconnected_tunnels, vertical_fissures, underground_lakes, localized_aquifers, crystal_caverns, underground_biome_layers.
- Biomas e ambiente (8): dense_forest, sparse_forest, alien_forest, crystal_ecosystem, volcanic_region, desolate_wasteland, underground_ecosystem, floating_island_ecosystem.
- Superfície e geologia (7): layered_geology, surface_materials, cliff_materials, ceiling_materials, crystal_deposits, erosion_transitions, biome_surface.
- Vegetação e features (8): forest_density, giant_vegetation, ground_vegetation, hanging_vegetation, crystal_formations, rock_formations, feature_clustering, rare_landmarks.
- Estruturas (8): scattered_ruins, rare_ruins, rare_landmark_structures, underground_structures, floating_island_structures, structure_clusters, nbt_template_distribution, jigsaw_distribution.
- População (5): creature_habitat, biome_spawns, altitude_habitat, rare_creatures, environmental_population.
- Receitas: `worldforge:sky_archipelago`, `worldforge:crystal_underworld`, `worldforge:fantasy_realm` (aninhada).

## Composição semântica
`worldforge-composition` v1: dimensão (existente ou `create`), parâmetros compartilhados, instâncias por categoria, referências `@instância` a biomas criados, receitas com `params/overrides/replace/disable` (≤ 4 níveis, ciclos recusados). Diagnósticos: dependências, conflitos, slots exclusivos, faixas verticais fora da dimensão, ilhas × pico do relevo, biomas sem posição, colisão de IDs/namespace.
Dimensões importadas: edições nativas cirúrgicas (componente em `final_density`, surface rules, entrada no `biome_source`, features/spawns/estruturas em biomas); módulos só de terreno gerado são recusados com mensagem clara.

## Editor — aba **Modules**
Biblioteca com busca/filtros por categoria, receitas ("usar"), instâncias (ativar, mover, duplicar, remover, substituir), controles gráficos dos parâmetros (slider, faixa, enum, cor, listas com autocompletar de biomas, avançados sob demanda), capacidades/dependências, salvar como módulo/receita, exportar/importar, editor JSON especialista e preview APROXIMADO (faixas de altitude, perfil de altura, biomas, materiais, estruturas, vegetação, população). JSON nativo e density functions continuam nas abas existentes.

## IA (mesma API: MCP = `/api/ai` = `wf op`)
Novas ferramentas: `list_worldgen_modules`, `get_worldgen_module` (`paramsOnly`), `list_recipes`, `get_recipe`, `get_composition`, `validate_composition`, `preview_composition`, `inspect_composition_output`, `compose_worldgen!`, `propose_composition`, `save_recipe!`, `export_recipe`, `import_library!`, `composition_ops`. As ops `composition.set|remove`, `module.add|set|remove|replace|enable|move`, `library.save` fazem parte do `worldforge-patch` (propostas, revisão, sha de revisão e permissões de escrita inalterados).
CLI: `wf modules`, `wf patch <proj> <composição.json>`, `wf module-save`, `wf recipe-save`, `wf recipe-export`, `wf recipe-import`.
Creation Kit 2.0: `kit.json.composition` (índice compacto, esquemas só das categorias da tarefa, esquemas de composição/receita/módulo, exemplos incluindo incremental) + seção no `AGENT.md`; kits por tarefa (`full|terrain|caves|biomes|vegetation|structures|population`; CLI `wf creation-kit --out DIR --task caves`).

## Medição (estimativa ≈ caracteres/4) — [docs/TOKEN_EFFICIENCY.md](docs/TOKEN_EFFICIENCY.md)
Caso A: 22,5 % do baixo nível (5,9 % via receita); edição incremental: 4,2 %; Caso B (Inverted Realm): 27,2 %. Kit por tarefa `caves`: 33 % do kit completo.

## Validação
- Vitest 139/139 (14 novos em `composition15.test.ts`: contrato, determinismo, diagnósticos, incremental, conflito manual, equivalência visual/API/offline, receitas aninhadas e ciclos, Caso C, Caso B com remoção byte a byte, kit).
- Codecs e gerador reais do Minecraft 1.21.1 / NeoForge 21.1.267 (Bridge JUnit): `CompositionNativeTest` (Caso A, 3 receitas e dimensões cobrindo os 56 módulos; ilhas na faixa pedida em chunks reais; estrutura rara com starts válidos) e `InvertedRealmNativeTest.composedModulesOnImportedDimension` (ilhas 1464 → 4991 blocos, cavernas Y8–60, solo acima intacto, checkerboard com 2 biomas).
- Exemplos de aceitação: [examples/composition](examples/composition/README.md) (A, C) e `examples/inverted-realm/compositions/` (B). Limitações: [docs/LIMITATIONS.md](docs/LIMITATIONS.md).
