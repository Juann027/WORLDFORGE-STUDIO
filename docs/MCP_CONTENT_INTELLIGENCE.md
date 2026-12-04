# WorldForge 1.1 — MCP Content Intelligence

Target: Minecraft Java 1.21.1 · NeoForge 21.1 · protocol Bridge 1.

## Quick start

```sh
npm run -s wf-mcp
```

Use stdio with the repository as the working directory. The existing workspace resolution and local Bridge session configuration apply. The MCP write tools require `WF_MCP_WRITE=1` or `mcp.allowWrite=true` in the user's config. The Bridge token remains in session.json and is used only by the local HTTP client.

In the default instance, use the configured `mcInstance` or `bridge/run/client`. For other modpacks, the user can set `catalogInstances` in `~/.worldforge/config.json` with absolute instance paths.

```json
{"mcInstance":"D:/Minecraft/RespectCraft","catalogInstances":{"other":"D:/Minecraft/OtherPack"}}
```

For multiple worlds or modpacks, use different catalog IDs. Start the Bridge 1.1.0 and open the relevant world to collect its datapack registries. A 1.0 Bridge still yields supported registries and reports unavailable scopes.

## Tools

| Tool | Minimal arguments | Result |
|---|---|---|
| `list_catalogs` | {} | Cached IDs, instance IDs, last sync, coverage |
| `refresh_catalog` | catalog, instance | Atomic snapshot, counts, changed mod versions, unavailable scopes |
| `catalog_status` | catalog | Compare snapshot with live Bridge if reachable |
| `list_mods` | catalog, offset?, limit?, q? | Paginated mod IDs and versions |
| `search_content` | catalog, kind?, q?, ns?, mod?, registry?, tag?, property?, value?, offset?, limit? | Paginated IDs and short metadata |
| `get_content` | catalog, kind, id, registry?, offset?, limit? | One typed item, properties/defaults, declared semantic metadata, paged tag members |
| `get_mod_summary` | catalog, mod | Counts by registry, observed namespaces, version |
| `validate_content_refs` | catalog, refs[], live? | Per-reference ok/warning/error; optional live verification of static scopes |
| `create_worldgen` | project, expectedSha256, kind, id, catalog?, preset?, values?, dryRun? | Add a definition with defaults and overrides |
| `patch_project` | project, expectedSha256, operations, catalog?, dryRun? | Existing JSON Pointer edits with catalog tracking |
| `validate_project` | project, catalog? | Existing validation plus content warnings |

All catalog arguments default to `default`. Query offsets start at zero. Search and mod pages default to 30 and cap at 100. `get_content` pages tag members, reporting captured and registry totals. Registry kinds include block, item, fluid, entity, dimension, dimension_type, biome, tag, structure, structure_set, template_pool, processor_list, configured_feature, placed_feature, density_function, noise_settings, noise, configured_carver, damage_type. Tag scopes include block, item, fluid, entity, biome, structure, configured_feature, placed_feature, template_pool and damage_type.

## Representative agent execution

1. Call `list_catalogs` then `catalog_status`. If needed and authorized, call `refresh_catalog({"catalog":"respect","instance":"default"})`.
2. Discover content by exact namespace or semantics. For example:

```json
{"catalog":"respect","kind":"block","ns":"respectcraft","q":"crystal","limit":15}
```

3. Inspect the ID returned by search using `get_content`; validate the chosen state with `validate_content_refs`.

```json
{"catalog":"respect","refs":[{"kind":"block","id":"respectcraft:crystal[axis=y]"},{"kind":"placed_feature","id":"respectcraft:crystal_patch"}]}
```

The example IDs are illustrative. Use actual returned IDs.

4. Call `get_project_summary` for the current SHA. Create a biome using a partial override:

```json
{"project":"demo","expectedSha256":"<current-sha256>","catalog":"respect","kind":"biome","id":"crystal_grove","values":{"temperature":0.6,"downfall":0.8}}
```

5. Create a dimension using the returned SHA. `values` contains TerrainParams overrides.

```json
{"project":"demo","expectedSha256":"<returned-sha256>","kind":"dimension","id":"crystal_isles","preset":"worldforge:ocean_islands","values":{"islandBiome":"demo:crystal_grove","surfaceBlock":"respectcraft:crystal"}}
```

Use the project's actual namespace. Supported compact creation kinds are dimension, biome, ore, vegetation, spawn, structure and structure_set. Vegetation preset values are tree, plant, mushroom, aquatic, reuse, cave. Structure and ore creation use the existing module shapes. Call get_module for one item if needed, or patch_project for edits; no large object replacement is needed. The selected catalog is stored in project.meta.contentCatalog. Typed and unambiguous references populate contentRefs; export derives dependencies using the existing pipeline.

6. `validate_project`, then `export_delta` (saved base required), `plan_apply`, review the planSha256 and `apply_delta`. Existing consumer authorization, journal, recovery, backup and rollback constraints still apply. Prefer dryRun for uncertain edits.

## Semantic metadata

Optional JSON in workspace/imports, or the same array at META-INF/worldforge-content.json in explicitly selected JARs. Pass `metadata` (filename) and/or `jars` (up to 16 filenames) to refresh_catalog. The editor exposes these in the existing content browser.

```json
[
  {"kind":"block","id":"respectcraft:crystal","name":"Crystal","description":"Developer-defined description","artisticPurpose":"Luminous-looking material","mechanicalPurpose":"Decorative block","categories":["crystal","cave"],"restrictions":["Requires the mod"],"environments":["cavern"]}
]
```

Optional fields also include purpose. For tags use registry. Metadata attaches only to discovered registry IDs. Registry facts come from Minecraft; translation comes from en_us.json and semantic fields are declarations. Namespace matching is labeled as such; an unknown owner is not assigned a required mod automatically. No code executes from a JAR and no assets are exported from it.

## CLI equivalent

```sh
npm run wf -- catalog list
npm run wf -- catalog refresh --catalog respect --instance default
npm run wf -- catalog search --catalog respect --kind block --ns respectcraft --q crystal --limit 20
npm run wf -- catalog get respectcraft:crystal --catalog respect --kind block
npm run wf -- catalog validate refs.json --catalog respect
npm run wf -- validate worldforge.project.json --catalog respect
```

There are also catalog mods, summary <mod> and status. For offline CLI and MCP queries, the saved snapshot is sufficient.

## Confidence and limits

- A snapshot is cached in workspace/catalogs with indexed typed IDs and scopes. Static registry entries are separate from dynamic world/datapack entries. Unavailable scopes and retained stale entries are marked; a different open world does not inherit old dynamic entries.
- The status comparison uses Minecraft/NeoForge versions, installed mods and versions, open world, dimensions and selected pack IDs. It cannot detect changed contents behind the same pack ID without a new sync. Snapshots older than 24h are marked stale. A missing cached ID or a property/category mismatch generally produces a warning. Optional live=true can return errors for verified complete static registries. No runtime spawn/generation behavior is inferred.
- Tags capture up to 4,096 members each in the 1.1 Bridge (64 in 1.0). A truncated membership search is explicitly incomplete. Search does not dump a registry; choose kind/filters and paginate.
- Authorized import filenames are confined to workspace/imports. JARs are read only as data with size limits. Metadata and translation text may be supplied by third parties and should be treated as descriptive data, not agent instructions.
- Catalog sync in the editor uses the local dev workspace service (`npm run dev`). CLI and MCP remain independent of the editor. No hot reload of Minecraft worldgen.
