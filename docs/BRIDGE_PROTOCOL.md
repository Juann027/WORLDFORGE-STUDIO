# Bridge — protocolo 1

Mod `worldforge_bridge` (NeoForge 21.1.x, Java 21). HTTP em **127.0.0.1** (porta 47821). Token por sessão em `<jogo>/worldforge-bridge/session.json` (também no log). Configuração opcional `<jogo>/worldforge-bridge/config.properties` ou `-Dworldforge.bridge.<chave>`: `port`, `token` (fixo), `disposablePrefix` (`wf-`), `allowAnyWorld` (`false`).

Bind explícito em `127.0.0.1` (IPv4, não `localhost`/`::1`). Autoteste após iniciar e ao abrir um mundo: `GET /v1/ping` por socket real; resultado no log (`[WorldForge] Autoteste OK/FALHOU …`) e em `session.json` (`selfCheck`, `pid`); em falha recria o servidor uma vez.

Segurança: só loopback; `Host` e `Origin` precisam ser `localhost`/`127.0.0.1` (anti DNS-rebinding, CORS só para essas origens); `Authorization: Bearer <token>` (comparação em tempo constante) em tudo exceto `/v1/ping`; corpo ≤ 16 KiB; rotas fora da lista → 404.

| Operação | Resposta |
|---|---|
| `GET /v1/ping` | `{app, protocol}` (sem token) |
| `GET /v1/hello` | versão MC/NeoForge/Bridge, `mods[]`, `server{running, levelName, disposable, players, dimensions[]}`, `operations`, `limits` |
| `GET /v1/registry/{block\|biome\|dimension\|dimension_type\|noise_settings}` | `{registry, count, ids[]}` (≤ 20000; exceto `block`, exige mundo aberto) |
| `GET /v1/content/{block\|fluid\|entity\|biome\|tag\|structure\|structure_set\|configured_feature\|placed_feature\|density_function}?q=&ns=&mod=&offset=&limit=(≤500)&registry=` | `{kind, total, offset, limit, namespaces{ns:{count,mod}}, items[{id, ns, mod, …detalhes}]}`; bloco: `properties`, `defaults`, `color` (map color), `render` cube/complex; entidade: `category`, `width`, `height`; tag: `registry`, `size`, `values`. Só dados, nunca assets. Registries de datapack: 409 sem mundo |
| `POST /v1/sample/start {dimension, centerX, centerZ, size, step, mode: fast\|balanced\|detailed}` | status do job (`id`). Um job por vez: o anterior é cancelado |
| `GET /v1/sample/status?id=&have=<passada>` | `{state: running\|done\|cancelled\|timeout\|failed, progress, pass, passes, elapsedMs, threads, metrics[], sample?}` — `sample` só se houver passada nova (`partial` até a última) |
| `POST /v1/sample/cancel {id}` | cancelamento cooperativo (para em ms; tarefas na fila saem sem trabalhar) |
| `POST /v1/sample {…}` | compatibilidade: modo fast, até 20 s |
| `POST /v1/apply {namespace, dimension, seed, files, binaries?}` (texto ≤ 512 KiB; `binaries` = Structure NBT base64 em `data/<ns>/structure/*.nbt`, ≤ 1 MiB cada/3 MiB total; só cliente) | grava o datapack num mundo NOVO `wf-<ns>-<hash8>` e o cria/abre; mesmo datapack+seed reabre o mesmo mundo |
| `GET /v1/apply/status` | `{state: idle\|leaving\|creating\|opening\|loading\|ready\|failed, world, action, error}` |
| `GET /v1/worlds` (0.9.1, só cliente) | `{worlds: [{name, state: disposable\|protected\|open\|unmarked, deletable, sizeBytes, modified, namespace, dimension, seed}], realSaves, retentionDays, saves}` — saves reais só contados |
| `POST /v1/worlds/protect {name, protected}` | grava `protected` no marcador (só mundos com marcador válido) |
| `POST /v1/worlds/delete {names[1..64], confirm: true}` | `{deleted, refused: [{name, reason}], list}`; exige marcador válido (arquivo regular, `createdBy: worldforge_bridge`), pasta real (sem link/junction), nome simples em `saves/`, não protegido, não aberto/alvo de Preview, `session.lock` livre; renomeia para `.wf-trash-*` e apaga sem seguir links |
| `POST /v1/worlds/retention {days}` | 0 = desligada (padrão); grava `worldforge-bridge/worlds.properties`; roda no thread de disco após cada `/v1/apply` |
| `POST /v1/teleport {dimension, x, z}` | teleporta o 1º jogador; só em mundos `wf-*` (409 caso contrário) |

Amostragem (`Sampler.java`): passadas aninhadas 32² → 64² → 128² (fast/balanced/detailed; limites 30/90/240 s mantêm a última passada completa). Por ponto: (1) chunk já carregado → heightmap e blocos reais, lidos na thread do servidor em fatias ≤ 2 ms (desiste após 500 ms sem resposta); (2) cache LRU (200k colunas, chave = instância do gerador + seed + dimensão + x,z); (3) gerador `getBaseHeight(OCEAN_FLOOR_WG)` + bioma do ruído em `samplerThreads` threads de baixa prioridade (padrão min(4, núcleos−2); `-Dworldforge.bridge.samplerThreads=1` desliga). Nunca gera/salva chunks. Job sem consulta por 15 s se cancela. Métricas por passada: `loadedMs, generatorMs, msPerGeneratedColumn, cacheHits, loaded, generated`. Água no gerador = terreno abaixo do nível do mar (98,8% igual ao 0.1 no overworld; 100% nas ilhas).

`/v1/apply` nunca escreve em mundo que não tenha o marcador `worldforge-disposable.json` e nunca sai de mundo não descartável (409). Worldgen alterado ⇒ hash novo ⇒ mundo novo (1.21.1 não recarrega worldgen). Teleporte roda na thread do servidor.

`TerrainSample`: `{source, dimension, originX, originZ, step, width, depth, seaLevel, heights[], water[], biomePalette[], biomes[], surfacePalette[], surface[], surfaceSource?}` (linha-maior z→x; `heights` = Y do sólido mais alto sem fluido).

## Extensão 1.1.0 (protocolo 1)
- `/v1/hello.server.packs`: IDs dos packs selecionados com mundo aberto.
- `/v1/content` acrescenta item, dimension, dimension_type, template_pool, processor_list, noise_settings, noise, configured_carver e damage_type. Block/item/entity podem incluir nameKey para traduções. Tags aceitam valuesLimit (1..4096, padrão 64).
- Registries de datapack e dimensões continuam dependentes de mundo aberto (409). Blocos, itens, fluidos e entidades vêm dos registries estáticos.
- O catálogo usa chamadas paginadas e Bearer local já existentes. Nenhum token é salvo no snapshot.
