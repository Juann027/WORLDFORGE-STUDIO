# API de worldgen para IA — MCP, HTTP e CLI (1.4 · composição 1.5)

Uma implementação, três acessos. As ferramentas ficam em `apps/editor/server/mcp.ts` (`createMcp(...).tools`) e são executadas
por `call(nome, args)` — usado pelo MCP (stdio), pela API HTTP local e pela CLI. Validação de argumentos, regras de escrita,
`checkPatch` (mesma validação do projeto) e formato das respostas são idênticos nos três.

| Acesso | Como |
|---|---|
| MCP (stdio) | `npm run wf-mcp` · desktop: `"<instalação>\node\node.exe" "<instalação>\server\wf-mcp.mjs"` |
| HTTP local (127.0.0.1) | `GET /api/ai/tools` · `POST /api/ai/call {"tool":"…","args":{…}}` → `{ok,result}` / `{ok:false,error}` |
| CLI | `npm run wf -- op <ferramenta> '<json>'` (ou `@args.json`) · desktop: `node wf.mjs op …` · `node wf-mcp.mjs call …` |

## Regras de escrita (iguais nos três)
- Leitura: livre dentro do workspace.
- `!` escrita (`patch_project`, `apply_worldgen_patch`, `create_worldgen`, `import_structure`, `apply_delta`, `refresh_catalog`): exige `WF_MCP_WRITE=1` ou `"mcp":{"allowWrite":true}` em `~/.worldforge/config.json`, e `expectedSha256` do projeto.
- `?` decisão do usuário (`review_proposal`) e `~` ação no Minecraft aberto (`request_native_preview`): permitidas para o **editor** (requisição HTTP com `Origin` = o próprio servidor) ou com escrita habilitada. Agentes sem opt-in **propõem**; não aprovam.
- A API HTTP escuta só em 127.0.0.1; `Origin` diferente é recusado. Processos locais são confiáveis por definição (podem editar os arquivos diretamente).

## Composição modular (1.5) — preferida para worldgen novo
1. `list_worldgen_modules` (1 linha por módulo; filtros `category`, `capability`, `q`; paginação) ou `list_recipes`.
2. `get_worldgen_module {id, paramsOnly:true}` só dos módulos escolhidos.
3. `validate_composition` / `propose_composition` com um `worldforge-composition` (só parâmetros ≠ padrão) → revisão em **Propostas IA**; com escrita habilitada, `compose_worldgen!` (`expectedSha256`, `dryRun`).
4. Edições: `get_composition` (contexto compacto) → ops `module.set|add|remove|replace|enable|move` (recompila só a composição; recursos não relacionados ficam byte a byte).
5. `preview_composition` (APROXIMADO), `inspect_composition_output` (recursos gerados, sha), `save_recipe!`, `export_recipe`, `import_library!`, `composition_ops`.
Erros: `caminho: mensagem` (ex.: `modules/islands/density: fora de 0..1`). Guia: [MODULES.md](MODULES.md).

## Fluxo humano–IA recomendado
1. `list_operations` (uma vez; ~400 tokens). `detail=<op>` dá a assinatura de uma operação.
2. `get_project_summary` → `get_worldgen_context` com **só** os alvos (`biome:ns:id#/spawners`, `@placed_feature/ns:id`, `dimension:ns:id`) ou `get_terrain_components` (compacto; `detail=<index>` para parâmetros).
3. `propose_worldgen_patch` com um `worldforge-patch` pequeno → validado na hora (conflito de base/novos erros = recusa), **o projeto não muda**.
4. Usuário: editor › Worldgen › **Propostas IA** → diff → corte APROXIMADO / Preview in Minecraft → **Aprovar** (entra no histórico, Ctrl+Z desfaz, salvamento manual) ou **Rejeitar**.
5. A IA continua do projeto salvo: `get_project_summary` (novo `sha256`/`revision`) + novo contexto compacto.
6. Só o aprovado sai: `export_modified` → `plan_apply` → `apply_delta` (consumidor autorizado, `planSha256` revisado; rollback `wf rollback <consumidor>`).

Offline (sem API): o Creation Kit (`kit.json` traz `patch`) → a IA devolve o `.patch.json` → colar em **Propostas IA** ou `wf patch proj.json p.json --dry-run`.

## Operações do `worldforge-patch` v1
Composição (1.5): `composition.set|remove`, `module.add|set|remove|replace|enable|move`, `library.save`.

Genéricas: `set`, `remove`, `insert`, `scale`, `create`, `delete`, `feature.add|remove|move`, `carver.add|remove|create`, `component.add|remove|set`, `surface.insert|remove|move`, `params`.

Semânticas (1.4 marca com ★; cada uma toca só os campos da intenção):

| Pedido | Operação |
|---|---|
| "Aumentar árvores em 20 %" | `{"op":"frequency","feature":"ns:trees","factor":1.2}` (count / noise_*_count / rarity_filter) |
| ★ "Abaixar a faixa de ilhas 15 blocos" | `{"op":"component.shift","dimension":"ns:dim","dy":-15}` (`index` se houver mais de uma faixa; gerada: `id`) |
| ★ "Reduzir o spawn de X" | `{"op":"spawn.scale","biome":"ns:b","entity":"ns:x","factor":0.5}` · `spawn.set` com `value` |
| ★ "Bioma novo com vegetação Y" | `{"op":"biome.create","id":"ns:novo","from":"ns:modelo","features":{"vegetal_decoration":["ns:y"]}}` + `set` no `biome_source` |
| ★ "Masmorra rara com estrutura existente" | `{"op":"structure.add","id":"ns:d","pool":"minecraft:trail_ruins/tower","biomes":"ns:b","size":7,"spacing":64}` (ou `structure` existente, que mantém os biomas dela) |

`base: {"<recurso>": "<sha256 do contexto>"}` protege contra edição concorrente. Até 512 operações; nada é aplicado se uma falhar.

## Ferramentas (1.4 em negrito)
`list_projects`, `get_project_summary`, `get_module`, `validate_project`, `patch_project!`, `import_structure!`, `list_native_resources`, `get_worldgen_context` (**`#/ponteiro`, `schema`**), `get_terrain_components` (**compacto, `detail`**), `apply_worldgen_patch!`, `export_modified`, `export_delta`, `plan_apply`, `apply_delta!`, `list_catalogs`, `list_mods`, `search_content`, `get_content`, `get_mod_summary`, `catalog_status`, `refresh_catalog!`, `validate_content_refs`, `create_worldgen!`, **`list_operations`**, **`propose_worldgen_patch`**, **`list_proposals`**, **`get_proposal`**, **`review_proposal?`**, **`preview_approximate`** (fração sólida por Y, componentes; APROXIMADO), **`request_native_preview~`** (datapack do projeto salvo → mundo descartável `wf-*` via Bridge), **`native_preview_status`**. 1.5: `list_worldgen_modules`, `get_worldgen_module`, `list_recipes`, `get_recipe`, `get_composition`, `validate_composition`, `preview_composition`, `inspect_composition_output`, `compose_worldgen!`, `propose_composition`, `save_recipe!`, `export_recipe`, `import_library!`, `composition_ops`.

Medidas de contexto: [TOKEN_EFFICIENCY.md](TOKEN_EFFICIENCY.md) (`node --import tsx scripts/measure-context.ts --md docs/TOKEN_EFFICIENCY.md`).
Exemplos: [examples/ai-workflows](../examples/ai-workflows/README.md).
