# Formato de projeto — `worldforge.project.json` (formatVersion 1)

JSON legível, serializado de forma determinística (chaves ordenadas, 2 espaços, LF), exceto `resources` (ordem original do JSON importado). Campos desconhecidos em qualquer nível são preservados ao abrir/salvar.

```jsonc
{
  "format": "worldforge-project", "formatVersion": 1,
  "meta": { "id": "ilhas", "name": "…", "namespace": "wf_islands", "goal": "…", "minecraft": "1.21.1",
            "loader": { "name": "neoforge", "version": "[21.1,21.2)" }, "revision": 3 },
  "dependencies": [ { "id": "minecraft", "kind": "minecraft|loader|mod|datapack", "versionRange": "[1.21.1]", "required": true, "reason": "…" } ],
  "dimensions": [ { "id": "wf_islands:islands",
                    "preset": { "type": "worldforge:ocean_islands", "version": 1, "params": { /* OceanIslandsParams */ } } } ],
  "resources": { "data/<ns>/worldgen/…json": { /* JSON Minecraft importado, verbatim */ } },
  "assets": [ { "path": "assets/<ns>/textures/block/x.png", "kind": "texture|model|blockstate|json|data|nbt|schem|bbmodel",
                "origin": "user|resource-pack|datapack|mod-jar|vanilla-installation", "source": "arquivo.jar",
                "modId": "…", "sha256": "…", "size": 123, "blockId": "ns:x", "color": "#rrggbb", "stored": true } ],
  "modules": { "calamidade": { "enabled": false, "adapters": [] } /* terrain, biomes, ores, … reservados */ }
}
```

- Pasta do projeto: `workspace/projects/<id>/` → `worldforge.project.json`, `autosave.json`, `delta-base.json`, `assets/<path>` (binários).
- `revision` incrementa a cada "Salvar". IDs de dimensão são ResourceLocations estáveis e dão nome a `dimension`, `dimension_type`, `noise_settings` e `noise/<path>_islands`.
- `blockId` em asset = associação visual. "Registrado" só quando o Bridge confirma o ID no registry real.
- Migração: `parseProject` aceita versões ≤ atual e completa padrões; versão maior é recusada.

## `OceanIslandsParams`
`seed` (string long), `seaLevel`, `minY`/`height` (múltiplos de 16), `islandScale` (blocos), `islandThreshold` (−1..1, maior = menos ilhas), `islandHeight` (amplitude), `oceanDepth` (piso = mar − profundidade), `beachHeight`, `subsurfaceDepth`, blocos `surfaceBlock`/`subsurfaceBlock`/`stoneBlock`/`beachBlock`/`seabedBlock`/`fluidBlock`, biomas `oceanBiome`/`islandBiome`.

Densidade exportada: `max((H0 − y) + A·n(x,z), (piso − y))`, `H0 = mar − A·limiar`; `n` = `cache_2d(noise)` com `xz_scale = 64/islandScale`, também usado como `continents` para o `multi_noise` escolher ilha/oceano.

## Cenas Calamidade

O bloco opcional `modules.calamidade.scenes` contém definições compactas editáveis do tipo `calamidade_scene`, incluindo dimensão, opções de céu e efeitos e IDs de assets. Consulte [CALAMIDADE_INTEGRATION.md](CALAMIDADE_INTEGRATION.md).

## 1.3 (campos opcionais)
- `nativeBaseline: { [path]: { text, sha256, bytesSha256, source } }` — original importado; define status native/modified/added/removed e o export byte a byte.
- `preset.params.components: TerrainComponent[]` (`{id, kind, enabled, combine, yMin, yMax, fade, scale, amplitude, offset, …}`) e `preset.params.surfaceRules: SurfaceRule[]` (JSON vanilla, inserido após bedrock).
- `worldforge-patch` v1: `{format:'worldforge-patch', version:1, base?:{path:sha256}, ops:[{op, resource, path?, value?, …}]}` — ver `PATCH_SCHEMA`.
