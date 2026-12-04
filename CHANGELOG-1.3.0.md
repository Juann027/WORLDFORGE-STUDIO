# WorldForge Studio 1.3.0 — Advanced Worldgen & Lossless Editing

Base: `5857cf23a706c371ad1267e291dc9d4f0f5b38fa`. Formato de projeto 1 (campos novos opcionais), Bridge 1.1.0 e protocolo 1 inalterados.

- **Importação sem perdas**: `wf import-worldgen <pasta|zip|jar|json…>` e importação do editor gravam `project.nativeBaseline` (texto original + sha semântico + sha de bytes). Recurso não editado volta byte a byte no export; campos/tipos desconhecidos ficam intactos. Status por recurso: native / modified / added / generated / removed.
- **Composição modular de terreno** (`worldgen/density.ts`): componentes ground, floating, band, caverns, overhang, valleys… combinados por union/intersection/subtract/blend com máscara vertical; funcionam em presets gerados (`params.components`) e em dimensões importadas (editam o `final_density` nativo). Análise de componentes de um `final_density` existente (faixas Y, ruídos, parâmetros numéricos com caminho).
- **Density functions**: catálogo de nós vanilla, editor em árvore (envolver/substituir/parâmetros/JSON bruto), nós desconhecidos preservados. Avaliador aproximado só para preview.
- **Surface rules** (`worldgen/surfaceRules.ts`): inspeção, modelos (piso, subsuperfície, teto/face inferior, fundo submerso, faixa de altura, bioma, ruído, encosta, gradiente), inserir/mover/remover/trocar bloco; `params.surfaceRules` nos presets.
- **Carvers** (`worldgen/carvers.ts`): cave/nether_cave/canyon com probabilidade, Y, yScale, raios/espessura, substituíveis, associação a biomas; configs desconhecidas preservadas.
- **Biomas**: som ambiente, mood, additions, música, partícula, features por etapa com ordem, carvers, spawners e spawn_costs (UI, Blueprint, validação).
- **Editor**: módulo Worldgen (Composição com corte vertical + histograma de altitude, Density functions, Superfície, Carvers, Recursos nativos com diff original × atual, reverter e editor JSON) e editor de geração em Biomes.
- **IA incremental**: `worldforge-patch` v1 (set/remove/insert/scale/frequency/feature.*/carver.*/component.*/surface.*/params, conflito por sha de base), contexto compacto `worldgen-context` (alvo + fechamento de dependências + schema). CLI `patch`, `context`, `changes`; MCP `list_native_resources`, `get_worldgen_context`, `get_terrain_components`, `apply_worldgen_patch`, `export_modified`; Creation Kit inclui o schema de patch.
- **Export seletivo**: `--kind datapack|modified|mod|patch`. `modified` = pacote delta com base `native-baseline`, aplicável ao mod consumidor com plan-apply/apply/rollback existentes (aprovação explícita por `--expect-plan`).
- **Exemplo de aceitação**: `examples/inverted-realm` (17 arquivos, ida e volta byte-idêntica, dois patches, exports).
