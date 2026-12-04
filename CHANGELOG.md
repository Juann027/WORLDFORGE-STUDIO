# WorldForge Studio 1.5.0

Detalhes em [CHANGELOG-1.5.0.md](CHANGELOG-1.5.0.md); guia de módulos em [docs/MODULES.md](docs/MODULES.md).

- **Biblioteca modular de worldgen**: contrato `worldforge-module` versionado e declarativo, 56 módulos built-in em 7 categorias, 3 receitas; módulos do usuário/workspace/importados sem código.
- **Composição semântica** com compilador determinístico e incremental sobre o gerador existente (dependências, slots, faixas verticais, namespaces); dimensões importadas recebem edições nativas cirúrgicas e voltam byte a byte ao remover.
- **Receitas** parametrizadas, aninhadas e portáveis entre namespaces; aba **Modules** no editor com preview APROXIMADO.
- **IA**: 14 ferramentas semânticas na mesma API (MCP = `/api/ai` = `wf op`), ops de composição no `worldforge-patch`, Creation Kit 2.0 por tarefa; contexto 4–27 % do fluxo de baixo nível (estimado).
- Bridge 1.5.0 (mesmo protocolo) com validação nativa das composições nos codecs reais do 1.21.1.

# WorldForge Studio 1.4.1

Detalhes em [CHANGELOG-1.4.1.md](CHANGELOG-1.4.1.md); relatório de recuperação em [docs/RECOVERY-1.4.1.md](docs/RECOVERY-1.4.1.md).

- **Adaptive Native Preview recuperado** (Bridge 1.4.1 + `LivePreviewBar`): perfis `FAST`, `BALANCED` e `FULL`, geração limitada de chunks, controle de fluidos, teleporte seguro, cancelamento com limpeza de tickets e métricas MSPT/TPS em tempo real.
- **Dois modos de preview Minecraft**: *Managed Development Preview* (`preview-runtime/` com ModDevGradle em cache `launch.json`, sem login Microsoft, reuso de `~/.gradle`) e *External Minecraft Instance* (detecção de versão MC/NeoForge, compatibilidade, mods instalados, instalação do Bridge e leitura automática de `session.json`, sem exigir Prism Launcher).
- **Gerenciamento manual de projetos**: salvamento manual por padrão (sem loop de autosave nem polling de 4 s em disco), sessões temporárias independentes para Blueprints, `Salvar como` (`Ctrl+Shift+S`) com `storageId` UUID independente (sem conflitos de ID em reimportações repetidas).
- **Segurança/ciclo de vida desktop e Painel `IA & API`**: cookie de sessão `WF_DESKTOP_SESSION`, `WF_API_TOKEN` opcional para `/api/ai/*`, confirmação ao fechar janela, encerramento limpo sem processos órfãos, e painel dedicado de conectividade IA (endpoint HTTP, config MCP copiável, permissões, atividade recente, propostas, Creation Kit e contexto compacto).

# WorldForge Studio 1.4.0

Detalhes em [CHANGELOG-1.4.0.md](CHANGELOG-1.4.0.md); auditoria de branches em [docs/CONSOLIDATION-1.4.md](docs/CONSOLIDATION-1.4.md).

- Consolida Advanced Worldgen ("1.3.0" da branch) com 1.0–1.2; corrige `npm install` e "Abrir do workspace".
- API unificada MCP/HTTP/CLI, propostas revisadas pelo usuário, operações semânticas (`component.shift`, `spawn.scale`, `biome.create`, `structure.add`), contexto compacto medido.
- Aplicativo desktop Windows (Tauri + Node embarcado, instalador NSIS) e instalação do Bridge em instância externa.
- Validação nativa do Inverted Realm no gerador real do 1.21.1.

# WorldForge Studio 1.3.0 (Advanced Worldgen — publicado dentro da 1.4.0)

Detalhes em [CHANGELOG-1.3.0.md](CHANGELOG-1.3.0.md); migração em [docs/MIGRATION-1.3.md](docs/MIGRATION-1.3.md); roadmap em [docs/ROADMAP.md](docs/ROADMAP.md).

- **Worldgen avançado sem perdas**: baseline nativa byte a byte, composição modular, density functions, surface rules, carvers, biomas completos, patches incrementais (CLI/MCP/Creation Kit), export seletivo, caso Inverted Realm.
- Atalhos `scripts/install-desktop.bat` (substituídos pelo instalador real da 1.4).

# WorldForge Studio 1.2.0

Base: `3794981dbdc9132d289e2f5f2736953d8153c972` (release/1.1.0). Detalhes em [CHANGELOG-1.2.0.md](CHANGELOG-1.2.0.md) e [CHANGELOG-1.2.0-CALAMIDADE.md](CHANGELOG-1.2.0-CALAMIDADE.md).

- **Portable AI Exchange**: AI Creation Kit, Blueprint declarativo v1, pacotes portáteis com manifesto SHA-256 e NBT, revisão no menu Projeto e CLI `creation-kit` / `blueprint-validate` / `blueprint-import`.
- **Calamidade Awakening 0.17.1**: aba Calamidade funcional, tipo `calamidade_scene` (Blueprint, Creation Kit, CLI, `create_worldgen`), exportador de addon JAR NeoForge (`calamidade-addon`) com runtime Java 21 fixo, exemplos em `examples/calamidade`.
- Preservados: MCP, CLI, catálogos 1.1, presets de terreno/relevo, Preview in Minecraft, Structure Assembly, Delta e Deterministic Apply. Formato de projeto 1, Bridge 1.1.0 e protocolo 1 inalterados.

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

# WorldForge Studio 1.0.0

Base de desenvolvimento: e3f592b2b4124c7c437686ce3f4413cb429c08ed.

## Deterministic Apply

- Journal persistente em `.worldforge/journal.json` antes da primeira mudança de recurso. Backup de cada arquivo anterior, hashes, ledger antes/depois e relatório de recuperação.
- Recuperação idempotente de apply e rollback interrompidos. Em caso de edição externa ou backup divergente, a recuperação para e mantém o journal.
- Revalidação dos hashes da origem, destino e backup; escrita atômica com flush. Plano vinculado ao consumidor; recusa caminhos fora da raiz, links simbólicos/junctions e hardlinks.
- Adoção explícita com SHA-256 completo de cada recurso preexistente, inclusive quando os bytes já coincidem com o pacote.

## Editor, CLI e MCP

- Salvar exige o hash da versão aberta ou ausência confirmada do arquivo. O editor consulta alterações no disco a cada quatro segundos.
- Conflitos mantêm edição local, oferecem download do JSON e abertura explícita da versão do disco. Autosaves por sessão em `autosaves/` e cópias de NBT alterados por hash.
- CLI `recover` e `--adopt arquivo.json`; Editor com recuperação e confirmação de adoção; MCP recebe o mapa `adopt` e conserva `expectedSha256`.
- MCP recusa sobrescrever NBT existente com bytes diferentes; use outro ID ou o editor para edição intencional.

## Estabilidade e distribuição

- Migração prepara uma cópia em pasta separada e só publica após conferência dos hashes.
- Migração de presets completa parâmetros de clima e aquífero e normaliza coleções ausentes.
- Export AI/Delta recusa NBT necessário indisponível; Delta confere variantes da base e permite bytes históricos do workspace.
- Preview aceita até 2.048 arquivos e 4 MiB de texto, mantendo os limites de NBT (1 MiB individual / 3 MiB total) e 16.384 pontos na amostra.
- Editor, CLI/MCP, pacotes core/worldgen e Bridge versionados em 1.0.0. Calamidade permanece congelado. Inicialização Windows usa npm ci quando o hash do lockfile muda.

## Limites de validação

- Typecheck, build do editor e Vitest concluídos: 17 arquivos de teste, 74 testes aprovados (incluem falha de I/O durante Apply, recuperação, rollback interrompido e adoção por hash).
- Gradle offline não conseguiu abrir o lock do wrapper no cache do usuário (acesso negado). Os testes Java e a execução Minecraft não foram concluídos neste ambiente.
- O Node não oferece operações portáveis de arquivos relativas a handles de diretório: as checagens de caminho são repetidas, mas não garantem isolamento contra outro processo hostil que altere o sistema de arquivos entre a última checagem e a operação.
- A recuperação é para interrupções de processo; perda de energia e falha física de disco exigem os backups normais do consumidor.
