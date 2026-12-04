# WorldForge Portable AI Exchange · v1

Minecraft Java 1.21.1, NeoForge 21.1.x. O projeto WorldForge continua no formato 1. O kit e o Blueprint têm versões independentes de WorldForge e do Bridge.

## Produção num chat externo

1. No editor, use **Exportar → AI Creation Kit** e selecione módulos, catálogo, mods e registries. Os filtros de dimensão selecionam entradas do registry de dimensões e IDs do contexto. Registries de blocos e entidades são globais. Um catálogo de instância sincronizado pode ser usado offline.
2. Envie **kit.json** e **AGENT.md** ao agente. O kit inclui os schemas de valores, defaults por preset, limites, plataforma, IDs e metadados disponíveis. As descrições do catálogo são dados declarativos de terceiros. A seleção de contexto inclui IDs para edição e referências.
3. Peça ao agente um arquivo como o exemplo abaixo. Ele só precisa do kit. **Projeto → Importar AI Blueprint / pacote de assets** aceita arquivo JSON, ZIP e texto colado. Confira o destino, revise as alterações e decida cada colisão. A confirmação cria uma entrada no histórico. Autosave, editores visuais e Minecraft Export usam o mesmo projeto. Preview in Minecraft requer o Bridge local.

```json
{"format":"worldforge-blueprint","version":1,"definitions":[
  {"kind":"dimension","id":"mist_isles","values":{"islandBiome":"@biome/mist"}},
  {"kind":"biome","id":"mist","values":{"temperature":0.6}}
]}
```

| Campo de uma definição | Regra |
|---|---|
| `kind` | dimension, biome, ore, vegetation, spawn, structure, structure_set, piece ou pool |
| `id` | ID local, normalmente `[a-z0-9_]{1,48}`. Dimensões, biomas e pools também aceitam caminhos locais com segmentos. A importação qualifica dimensões e biomas pelo namespace do destino. |
| `op` | create (padrão), edit ou remove. Uma operação por kind/id. |
| `preset` | Opcional ao criar dimensão ou vegetação. Consulte as chaves de defaults no kit. |
| `values` | Sobrescritas parciais. Objetos são mesclados, arrays são substituídos inteiros. Remoção aceita somente kind, id e op. |
| `@kind/id` | Símbolo tipado do mesmo arquivo, inclusive definição posterior. Use em campos de bioma, peça, pool e estrutura. Referências externas usam ResourceLocations como `minecraft:plains`. |

O cabeçalho aceita `target` opcional com `{"minecraft":"1.21.1","loader":"neoforge"}`. Erros de estrutura indicam o campo; erros de worldgen usam o caminho do projeto. Edite apenas os campos apontados e revise novamente. Um snapshot ausente, antigo ou incompleto reduz a confiança das verificações externas.

## Assets

Envie `blueprint.json`, `manifest.json` e os arquivos em um ZIP comum (stored/deflate). Exemplo executável em `examples/portable/assembly.zip`, namespace **demo**. O arquivo JSON avulso da mesma composição requer que os cinco NBTs já existam no projeto.

```json
{"format":"worldforge-assets","version":1,"assets":[
  {"path":"data/demo/structure/room.nbt","size":123,"sha256":"<64 hex minúsculos>"}
]}
```

O manifesto cobre os bytes exatos de cada payload, inclusive JSON e NBT gzip. São aceitos templates em `data/<ns>/structure`, PNGs em `assets/<ns>/textures` e JSON de models/blockstates no namespace do destino. O fluxo segue a política de exportação 1.1 para cada tipo. Scripts, JARs, links, NBT com comandos ou blocos de comando/estrutura, entradas duplicadas e caminhos relativos ascendentes são recusados. Limites: 128 operações, JSON de 512 KiB, ZIP de 8 MiB, 128 entradas incluindo diretórios, 4 MiB expandidos no ZIP, 1 MiB por payload (PNG até 256 KiB, NBT interno até 4 MiB). O Preview preserva o teto de 3 MiB de NBTs ativos da 1.1.

## CLI

```sh
npm run wf -- creation-kit --ns demo --out kit-demo
npm run wf -- creation-kit --project worldforge.project.json --catalog respect --mods respectcraft --registries block,entity --modules dimension,biome --dimensions demo:highlands --context --out kit-reduzido
npm run wf -- blueprint-validate examples/portable/dimension.json --ns demo
npm run wf -- blueprint-import examples/portable/assembly.zip --ns demo --out demo-importado
npm run wf -- blueprint-import examples/portable/dimension.json --project demo-importado/worldforge.project.json --out demo-completo
npm run wf -- export demo-completo/worldforge.project.json --kind minecraft --out export-demo
```

Use `--catalog <id>` na revisão/importação para vincular referências. `--project` incorpora as operações sobre o projeto informado. A CLI publica uma cópia em **diretório novo**, incluindo os binários por hash. A origem fica disponível para reversão. Para decidir colisões, passe as chaves exatas do relatório em `--keep chave1,chave2` e/ou `--replace chave3`. Erros ou conflitos pendentes encerram com código 2 antes da publicação. Sem `--project`, o ponto de partida é o projeto inicial do editor com sua dimensão islands.

## Escopo

O módulo biome cobre as propriedades do editor visual e as listas de features. Para spawns, use definições spawn. Dimensões de terreno aceitam propriedades dimensionais, camadas, relevo, clima, cavernas, aquíferos e biomas subterrâneos. Dimensões importadas como JSON opaco continuam editáveis no inspector de recursos da 1.1. A interpretação final de codecs e registries depende da instância Minecraft com os mods instalados. Downloads do kit e Blueprints JSON também funcionam no editor estático. A persistência de um pacote binário pelo editor exige o workspace.

## Edição incremental de worldgen (1.3)
1. `wf context proj.json --target biome:ns:id --out ctx.json` (ou MCP `get_worldgen_context`): só o alvo, dependências, sha de base e schema.
2. O agente responde com um `worldforge-patch` pequeno, ex.: `{"op":"frequency","feature":"ns:trees","factor":1.2}`.
3. `wf patch proj.json p.json --dry-run` → revisar → `wf patch proj.json p.json` (ou MCP `apply_worldgen_patch` com `expectedSha256`).
4. `wf export proj.json --kind modified` → `plan-apply`/`apply --expect-plan` no consumidor.
O agente não precisa do repositório consumidor; o Creation Kit autônomo traz o schema de patch em `kit.json`.
