# Roadmap — WorldForge Studio

Estado real do repositório na **1.5.0**. Só aparece como entregue o que existe no código e passou na validação descrita nos changelogs. Recuperação 1.2.1–1.3.3: [docs/RECOVERY-1.4.1.md](docs/RECOVERY-1.4.1.md). Auditoria 1.4.0: [docs/CONSOLIDATION-1.4.md](docs/CONSOLIDATION-1.4.md).

## Entregue

| Versão | Conteúdo |
|---|---|
| 0.1–0.3 | Fundação do editor, Bridge, amostra nativa progressiva, Preview in Minecraft, conteúdo modded |
| 0.4–0.5 | Terreno, biomas, dimensões importadas, camadas de material, regras procedurais, minérios |
| 0.6–0.7 | Estruturas (NBT, template_pool, jigsaw), autosave estável, vegetação, spawns de mobs |
| 0.8.x | Structure Assembly, Advanced Underground, Advanced Terrain & Biomes (relevo modular), Dimension Properties |
| 0.9.x | Quality of Life (mundos de teste, workspace persistente), AI Integration (Deterministic Apply + MCP) |
| 1.0.0 | Validação final, journal/rollback, limites do Preview |
| 1.1.0 | Mod Content Intelligence: catálogos persistentes, ferramentas MCP/CLI de conteúdo |
| 1.2.0 | Portable AI Exchange (Creation Kit, Blueprint v1, pacotes com NBT) e integração Calamidade Awakening 0.17.1 (aba, `calamidade_scene`, addon JAR) |
| 1.3.0 (branch) | Advanced Worldgen & Lossless Editing — publicado na 1.4.0 |
| 1.4.0 | Consolidação, API unificada MCP/HTTP/CLI, propostas, operações semânticas, contexto compacto medido, desktop Tauri + instalador, validação nativa do Inverted Realm |
| 1.4.1 | Recuperação 1.2.1–1.3.3: Adaptive Native Preview (FAST/BALANCED/FULL, Bridge 1.4.1), Managed Development Preview (`preview-runtime/` com cache `launch.json`) + External Instance inspector, gerenciamento manual de projetos (`storageId` UUID), segurança/ciclo de vida desktop e painel dedicado `IA & API` |
| 1.5.0 | Modular Worldgen Library & Semantic Composition: contrato de módulo, 56 módulos + 3 receitas, compilador determinístico/incremental, receitas portáveis, aba Modules, ferramentas semânticas de IA, Creation Kit 2.0, validação nativa das composições |

## Cobertura visual (1.5.0)

| Área | Visual | Avançado (árvore/JSON) |
|---|---|---|
| Dimensões e dimension_type | Inspector, Dimension Properties | JSON nativo |
| Distribuição de biomas | Biomes (clima, faixas), Viewport Bioma | `biome_source` nativo por JSON/patch |
| Composição de terreno, ilhas, faixas verticais | Worldgen › Composição (componentes, corte vertical APROXIMADO, deslocar faixa) | Density functions (árvore) |
| Superfície e camadas subterrâneas | Camadas (presets), Worldgen › Superfície | surface_rule em árvore |
| Cavernas e carvers | Underground, Worldgen › Carvers | JSON |
| Vegetação e minérios | Vegetation, Ores, features por etapa no bioma | placers/decorators só JSON |
| Estruturas e distribuição | Structures, Assembly, mapa de random_spread | processors/pool_aliases não editáveis |
| Spawns | Mob Spawns (pesos, custos, modifiers) | — |
| Cores, partículas, sons, música | Biomes › geração/efeitos | — |
| Composição modular e receitas | Modules (biblioteca, parâmetros gráficos, preview APROXIMADO, salvar módulo/receita) | documento `worldforge-composition` (JSON especialista) |
| Propostas de IA e conectividade | Worldgen › Propostas IA, botão `IA & API` | patch colado / HTTP `/api/ai` / MCP |

## Pendências reais da 1.5.0

- Execução real do instalador NSIS em Windows com WebView2 (build MSVC automatizado via `.github/workflows/desktop.yml`; validação neste ambiente Linux cobre build/testes Node, TypeScript, Bridge 1.4.1 e servidor standalone).
- Preview gráfico ao vivo do Inverted Realm com o JAR real do RespectCraft carregado no cliente Minecraft (validado nos codecs/gerador reais 1.21.1 via `InvertedRealmNativeTest` e fluxo E2E de propostas/export seletivo; execução com JAR real do RespectCraft depende da instância do usuário).
- Biblioteca: módulos de terreno para dimensões importadas além de componentes de densidade (relevo/cavernas/camadas exigem `worldforge-patch`); preview nativo por módulo isolado; editor visual de emissões (módulos novos do zero = JSON).
- Preview in Minecraft das composições no cliente gráfico (validadas nos codecs/gerador reais via JUnit).

## Pendências herdadas da 1.2.0

- Validação visual da renderização e do desempenho das cenas Calamidade no cliente gráfico (servidor NeoForge real já validado).
- Preview in Minecraft com cliente gráfico real (na 1.4, `gradlew test` neste ambiente: 24 testes, 23 aprovados, 1 benchmark pulado).
- Recompilação reprodutível do runtime `WorldForgeScenes` exige dependências externas (Calamidade 0.17.1, NeoForge 21.1.267); hoje o bytecode é versionado em `packages/calamidade/src/runtime.json`.

## Questões em aberto

- **Terrain Recipes**: citadas como recurso a preservar, mas não existem em nenhuma branch, tag, commit ou no pacote 1.2.0 (busca por "recipe"/"receita" em todo o histórico em 2026-12-04). O terreno atual é coberto pelo editor de terreno (0.4), camadas de material (0.4.1) e relevo modular (0.8.3). Origem e escopo serão investigados separadamente.

## Próximos candidatos (não implementados)

- Calamidade no editor: timeline gráfica multitrilha, câmera cinematográfica, múltiplos estados de céu, corpos celestes orbitais, composição complexa de efeitos, posição/tamanho editáveis de modelos.
- Worldgen: densidade 3D (saliências, arcos), processors e pool_aliases em estruturas, scattered_ore/ore_veins.
- Code-splitting do bundle principal do editor (aviso de chunk > 1,2 MB no build).
- Da 1.3: corte vertical nativo via Bridge `/v1/sample`; Blueprint → worldforge-patch para dimensões importadas; grafo de density functions com nós arrastáveis; editor de tree placers/decorators; diff estrutural preservando formatação no export `mod`.
