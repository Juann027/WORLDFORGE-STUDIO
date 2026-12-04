# Validação — WorldForge Studio 1.2.0

Base Git: `3794981dbdc9132d289e2f5f2736953d8153c972`.

| Verificação | Resultado |
|---|---|
| TypeScript e build de produção | `npm run build` concluiu o typecheck e o build Vite. O diálogo portátil é carregado sob demanda. |
| Regressão | `npm test`: 100/100 testes em 19 arquivos. Os 79 casos da base 1.1 passaram. |
| Kit em chat externo | Um Blueprint composto a partir do exemplo no AGENT.md e do target no kit.json exportados pelo editor foi validado e importado pela CLI. Nenhum servidor MCP participou. |
| Editor Chromium | Download do kit, colagem do JSON da dimensão complexa, revisão e confirmação como projeto novo. Edição visual de temperatura para 0,73 no painel Biomes, seguida de autosave. |
| Importação binária | Incorporação de assembly.zip ao projeto pelo editor. Undo voltou de cinco assets a zero e redo restaurou os cinco. O editor reabriu o autosave e exportou o datapack. |
| Integridade de Minecraft Export | 37 arquivos no ZIP, temperatura 0,73 no JSON do bioma e pack_format 48. Todas as entradas do manifesto conferiram por SHA-256. Os cinco NBTs exportados pelo navegador e pela CLI coincidiram byte a byte com os do pacote de origem. |
| CLI | creation-kit, blueprint-validate, blueprint-import com projeto novo e incorporação sobre cópia, seguidos de export --kind minecraft. Sem escrita em mod consumidor. |
| Dados inválidos | Cobertura de versões, chaves repetidas/proibidas, tipos, símbolos ambíguos/incompatíveis, limites de campos, colisões de ID, NBT ausente, tamanho/hash/formato adulterado, entrada não declarada, scripts, NBT com conteúdo executável e traversal. |
| Patch | `git apply --check --index` e aplicação em checkout limpo da base. A árvore indexada resultante é igual à usada para gerar a entrega. |

## Limitações desta execução

- O wrapper do Gradle não conseguiu baixar a distribuição 9.2.1. Os testes Java do Bridge e o Preview dentro de um cliente Minecraft não foram executados. O fluxo verificado chegou ao ZIP de Minecraft Export. O Bridge permanece na versão 1.1.0.
- Os testes do catálogo usaram snapshots de teste. A compatibilidade com os IDs e codecs específicos da instância RespectCraft depende de seu catálogo e de uma execução com seus mods instalados.
- O kit de exemplo traz um recorte vanilla ilustrativo. A exportação pelo editor pode usar o snapshot modded da instância escolhida.
- O histórico guarda o estado do projeto. Bytes de versões anteriores podem permanecer no workspace para recuperar snapshots e Delta. A CLI grava um novo diretório de projeto por importação.

## Consolidação no repositório (release/1.2.0)

- O patch `WORLDFORGE-Calamidade-from-3794981.patch` aplicou sem conflitos sobre `release/1.1.0` (que contém todas as branches anteriores). A árvore resultante coincide com o pacote entregue, exceto `apps/editor/dist/` (build, ignorado pelo Git) e a pasta `entrega/` (patches e binários de distribuição, não versionados).
- `npm ci` e `npm run build` (typecheck + Vite): sucesso. `npm test`: 103/103 testes em 20 arquivos.
- CLI: `creation-kit --modules dimension,calamidade_scene`, `blueprint-validate examples/calamidade/aurora.blueprint.json`, `blueprint-import examples/calamidade/fiordes.zip` e `calamidade-addon` executados. O JAR gerado é idêntico byte a byte ao `Atlas-Fiordes-Calamidade.jar` entregue (15 entradas, dependência `calamidade_awakening [0.17.1]`).
- Bytecode embutido em `runtime.json`: três classes Java 21 (major 65) cujas assinaturas conferem com `WorldForgeScenes.java`.
- Não reexecutado nesta consolidação: testes Gradle do Bridge (sem alterações), servidor NeoForge real e renderização no cliente.
