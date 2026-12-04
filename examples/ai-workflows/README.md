# Fluxos compactos de IA (1.4)

Projeto de exemplo: Inverted Realm importado (`npm run wf -- import-worldgen examples/inverted-realm/original/datapack --ns respectcraft --id ir --name "Inverted Realm" --out <workspace>/projects/ir/worldforge.project.json`).
Tamanhos medidos em [docs/TOKEN_EFFICIENCY.md](../../docs/TOKEN_EFFICIENCY.md).

## 1. "Aumente a densidade das árvores em 20 %"
```
→ get_worldgen_context {"project":"ir","targets":["@placed_feature/respectcraft:twisted_trees"],"depth":0}     (~330 tokens)
← propose_worldgen_patch {"project":"ir","patch":{"format":"worldforge-patch","version":1,
     "ops":[{"op":"frequency","feature":"respectcraft:twisted_trees","factor":1.2}]}}                          (~60 tokens)
   resposta: {proposal, touched:[…/placed_feature/twisted_trees.json], changes:[count 6 → 7]}                (~110 tokens)
```

## 2. "Abaixe a faixa de ilhas flutuantes 15 blocos"
```
→ get_terrain_components {"project":"ir","dimension":"respectcraft:inverted_realm"}                          (~140 tokens)
   [{index:0,"Terreno de base (Y 0–132)"},{index:1,"Faixa flutuante (Y 148–236)"}]
← propose_worldgen_patch … {"op":"component.shift","dimension":"respectcraft:inverted_realm","dy":-15}
```
Validado no gerador nativo 1.21.1 (`InvertedRealmNativeTest`): ilhas Y166–215 → Y148–203, solo idêntico.

## 3. "Reduza à metade o spawn da água-viva filhote"
```
→ get_worldgen_context {"project":"ir","targets":["biome:respectcraft:twisted_wilds#/spawners"],"depth":0}    (~290 tokens)
← {"op":"spawn.scale","biome":"respectcraft:twisted_wilds","entity":"respectcraft:agua_viva_filhote","factor":0.5}
```

## 4. "Adicione um bioma de cristal" e 5. "Uma masmorra rara com estrutura existente"
Ver `examples/inverted-realm/patches/05-crystal-biome.patch.json` e `06-rare-dungeon.patch.json` (nenhum contexto prévio necessário: IDs conhecidos).

## Mesmo fluxo por HTTP ou CLI
```sh
curl -s -X POST http://127.0.0.1:5180/api/ai/call -H 'content-type: application/json' \
  -d '{"tool":"get_terrain_components","args":{"project":"ir","dimension":"respectcraft:inverted_realm"}}'
npm run wf -- op propose_worldgen_patch @args.json
```
A aprovação é do usuário (editor › Worldgen › Propostas IA). Depois: `export_modified` → `plan_apply` → `apply_delta` no consumidor autorizado; `wf rollback <consumidor>` desfaz.
