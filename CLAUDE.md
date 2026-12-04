# CLAUDE.md — WorldForge Studio

Editor visual local de dimensões/worldgen para **Minecraft 1.21.1 · NeoForge 21.1.x · Java 21**. Mapa: [docs/REPO_MAP.md](docs/REPO_MAP.md). Limitações: [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## Regras permanentes (economia de tokens)
- Leia `docs/REPO_MAP.md` primeiro; leitura direcionada, sem auditorias gerais nem reexplorar arquivos conhecidos.
- Não duplique engines: geração = `packages/worldgen`, formato/exports = `packages/project-core`, Calamidade = `packages/calamidade` (só adaptadores). Módulos/composição (1.5) = `project-core/src/composition` — só emite para as estruturas existentes; módulos novos são JSON em `composition/library` (ver `docs/MODULES.md`).
- Geração, amostragem, validação e exportação são código determinístico — nunca delegar a IA.
- FAST por padrão: ajuste simples → `npm run typecheck` + teste do pacote tocado. Validação ampliada (Bridge `gradlew test`) só para mudanças em worldgen exportado ou no Bridge.
- Não rodar testes não relacionados, não monitorar CI, não iniciar o cliente Minecraft repetidamente, relatórios curtos, sem documentação extensa.
- Não desenvolver dentro do RespectCraft nem do Calamidade. Não modificar saves reais; mundos de teste usam prefixo `wf-`.
- Nunca executar código de JARs importados; nunca exportar/redistribuir assets vanilla ou de JARs de terceiros.
- Preservar campos desconhecidos de JSON importado (`mergePreserving`) e ResourceLocations estáveis.

## Regra permanente — Lightweight Rendering
WorldForge não é um substituto do renderer Minecraft.
- Blocos simples: textura ou cor. Blocos complexos: cubos com cor representativa.
- Mobs: placeholders, identificadores e dimensões aproximadas.
- Estruturas pesadas: caixas delimitadoras ou representação simplificada.
- Efeitos Calamidade: marcadores.
- Modelos complexos, GeckoLib, shaders e renderizadores personalizados ficam a cargo do Minecraft real.
- A simplificação visual nunca altera os dados exportados (IDs, blockstates, propriedades, dependências). Não implementar renderer universal de mods.

## Comandos
- `npm install` · `npm run dev` (editor em http://127.0.0.1:5173) · `npm test` · `npm run typecheck` · `npm run build`
- CLI: `npm run wf -- validate|export|delta …` (ver REPO_MAP)
- Bridge: `cd bridge && ./gradlew test` (codecs reais + HTTP) · `./gradlew jar` · `./gradlew runClient`
- API de IA (1.4): uma implementação em `apps/editor/server/mcp.ts` (MCP = `/api/ai` = `wf op`); não criar lógica paralela por canal. Desktop: `npm run desktop:build` (ver `docs/DESKTOP.md`).
