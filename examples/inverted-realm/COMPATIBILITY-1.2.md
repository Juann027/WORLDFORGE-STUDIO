# Inverted Realm → WorldForge: compatibility report

Source: RespectCraft 0.5.7, `src/main/resources/data/respectcraft/` (17 files, copied verbatim to
`original/datapack/`, hashes in `original/SHA256SUMS`). Target: WorldForge Portable AI Exchange v1
(Creation Kit `examples/portable/creation-kit/kit.json`, Minecraft 1.21.1 / NeoForge 21.1).

Validation was run with WorldForge's own CLI (`blueprint-validate`, `blueprint-import --catalog respectcraft`,
`export --kind minecraft`): **0 errors**. Warnings: the custom sky `effects` id needs RespectCraft on the client
(expected), and vanilla ids are "unverified" because the catalog only lists RespectCraft content (sync a Bridge
catalog to verify them).

## What is exact

| Source | Blueprint field | Result |
|---|---|---|
| `dimension_type/inverted_realm` (all 18 fields) | `dimension.values.dimensionType` + `minY`/`height` | identical after export |
| `noise_settings`: `sea_level`, `noise.min_y/height/size_*`, `default_block`, `default_fluid`, `aquifers_enabled`, `ore_veins_enabled`, `legacy_random_source`, `disable_mob_generation` | `seaLevel`, `minY`, `height`, `stoneBlock`, `fluidBlock`, `aquifer.enabled` | identical after export |
| biome: temperature, downfall, precipitation, sky/fog/water/water fog/grass/foliage colors, mood sound | `biome.values` | identical |
| biome `features` (11 steps: ores, geode, spring, glow lichen, grass, the 4 `respectcraft:*` placed features) | `biome.values.features` | identical (same ids, steps and order) |
| biome `spawners` (`agua_viva_filhote` 12 ×2–4, `agua_viva` 1 ×1, ambient) | two `spawn` definitions | identical |
| 7 configured + 4 placed features, `twisted_logs` tag | referenced by id (not redefined) | unchanged in the mod |

## What is approximated (editable in WorldForge)

| Original | Blueprint | Difference |
|---|---|---|
| `final_density`: 3D noise (`overworld/base_3d_noise` ×1.6) over a gradient y36→y132, ground y≈60–115 | preset `worldforge:ocean_islands`, heightmap: `islandScale 256`, `islandThreshold -0.35`, `islandHeight 48`, `baseHeight 6` | 2D heightmap: no overhangs/arches; shape of hills differs. WorldForge preview: median y82, p5 56, p95 107, 7.5% water |
| fixed biome source | multi_noise with the same biome on every row | same biome everywhere |
| surface rule: grass on top, `mycelium` where `minecraft:surface` noise ≥ 0.35, `magenta_terracotta` top block under water, `purple_terracotta` below (surface depth) | `surfaceBlock`/`beachBlock` grass, layer `mycelium_patches` (WorldForge noise scale 64 ≥ 0.35, y ≥ 60), `seabedBlock` magenta, `subsurfaceBlock` purple ×4 | mycelium uses WorldForge's own noise (patch layout differs); subsurface depth is fixed 4 instead of the vanilla variable depth; under water the whole subsurface band is magenta (originally only the top block) |
| bedrock floor y0–5, random name `respectcraft:bedrock_floor` | WorldForge's bedrock rule, `minecraft:bedrock_floor` | same band, different dithering |

## Unsupported (lost if the Blueprint export replaced the original)

Preserved verbatim in `original/datapack/`. Nothing below was simplified silently: each one is absent from the
Blueprint because the Creation Kit schema has no field for it.

1. **Floating island band** (`final_density` second branch: `end/base_3d_noise − 0.08` masked y148–236, `max` with
   the ground). A WorldForge dimension is either heightmap **or** floating (`floatingAltitude`/`floatingThickness`
   only in `worldforge:floating_islands`), never both. `InvertedRealm.ISLAND_FLOOR` and the safe-arrival logic
   assume this band exists.
2. **3D density in general** (`squeeze`, `interpolated`, `max`, ×0.64): relief modifiers are 2D height offsets only.
3. **Ceiling surface rule** (`stone_depth` `ceiling` → `purple_terracotta`, the undersides of islands/overhangs).
4. **Biome effects outside the schema**: `particle` (dust_color_transition 0.95,0.4,0.9 → 0.55,0.3,1.0, scale 0.8,
   p=0.004), `ambient_sound` (`minecraft:ambient.warped_forest.loop`), `additions_sound`
   (`…warped_forest.additions`, 0.0111), `music` (`minecraft:music.end`, 6000–24000, replace).
5. **Biome carvers** (`minecraft:cave`, `minecraft:canyon`): WorldForge exports `"carvers": {}`.
6. **Tree shapes** (if converted to vegetation modules): `cherry_trunk_placer`, `bending_trunk_placer`,
   `cherry_foliage_placer`, `random_spread_foliage_placer`, `three_layers_feature_size` are not editable. That is
   why the trees stay referenced by their existing ids instead of being redefined.

Not affected: no structures, template pools, structure sets or NBT exist for the Inverted Realm, so the package
has no binary assets. Sky color/time/fog stay in the dimension type and `client.dimension.InvertedRealmEffects`
(RespectCraft); advanced sky presentation belongs to Calamidade (WorldForge's kit targets Calamidade 0.17.1,
RespectCraft pins 0.14.0, so no `calamidade_scene` is included).

## Consequence for integration

A WorldForge export of this Blueprint **must not overwrite** `noise_settings/inverted_realm.json` or
`biome/twisted_wilds.json` while items 1–5 matter: it would remove the island band, ceilings, particles, sounds,
music and carvers. Approved changes should be merged by hand into the originals (e.g. copy new colors,
features or spawns), or the maintainer accepts those losses explicitly.
