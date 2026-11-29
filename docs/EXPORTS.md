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
