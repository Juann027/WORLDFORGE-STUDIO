# Migração e compatibilidade 1.2 → 1.3

## Projetos
- Formato continua `1`. Projetos 1.2 abrem sem conversão: a migração só preenche `params.components = []` e `params.surfaceRules = []` nos presets gerados. Com listas vazias a saída é **byte-idêntica** à 1.2 (teste em `packages/worldgen/test/composition.test.ts`).
- `nativeBaseline` é opcional. Projetos importados antes da 1.3 não têm baseline: seus recursos são exportados como antes (normalizados) e aparecem como `added` no diff. Para ganhar procedência, reimporte a origem com `wf import-worldgen … --project <existente.json>`.
- `MODULE_IDS` ganhou `worldgen` (sem dados próprios; edita `resources`/`params`).

## Blueprints e Creation Kit
- Blueprint v1 inalterado; campos novos de bioma (`ambient_sound`, `additions_sound`, `music`, `particle`, `carvers`, `spawn_costs`) são opcionais. Blueprints 1.2 validam igual.
- Blueprints ainda não editam dimensões importadas: para isso use `worldforge-patch` (no `kit.json` em `patch`).

## Consumidores (mods)
- Fluxo `plan-apply → apply --expect-plan → rollback` é o mesmo. Novidade: o pacote `modified` usa `base.source = "native-baseline"`; arquivos do consumidor cujo sha bate com a baseline são reconhecidos (não são "desconhecidos"), qualquer divergência é conflito e nada é escrito.
- Nunca sobrescreve arquivos sem o plano revisado. Journal e rollback inalterados.

## Bridge
- Sem mudança: `/v1/apply` já aceita qualquer `data/**/*.json` (density_function, carver, noise_settings…). Preview in Minecraft usa os mesmos arquivos exportados, sem recompilar o mod consumidor.

# 1.3 → 1.4
- Projetos, Blueprints, patches e pacotes 1.3 abrem e aplicam sem mudança (formato 1; Bridge 1.1.0/protocolo 1).
- **Agentes MCP**: `get_worldgen_context` omite o esquema do patch por padrão (passe `schema:true` ou chame `list_operations` uma vez); `get_terrain_components` devolve componentes compactos (passe `detail:<index>` para parâmetros e caminhos). A CLI `wf context` continua incluindo o esquema (arquivos para IA offline).
- Novas ferramentas e a API HTTP `/api/ai` não alteram as existentes. Clientes que comparavam a lista exata de ferramentas devem aceitar as novas.
- Versões internas dos pacotes passam a `*` (workspaces): `npm install` volta a funcionar a partir da branch 1.3.
