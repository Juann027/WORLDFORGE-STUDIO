# Eficiência de contexto (gerado por `scripts/measure-context.ts`)

Caso: Inverted Realm (RespectCraft). Tamanhos em caracteres; tokens ≈ caracteres/4 (estimativa). Respostas = o que o agente recebe pelas ferramentas (MCP/API/CLI idênticos).

| Grupo | Item | Tamanho |
|---|---|---|
| sem WorldForge | datapack completo da dimensão (17 JSON) — mínimo a ler no repositório consumidor | 20.805 (≈5.202 tok) |
| sem WorldForge | projeto WorldForge inteiro (worldforge.project.json) | 60.164 (≈15.041 tok) |
| sem WorldForge | AI Context export completo (1.2: regenerar Blueprint/pacote) | 31.212 (≈7.803 tok) |
| descoberta (1× por sessão) | list_operations | 1.560 (≈390 tok) |
| descoberta (1× por sessão) | list_operations detail=component.shift | 477 (≈120 tok) |
| descoberta (1× por sessão) | get_project_summary | 3.169 (≈793 tok) |
| +20% árvores | get_worldgen_context @placed_feature/respectcraft:twisted_trees depth=0 | 1.308 (≈327 tok) |
| +20% árvores | patch enviado pela IA (02-more-trees.patch.json) | 238 (≈60 tok) |
| +20% árvores | resposta: propose_worldgen_patch | 456 (≈114 tok) |
| ilhas −15 blocos | get_terrain_components (sem JSON do noise_settings) | 562 (≈141 tok) |
| ilhas −15 blocos | patch enviado pela IA (03-lower-islands.patch.json) | 261 (≈66 tok) |
| ilhas −15 blocos | resposta: propose_worldgen_patch | 1.111 (≈278 tok) |
| spawn ½ água-viva | get_worldgen_context biome:respectcraft:twisted_wilds#/spawners depth=0 | 1.168 (≈292 tok) |
| spawn ½ água-viva | patch enviado pela IA (04-fewer-jellyfish.patch.json) | 259 (≈65 tok) |
| spawn ½ água-viva | resposta: propose_worldgen_patch | 292 (≈73 tok) |
| masmorra rara | patch enviado pela IA (06-rare-dungeon.patch.json) | 415 (≈104 tok) |
| masmorra rara | resposta: propose_worldgen_patch | 739 (≈185 tok) |

## Total por operação (contexto + patch + resposta) vs. ler só o datapack da dimensão

| Operação | Total | % do datapack |
|---|---|---|
| +20% árvores | 2.002 (≈501 tok) | 9.6% |
| ilhas −15 blocos | 1.934 (≈484 tok) | 9.3% |
| spawn ½ água-viva | 1.719 (≈430 tok) | 8.3% |
| masmorra rara | 1.154 (≈289 tok) | 5.5% |

O datapack é um piso otimista: um agente sem WorldForge também precisaria localizar esses arquivos no repositório do mod, entender o noise router e regenerar/validar o JSON. Com o WorldForge, nada do repositório consumidor é lido nem compilado.
