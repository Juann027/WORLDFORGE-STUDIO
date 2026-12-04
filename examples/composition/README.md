# Exemplos de composição modular (1.5)

Todos passam pelo **mesmo compilador** (`packages/project-core/src/composition`): editor (painel **Modules**), IA (MCP = `/api/ai` = `wf op`) e CLI offline. A equivalência é verificada em `packages/project-core/test/composition15.test.ts` e nos codecs reais do 1.21.1 em `bridge/…/CompositionNativeTest.java` / `InvertedRealmNativeTest.java`.

## Caso A — nova dimensão de fantasia

| Arquivo | O quê |
|---|---|
| `case-a-fantasy.composition.json` | 11 módulos: relevo fraturado, ilhas Y170–280, megacavernas, cavernas de cristal, floresta alienígena (principal), deserto, ecossistema das ilhas, geologia em camadas, formações de cristal, ruínas raras, fauna |
| `case-a-recipe.composition.json` | a mesma intenção em 1 linha com a receita `worldforge:fantasy_realm` (+ params/overrides/disable) |
| `case-a-edit.patch.json` | edição incremental: densidade das ilhas + trepadeiras nas ilhas (só a composição é recompilada) |

```bash
npm run wf -- new wf-fantasy.json --ns wf_fa
```

```bash
npm run wf -- patch wf-fantasy.json examples/composition/case-a-fantasy.composition.json
```

```bash
npm run wf -- patch wf-fantasy.json examples/composition/case-a-edit.patch.json
```

```bash
npm run wf -- export wf-fantasy.json --kind minecraft --out out/wf-fantasy
```

Editor: **Modules › ＋ Composição** (ou **Importar…** este arquivo) produz o mesmo projeto. IA: `propose_composition {project, composition}` e depois revisão em **Propostas IA**.

## Caso B — Inverted Realm (dimensão importada, somente leitura)

`../inverted-realm/compositions/ir-modules.composition.json`: ilhas extras Y200–240, cavernas Y8–60, bioma de cristal (checkerboard), flora e ruína rara no `respectcraft:twisted_wilds`. Muda só `dimension/inverted_realm.json`, `biome/twisted_wilds.json` e `noise_settings/inverted_realm.json` (+ recursos novos); `composition.remove` devolve os 17 arquivos originais byte a byte. Referências do RespectCraft são preservadas; o repositório do RespectCraft não é tocado.

## Caso C — receita portátil entre namespaces

```bash
npm run wf -- new wf-alpha.json --ns alpha
```

```bash
npm run wf -- module-save wf-alpha.json worldforge:floating_islands alpha:high_isles '{"altitude":[200,300],"density":0.5}'
```

```bash
npm run wf -- patch wf-alpha.json examples/composition/case-c/sky.composition.json
```

```bash
npm run wf -- recipe-save wf-alpha.json sky alpha:sky_pack --title "Sky pack"
```

```bash
npm run wf -- recipe-export wf-alpha.json alpha:sky_pack --out sky_pack.library.json
```

```bash
npm run wf -- new wf-beta.json --ns beta
```

```bash
npm run wf -- recipe-import wf-beta.json examples/composition/case-c/sky_pack.library.json
```

```bash
npm run wf -- patch wf-beta.json examples/composition/case-c/use-in-beta.composition.json
```

`sky_pack.library.json` leva a receita e o módulo personalizado de que ela depende; ao importar, `alpha:` vira `beta:` (receita, módulo e referências internas). Editar a cópia importada não afeta a origem.
