# Bridge — protocolo 1

Mod `worldforge_bridge` (NeoForge 21.1.x, Java 21). HTTP em **127.0.0.1** (porta 47821). Token por sessão em `<jogo>/worldforge-bridge/session.json` (também no log). Configuração opcional `<jogo>/worldforge-bridge/config.properties` ou `-Dworldforge.bridge.<chave>`: `port`, `token` (fixo), `disposablePrefix` (`wf-`), `allowAnyWorld` (`false`).

Bind explícito em `127.0.0.1` (IPv4, não `localhost`/`::1`). Autoteste após iniciar e ao abrir um mundo: `GET /v1/ping` por socket real; resultado no log (`[WorldForge] Autoteste OK/FALHOU …`) e em `session.json` (`selfCheck`, `pid`); em falha recria o servidor uma vez.

Segurança: só loopback; `Host` e `Origin` precisam ser `localhost`/`127.0.0.1` (anti DNS-rebinding, CORS só para essas origens); `Authorization: Bearer <token>` (comparação em tempo constante) em tudo exceto `/v1/ping`; corpo ≤ 16 KiB; rotas fora da lista → 404.

| Operação | Resposta |
|---|---|
| `GET /v1/ping` | `{app, protocol}` (sem token) |
| `GET /v1/hello` | versão MC/NeoForge/Bridge, `mods[]`, `server{running, levelName, disposable, players, dimensions[]}`, `operations`, `limits` |
| `GET /v1/registry/{block\|biome\|dimension\|dimension_type\|noise_settings}` | `{registry, count, ids[]}` (≤ 20000; exceto `block`, exige mundo aberto) |
| `POST /v1/sample {dimension, centerX, centerZ, size, step}` | `TerrainSample` nativo (≤ 128×128 pontos, size ≤ 4096); 429 se outra amostra roda; 504 após 60 s |
| `POST /v1/teleport {dimension, x, z}` | teleporta o 1º jogador; só em mundos `wf-*` (409 caso contrário) |

Threads: amostra roda numa thread própria de baixa prioridade usando só `ChunkGenerator.getBaseColumn` + `BiomeSource.getNoiseBiome` (não gera nem salva chunks). Blocos reais de superfície são lidos apenas de chunks já carregados, na thread do servidor (`server.submit`, timeout 5 s) → `surfaceSource: base|loaded|mixed:N`. Teleporte roda na thread do servidor.

`TerrainSample`: `{source, dimension, originX, originZ, step, width, depth, seaLevel, heights[], water[], biomePalette[], biomes[], surfacePalette[], surface[], surfaceSource?}` (linha-maior z→x; `heights` = Y do sólido mais alto sem fluido).
