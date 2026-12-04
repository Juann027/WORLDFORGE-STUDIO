# WorldForge Studio 1.1.0 — Mod Content Intelligence

Base: 712fc4d29094dca3bd9f0e266c465415480838e9 (release/1.0.0).

## Catálogo universal

- Snapshot persistente por catálogo/instância em workspace/catalogs, pesquisa offline indexada por tipo e ID, filtros por namespace, mod, texto, tag e propriedade.
- Bridge amplia /v1/content com itens, dimensões, dimension types, template pools, processor lists, noise settings, noise, carvers e damage types. Mod/version e contexto do mundo vêm de /v1/hello.
- Paginação, comparação de versões/registries, indicação de escopos incompletos e preservação de entradas antigas marcadas como desatualizadas.
- Metadados semânticos opcionais JSON e traduções/declarações de JAR autorizados, lidos sem executar código.

## Agentes e editor

- Ferramentas MCP list_catalogs, list_mods, search_content, get_content, get_mod_summary, catalog_status, refresh_catalog, validate_content_refs, create_worldgen.
- CLI catalog com as mesmas consultas e sincronização. create_worldgen usa presets existentes e overrides compactos; patch_project e validate_project aceitam catálogo.
- contentRefs e dependências registradas automaticamente nos fluxos assistidos; dependências de proprietário desconhecido exigem conferência.
- Navegador de conteúdo existente recebe seletor de catálogo, pesquisa offline, filtros, sincronização e status. Bridge ao vivo continua disponível.

## Compatibilidade

- Formato de projeto v1 e protocolo Bridge v1 mantidos. Apply, Delta, expectedSha256, journal e rollback da 1.0 permanecem.
- Calamidade congelado. Nenhuma alteração em seus fontes ou adaptação.
- Detalhes de instalação, ferramentas e limitações em docs/MCP_CONTENT_INTELLIGENCE.md.

## Validação

Typecheck e build do editor concluídos. Vitest: 79/79 testes em 18 arquivos. CLI catalog list executado. A suíte TypeScript inclui pesquisa/paginação, persistência offline, catálogos distintos, atualização de versões, imports de metadados, autenticação local e integração MCP de descoberta → bioma/dimensão → validação → exportação. A compilação e execução dos testes Java foram impedidas pelo acesso negado ao lock do wrapper Gradle. O fluxo com Minecraft NeoForge real permanece pendente. O smoke HTTP do editor foi impedido pela restrição de acesso ao socket local; o servidor Vite iniciou normalmente.
