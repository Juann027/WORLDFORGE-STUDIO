# Roadmap — WorldForge Studio

Estado real do repositório na **1.4.0**. Só aparece como entregue o que existe no código e passou na validação descrita nos changelogs. Auditoria de branches: [docs/CONSOLIDATION-1.4.md](docs/CONSOLIDATION-1.4.md).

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

## Cobertura visual (1.4)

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
| Propostas de IA | Worldgen › Propostas IA | patch colado |

## Pendências reais da 1.4.0

- Primeira execução do instalador em Windows real (gerado por cross-compile GNU neste ambiente; sem Windows/WebView2 aqui). O workflow `desktop.yml` gera a variante MSVC no Actions.
- Código e ZIPs dos marcos desktop 1.3.0/1.3.1 não encontrados (ver auditoria): comparar com a 1.4 se reaparecerem.
- Preview in Minecraft do Inverted Realm com o RespectCraft instalado (validado aqui só nos codecs/gerador reais com IDs do mod substituídos).
- Instalação automática de Java/NeoForge/Minecraft não existe: o desktop usa uma instância NeoForge existente (launcher do usuário).
- Templates/presets como composição de módulos: componentes de terreno, patches e Blueprints são reutilizáveis, mas não há biblioteca de módulos nomeados (salvar/aplicar um conjunto de componentes como template).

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
