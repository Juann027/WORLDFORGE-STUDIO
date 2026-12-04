# Inverted Realm — caso de aceitação (1.3 → 1.4)

Dimensão `respectcraft:inverted_realm` (RespectCraft, referência somente leitura) importada **sem perdas**: terreno inferior, faixa de ilhas Y148–236, density functions 3D, materiais de superfície e de face inferior (teto), carvers cave/canyon, vegetação própria, spawns de águas-vivas, partículas/sons/música e IDs.

| Arquivo | Conteúdo |
|---|---|
| `original/` | 17 JSONs copiados verbatim + `SHA256SUMS` |
| `worldforge.project.json` | projeto importado (baseline nativa) |
| `worldforge.modified.project.json` | após os dois patches |
| `patches/01-denser-islands.patch.json` | offset da faixa de ilhas −0.08 → −0.02 (só esse número no `final_density`) |
| `patches/02-more-trees.patch.json` | `twisted_trees` ×1.2 (count 6 → 7) |
| `patches/03-lower-islands.patch.json` | 1.4 `component.shift` dy −15 (faixa Y148–236 → Y133–221) |
| `patches/04-fewer-jellyfish.patch.json` | 1.4 `spawn.scale` água-viva filhote ×0.5 (peso 12 → 6) |
| `patches/05-crystal-biome.patch.json` | 1.4 `biome.create` crystal_wilds + `biome_source` checkerboard |
| `patches/06-rare-dungeon.patch.json` | 1.4 `structure.add` com o template_pool vanilla `trail_ruins/tower`, só em twisted_wilds (spacing 64) |
| `exports/unchanged` · `modified-only` · `patch` · `context-twisted_wilds.json` | saídas de referência |
| `catalog/respectcraft.json`, `COMPATIBILITY-1.2.md` | catálogo e relatório da abordagem 1.2 (aproximada, superada) |

## Demonstração (comandos a partir da raiz do repo)
1. Importar sem perdas (relata `lossless 17/17, byteIdentical 17/17`):
   `npm run wf -- import-worldgen examples/inverted-realm/original/datapack --ns respectcraft --id inverted_realm --name "Inverted Realm" --out wf-tmp/ir.json`
2. Export inalterado (arquivos `data/` idênticos a `original/`; só `pack.mcmeta` é novo):
   `npm run wf -- export wf-tmp/ir.json --kind minecraft --out wf-tmp/unchanged`
3. Modificar um componente (ilhas): `npm run wf -- patch wf-tmp/ir.json examples/inverted-realm/patches/01-denser-islands.patch.json` — ou no editor, Worldgen › Composição › "Faixa flutuante".
4. Frequência da vegetação: `npm run wf -- patch wf-tmp/ir.json examples/inverted-realm/patches/02-more-trees.patch.json`; conferir com `npm run wf -- changes wf-tmp/ir.json`.
5. Preview no Minecraft: no editor, **Preview in Minecraft** (Bridge, mundo descartável `wf-*`), usa os mesmos arquivos exportados; o corte no editor é marcado APROXIMADO.
6. Exportar só o aprovado: `npm run wf -- export wf-tmp/ir.json --kind modified --out wf-tmp/delta`, depois no consumidor `npm run wf -- plan-apply wf-tmp/delta <mod>` → revisar → `npm run wf -- apply wf-tmp/delta <mod> --expect-plan <sha>` (rollback: `wf rollback <mod>`).

Contexto compacto para IA: `npm run wf -- context wf-tmp/ir.json --target biome:respectcraft:twisted_wilds --out ctx.json`.
Testes: `packages/project-core/test/invertedRealm.test.ts` (1.3) e `unified14.test.ts` (operações semânticas, propostas, API unificada).

## Validação nativa (1.4)
`node --import tsx scripts/ir-native-fixture.ts && cd bridge && ./gradlew test --tests '*InvertedRealmNativeTest*'` — codecs e `NoiseBasedChunkGenerator` reais do 1.21.1, original × patch 03: ilhas Y166–215 → Y148–203 (seed 1337, 24×24 colunas), solo idêntico coluna a coluna.
Só na cópia de teste, `respectcraft:twisted_log` vira `minecraft:dark_oak_log` e spawners do mod são removidos (o JAR do RespectCraft não está no classpath; com o datapack verbatim, o carregamento acusa exatamente esses IDs — os mesmos erros antes e depois dos 6 patches, nenhum novo).

## Fluxo humano–IA (1.4)
A IA chama `propose_worldgen_patch` (MCP/HTTP/CLI) ou entrega o `.patch.json`; o usuário revisa em Worldgen › **Propostas IA**, aprova (histórico, desfazível) e salva. Ver [docs/AI_API.md](../../docs/AI_API.md).

## Comparação com a 1.2
A 1.2 convertia para um preset de heightmap 2D (sem ilhas, sem saliências, ruído de mycelium próprio, profundidade fixa). A 1.3 mantém o JSON nativo e edita só o necessário; todos os itens "aproximados" do `COMPATIBILITY-1.2.md` passam a ser preservados exatamente.
