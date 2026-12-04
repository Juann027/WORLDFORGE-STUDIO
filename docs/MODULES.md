# Módulos de worldgen (1.5) — guia curto de desenvolvimento

Um módulo é **JSON declarativo** (sem Java/TS): parâmetros tipados + emissões que o compilador determinístico
(`packages/project-core/src/composition/compiler.ts`) transforma nas mesmas estruturas que o editor já gera
(componentes de densidade, cavernas, camadas, surface rules, biomas, vegetação, minérios, spawns, estruturas, recursos nativos).
O export não depende do WorldForge em runtime.

## Onde ficam

| Origem | Local | Editável |
|---|---|---|
| built-in (56 módulos, 3 receitas) | `packages/project-core/src/composition/library/*.json` | não (protegidos) |
| workspace (todas as sessões) | `<workspace>/modules/*.json`, `<workspace>/recipes/*.json` | sim |
| projeto | `project.modules.composition.library` / `.recipes` (salvo no projeto) | sim |
| importado | `worldforge-library` (pacote) → biblioteca do projeto, namespace remapeado | sim |

## Contrato mínimo

```json
{
  "format": "worldforge-module", "version": 1,
  "id": "meu_ns:ilhas_baixas", "moduleVersion": "1.0.0", "category": "terrain",
  "title": "Ilhas baixas", "description": "…", "ai": "ilhas flutuantes baixas (1 linha p/ IA)",
  "params": {
    "altitude": { "type": "range", "default": [120, 180], "min": -64, "max": 320, "ai": "faixa Y" },
    "density":  { "type": "number", "default": 0.3, "min": 0, "max": 1 }
  },
  "provides": ["terrain.upper"],
  "visual": { "color": "#88ccee" },
  "emit": [
    { "to": "component", "id": "islands", "value": {
      "kind": "floating", "yMin": "$altitude.0", "yMax": "$altitude.1",
      "baseY": { "$expr": "(altitude.0 + altitude.1) / 2" }, "density": { "$expr": "density * 0.6 - 0.3" } } }
  ]
}
```

- **Categorias**: `terrain|underground|environment|surface|vegetation|structures|population`.
- **Tipos de parâmetro**: `number|integer|boolean|string|enum|block|biome|entity|resource|range|pair|list|color` (`ai` = dica curta; `advanced: true` esconde no modo simples).
- **Alvos de emissão**: `component|cave|relief|layer|params|aquifer` (só terreno gerado pelo WorldForge), `surface|biome|vegetation|ore|spawn|structure|structure_set|resource` (também em dimensões importadas).
- **Templates**: `"$p"`, `"$p.0"`, `{"$expr":"a*2+1"}` (avaliador seguro, sem `eval`), `{"$if":"p","then":…,"else":…}`, `"{{id:x}}"` → `<instância>_x`, `"{{rid:x}}"` → `<ns>:<instância>_x`, `{{ns}}`, `{{dim}}`; escopo inclui `targetBiomes`, `dimMinY`, `dimMaxY`, `seaLevel`. `id` local vira `<instância>_<id>`; `when`/`if` condicionam emissões.
- **Capacidades**: `provides`/`requires`/`recommends`/`conflicts` e `exclusive` (slot único por composição, ex.: `underground.aquifer`). Erros e avisos saem como `caminho: mensagem`.
- **Módulo configurado** (sem código): `{"…","extends":"worldforge:floating_islands","params":{"density":{"default":0.5}}}` — editor *Salvar como módulo*, CLI `wf module-save`, IA `compose_worldgen` com `library.save`.

## Receitas
`{"format":"worldforge-recipe","version":1,"id":"ns:id","title","params":{…},"modules":[{"id","module"|"recipe",…"$param"}]}`.
Aninhadas até 4 níveis, ciclos recusados; na composição: `recipe`, `params`, `overrides{inst:{…}}`, `replace{inst:"ns:mod"}`, `disable[inst]`.
Exportar/importar: `wf recipe-export` / `wf recipe-import` (ou editor, ou `export_recipe` / `import_library`).

## Regras
- IDs estáveis: instâncias `a-z0-9_` (≤ 32); os IDs gerados derivam delas — renomear muda ResourceLocations.
- IDs de instância são globais no projeto: duas composições não podem gerar o mesmo recurso (use `{id, recipe}` como prefixo).
- Recursos editados à mão depois de compilados são detectados (sha) e não são sobrescritos sem `force`.
- Nada de assets vanilla/terceiros: módulos só **referenciam** IDs (ex.: pools `minecraft:trail_ruins/tower`).
- Teste: `npx vitest run packages/project-core/test/composition15.test.ts`; codecs reais: `npx tsx scripts/composition-pack.ts && cd bridge && ./gradlew test --tests '*CompositionNativeTest*'`.
