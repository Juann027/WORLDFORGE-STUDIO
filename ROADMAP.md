# Roadmap — WorldForge Studio

Estado real do repositório na **1.2.0**. Só aparece como entregue o que existe no código e passou na validação descrita em [docs/VALIDATION-1.2.0.md](docs/VALIDATION-1.2.0.md).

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

## Pendências reais da 1.2.0

- Validação visual da renderização e do desempenho das cenas Calamidade no cliente gráfico (servidor NeoForge real já validado).
- Execução dos testes Java do Bridge (`gradlew test`) e do Preview in Minecraft com cliente real; o Bridge não mudou desde a 1.1.0.
- Recompilação reprodutível do runtime `WorldForgeScenes` exige dependências externas (Calamidade 0.17.1, NeoForge 21.1.267); hoje o bytecode é versionado em `packages/calamidade/src/runtime.json`.

## Questões em aberto

- **Terrain Recipes**: citadas como recurso a preservar, mas não existem em nenhuma branch, tag, commit ou no pacote 1.2.0 (busca por "recipe"/"receita" em todo o histórico em 2026-12-04). O terreno atual é coberto pelo editor de terreno (0.4), camadas de material (0.4.1) e relevo modular (0.8.3). Origem e escopo serão investigados separadamente.

## Próximos candidatos (não implementados)

- Calamidade no editor: timeline gráfica multitrilha, câmera cinematográfica, múltiplos estados de céu, corpos celestes orbitais, composição complexa de efeitos, posição/tamanho editáveis de modelos.
- Worldgen: densidade 3D (saliências, arcos), processors e pool_aliases em estruturas, scattered_ore/ore_veins.
- Code-splitting do bundle principal do editor (aviso de chunk > 1,2 MB no build).
