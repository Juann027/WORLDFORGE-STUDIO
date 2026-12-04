# Eficiência de contexto (gerado por `scripts/measure-context.ts`)

Caso: Inverted Realm (RespectCraft). Tamanhos em caracteres; tokens ≈ caracteres/4 (estimativa). Respostas = o que o agente recebe pelas ferramentas (MCP/API/CLI idênticos).

| Grupo | Item | Tamanho |
|---|---|---|
| sem WorldForge | datapack completo da dimensão (17 JSON) — mínimo a ler no repositório consumidor | 20.805 (≈5.202 tok) |
| sem WorldForge | projeto WorldForge inteiro (worldforge.project.json) | 60.164 (≈15.041 tok) |
| sem WorldForge | AI Context export completo (1.2: regenerar Blueprint/pacote) | 31.212 (≈7.803 tok) |
| descoberta (1× por sessão) | list_operations | 2.307 (≈577 tok) |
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

## 1.5 — composição modular × baixo nível

Mesmo método (caracteres; tokens ≈ caracteres/4 = **estimativa**, não contagem de tokenizador). "Baixo nível" = o JSON nativo que um agente teria de ler/escrever sem módulos (o que o compilador gera); "modular" = descoberta + documento/patch + resposta pelas ferramentas reais (MCP = /api/ai = `wf op`). Chamadas = ferramentas/arquivos.

| Fluxo | Baixo nível | Arquivos | Modular | Chamadas | Modular / baixo nível |
|---|---|---|---|---|---|
| Caso A — dimensão de fantasia nova | 64.110 (≈16.028 tok) | 37 | 14.436 (≈3.609 tok) | 14 | 22.5% |
| Caso A′ — mesma intenção via receita | 67.523 (≈16.881 tok) | 41 | 3.973 (≈994 tok) | 3 | 5.9% |
| Edição incremental (densidade das ilhas + trepadeiras) | 47.202 (≈11.801 tok) | 4 | 1.971 (≈493 tok) | 3 | 4.2% |
| Caso B — Inverted Realm: ilhas, cavernas, bioma, flora, ruína | 37.888 (≈9.472 tok) | 29 | 10.304 (≈2.576 tok) | 4 | 27.2% |

### Detalhe

| Fluxo | Lado | Item | Tamanho |
|---|---|---|---|
| Caso A — dimensão de fantasia nova | baixo nível | JSON nativo a escrever (37 arquivos: dimension, noise_settings, density functions, biomas, features, estruturas) | 64.110 (≈16.028 tok) |
| Caso A — dimensão de fantasia nova | modular | list_worldgen_modules (índice compacto, 1 página) | 8.224 (≈2.056 tok) |
| Caso A — dimensão de fantasia nova | modular | get_worldgen_module paramsOnly × 11 | 2.930 (≈733 tok) |
| Caso A — dimensão de fantasia nova | modular | documento worldforge-composition enviado | 982 (≈246 tok) |
| Caso A — dimensão de fantasia nova | modular | resposta propose_composition | 2.300 (≈575 tok) |
| Caso A′ — mesma intenção via receita | baixo nível | JSON nativo a escrever (41 arquivos) | 67.523 (≈16.881 tok) |
| Caso A′ — mesma intenção via receita | modular | list_recipes | 1.141 (≈286 tok) |
| Caso A′ — mesma intenção via receita | modular | documento (receita + params/overrides/disable) | 206 (≈52 tok) |
| Caso A′ — mesma intenção via receita | modular | resposta propose_composition | 2.626 (≈657 tok) |
| Edição incremental (densidade das ilhas + trepadeiras) | baixo nível | ler + reescrever os 4 arquivos nativos afetados | 47.202 (≈11.801 tok) |
| Edição incremental (densidade das ilhas + trepadeiras) | modular | get_composition (contexto compacto) | 1.248 (≈312 tok) |
| Edição incremental (densidade das ilhas + trepadeiras) | modular | patch com 2 ops de módulo | 212 (≈53 tok) |
| Edição incremental (densidade das ilhas + trepadeiras) | modular | resposta propose_composition | 511 (≈128 tok) |
| Caso B — Inverted Realm: ilhas, cavernas, bioma, flora, ruína | baixo nível | ler o datapack da dimensão (17 JSON) | 20.805 (≈5.202 tok) |
| Caso B — Inverted Realm: ilhas, cavernas, bioma, flora, ruína | baixo nível | escrever 12 arquivos nativos novos/alterados | 17.083 (≈4.271 tok) |
| Caso B — Inverted Realm: ilhas, cavernas, bioma, flora, ruína | modular | list_worldgen_modules (índice compacto) | 8.224 (≈2.056 tok) |
| Caso B — Inverted Realm: ilhas, cavernas, bioma, flora, ruína | modular | get_terrain_components (faixas nativas, sem JSON) | 562 (≈141 tok) |
| Caso B — Inverted Realm: ilhas, cavernas, bioma, flora, ruína | modular | documento worldforge-composition enviado | 561 (≈141 tok) |
| Caso B — Inverted Realm: ilhas, cavernas, bioma, flora, ruína | modular | resposta propose_composition | 957 (≈240 tok) |

Creation Kit 2.0 (seção composition do kit.json): completo 21.575 (≈5.394 tok); kit por tarefa `caves` 7.193 (≈1.799 tok) (33%).

Observações: a descoberta (`list_worldgen_modules`) é paga 1× por sessão e domina os fluxos pequenos; com a biblioteca já conhecida (kit offline), o custo modular cai para documento + resposta. O baixo nível exclui o raciocínio sobre o noise router e a validação, que o compilador faz deterministicamente.

O datapack é um piso otimista: um agente sem WorldForge também precisaria localizar esses arquivos no repositório do mod, entender o noise router e regenerar/validar o JSON. Com o WorldForge, nada do repositório consumidor é lido nem compilado.
