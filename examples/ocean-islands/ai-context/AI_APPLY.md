# AI_APPLY — Ilhas Oceânicas (contexto completo)

Alvo: Minecraft 1.21.1 · NeoForge [21.1,21.2) · Java 21. Detalhes em manifest.json.

## Aplicar
- Mod: copiar files/<caminho> para src/main/resources/<caminho>. Datapack: para <mundo>/datapacks/wf_islands/<caminho>.
- WRITE `data/wf_islands/dimension/islands.json`
- WRITE `data/wf_islands/dimension_type/islands.json`
- WRITE `data/wf_islands/worldgen/noise/islands_islands.json`
- WRITE `data/wf_islands/worldgen/noise_settings/islands.json`

Objetivo: Dimensão oceânica com arquipélagos para testes de worldgen.

## Restrições
- Aplicar os arquivos de files/ exatamente como estão; não reconstruir o worldgen a partir de descrições.
- Não alterar ResourceLocations existentes sem atualizar todas as referências.
- Minecraft 1.21.1 não recarrega registries de worldgen em tempo real: reiniciar o mundo/servidor após aplicar.
- Não regenerar chunks existentes nem alterar saves reais; testar num mundo novo com prefixo "wf-".
- A seed de 1.21.1 é a do mundo; a seed do projeto é a seed recomendada para o mundo de teste.
- Não gerar Java para itens de "unsupported" sem pedido explícito.

## Validar
- Copiar datapack para saves/wf-wf_islands/datapacks/wf_islands/ (ou src/main/resources/ do mod) e criar mundo NOVO "wf-wf_islands" com seed 1337.
- Conferir o log: nenhuma linha "Failed to parse" / "Errors in registry" para os arquivos aplicados.
- No jogo: /execute in wf_islands:islands run tp @s 0 103 0
- Com o WorldForge Bridge: Comparar amostra nativa × preview aproximado no editor.

## Não suportado / exige Java
- Seed própria por dimensão (1.21.1 usa a seed do mundo).
- Hot reload de registries e regeneração segura de chunks existentes.
- Density functions ou chunk generators customizados em Java.
- Editores Ores, Structures, Vegetation, Mob Spawns, Atmosphere e Events ainda não disponíveis (biomas vanilla mantêm suas features).
