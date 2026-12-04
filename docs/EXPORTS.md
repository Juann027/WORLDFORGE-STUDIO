# Exports

| Tipo | Conteúdo | Destino |
|---|---|---|
| Minecraft Export | `datapack/pack.mcmeta` (pack_format 48) + `datapack/data/**`; `resourcepack/**` se houver JSON de assets; `manifest.json` (sha256 por arquivo) | `workspace/exports/<id>/minecraft/` ou ZIP |
| Full Project | `worldforge.project.json` + `assets/**` só de origem `user`/`resource-pack`/`datapack` | `…/full/` |
| AI Context | `AI_APPLY.md`, `manifest.json`, `files/<data/…>` — sem binários | `…/ai/` |
| Delta | idem, só arquivos `add`/`modify`; `remove` explícito no manifesto; `changes` (antes/depois); `baseSha256` | `…/delta/` |

`manifest.json` (AI Context): `target`, `project` (+sha256 do projeto), `ids` (dimensões, noises, blocos/biomas usados), `dependencies`, `destinations` (`src/main/resources/`, `<mundo>/datapacks/<ns>/`), `parameters`, `operations[{op:write,path,sha256,bytes}]`, `filesToChange`, `constraints`, `validation`, `unsupported`.

`manifest.json` (Delta): `base`/`current` (revisão + sha256), `changes[{op,path,before,after}]` (listas casadas por `id`/`path`), `operations[{op:add|modify|remove,path,baseSha256?,sha256?}]`, `unchangedFiles` (contagem), mais `constraints`/`validation`/`unsupported`.

Base do Delta: estado ao abrir o projeto, ou "Exportar › Marcar estado atual como base" (persistido em `delta-base.json`). CLI: `npm run wf -- delta base.json atual.json --out dir`.

## Deterministic Apply (0.9.2)
Aplica uma pasta de AI Context ou Delta a um **consumidor** (mod: `src/main/resources/`; datapack: pasta com `pack.mcmeta`; `--layout` força).
```
npm run wf -- plan-apply <pacote> <consumidor> [--layout mod|datapack] [--allow-remove] [--allow-missing-deps] [--json]
npm run wf -- apply <pacote> <consumidor> --expect-plan <planSha256>
npm run wf -- rollback <consumidor> [--id <applyId>]
```
- Origem: `files/<caminho>` confere com o sha256 do manifesto; só `data/**.json|mcmeta`, `assets/**` e `data/<ns>/structure/**.nbt` (nunca Java, sem `..`, sem links no destino).
- Destino: cria o ausente; atualiza só se o sha256 atual = `baseSha256` (Delta) ou o que o WorldForge gravou (`.worldforge/ledger.json`); arquivo desconhecido ou editado = conflito; REMOVE exige `--allow-remove`; dependências de mod devem estar no `neoforge.mods.toml` do consumidor; Delta de outra base = conflito.
- Qualquer conflito interrompe antes da primeira escrita (exit 2; 3 = remoção a autorizar). `--expect-plan` recusa se o plano mudou desde a revisão. Lock `.worldforge/apply.lock`.
- Aplicação: backup (`.worldforge/backups/<id>/`), escrita atômica, relatório (`.worldforge/reports/<id>.json`). Rollback só da última aplicação e só se os arquivos ainda forem os gravados. Nunca faz commit/push.
- Editor: Exportar › Aplicar em projeto consumidor… (consumidor autorizado explicitamente, plano revisado, Desfazer). Usa o projeto SALVO.

## MCP (0.9.2)
Servidor local via stdio: `npm run -s wf-mcp` (sem rede; workspace = `WF_WORKSPACE` › `~/.worldforge/config.json` › `<repo>/workspace`).
- Claude Code: `claude mcp add worldforge -- npm --prefix <repo> run -s wf-mcp` (ou `.mcp.json`: `{"mcpServers":{"worldforge":{"command":"npm","args":["--prefix","<repo>","run","-s","wf-mcp"]}}}`). Outros clientes MCP: mesmo comando stdio.
- Ferramentas: `list_projects`, `get_project_summary`, `get_module` (por módulo e `path`; >16 KiB vira índice), `validate_project`, `patch_project` (JSON Pointer + `expectedSha256`; recusa novos erros), `import_structure` (só `<workspace>/imports/*.nbt`), `export_delta`, `plan_apply`, `apply_delta` (`planSha256`).
- Escrita só com opt-in: `WF_MCP_WRITE=1` ou `"mcp": {"allowWrite": true}`. Destinos: só `consumers` de `~/.worldforge/config.json` (autorizados pelo usuário na interface ou editando o arquivo). Respostas trazem hashes/caminhos, nunca bytes de NBT/texturas.
- Agentes sem MCP: `wf validate` → `wf export --kind ai|delta` → `wf plan-apply` → revisar → `wf apply --expect-plan` (→ `wf rollback`).

## Recovery e adoção (1.0)

```powershell
npm run wf -- plan-apply <pacote> <consumidor> --json
npm run wf -- plan-apply <pacote> <consumidor> --adopt adocao.json --json
npm run wf -- apply <pacote> <consumidor> --adopt adocao.json --expect-plan <sha256>
npm run wf -- recover <consumidor>
npm run wf -- rollback <consumidor>
```

O arquivo de adoção é um objeto JSON que mapeia cada caminho relativo do pacote para o SHA-256 **completo** do recurso atual no consumidor, informado em `conflicts[].adoptSha256`. Confirme somente recursos que deseja vincular ao ledger. A adoção nunca dispensa verificação dos hashes nem autorização de remoções. No MCP, passe o mesmo objeto no argumento `adopt` de `plan_apply` e `apply_delta`. O MCP mantém a escrita opt-in.

Se houver interrupção, execute `recover` (ou Recuperar no editor). O journal determina a restauração do estado anterior. O lock de processo só é retomado automaticamente quando o PID não existe. Se arquivo/backup ou ledger divergir, conserve o journal e o backup; restaure os bytes esperados a partir de sua cópia antes de tentar de novo. Relatórios de recuperação têm sufixo `.recovery.json`. Rollback e recover não excluem backups.

`expectedSha256` do MCP e do editor refere-se ao JSON exato no disco. Um projeto novo exige que o destino ainda não exista. AI/Delta não serão produzidos se um NBT necessário não estiver disponível ou não conferir. Para variantes Jigsaw de uma base Delta, preserve o NBT original de ambos os estados (o workspace mantém histórico por hash para substituições feitas pelo editor).

## Mod Content Intelligence (1.1)
O manifesto usa contentRefs vinculadas ao catálogo para inferir os mods e versões das referências efetivas. Campos de propriedade, categoria e semântica não alteram o recurso Minecraft. Namespaces sem dono conhecido recebem aviso de dependência a conferir. Apply/Delta e o journal permanecem os da 1.0. Guia MCP: [MCP_CONTENT_INTELLIGENCE.md](MCP_CONTENT_INTELLIGENCE.md).

## Portable AI Exchange (1.2)
Em **Exportar → AI Creation Kit**, escolha os módulos e o recorte do catálogo. Entregue o ZIP a um agente externo. Abra **Projeto → Importar AI Blueprint / pacote de assets** para revisar o retorno. Detalhes e comandos em [PORTABLE_AI_EXCHANGE.md](PORTABLE_AI_EXCHANGE.md).

## Addon Calamidade

A aba Calamidade exporta um JAR NeoForge próprio com as cenas e os recursos worldgen. Consulte [CALAMIDADE_INTEGRATION.md](CALAMIDADE_INTEGRATION.md).

## Exportação seletiva (1.3)
| `--kind` | Conteúdo |
|---|---|
| `datapack` / `minecraft` | datapack completo; recursos nativos inalterados saem com os bytes originais |
| `modified` | só recursos `modified`/`added` (e remoções), como pacote delta `base.source: native-baseline` → `plan-apply`/`apply --expect-plan`/`rollback` no mod consumidor |
| `mod` | os mesmos arquivos em layout `src/main/resources/data/…` para revisão manual |
| `patch` | `worldforge-patch` v1 equivalente às mudanças (reaplicável sobre o original) |
A lista de mudanças aparece no diálogo de export (e em `wf changes`) antes de gravar.
