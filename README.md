# WorldForge Studio 1.5.0

Editor visual local de dimensões e worldgen para **Minecraft Java 1.21.1 / NeoForge 21.1.x / Java 21**, com o próprio Minecraft como backend de validação (mod **WorldForge Bridge 1.5.0**), exportação direta para datapack/mod e uma API compacta para agentes de IA (MCP, HTTP e CLI sobre a mesma lógica).

## O que a 1.5.0 entrega

| Área | Estado |
|---|---|
| **Biblioteca modular de worldgen (1.5)**: 56 módulos + 3 receitas, composição semântica determinística e incremental, receitas portáveis, aba **Modules**, ferramentas semânticas de IA, Creation Kit 2.0 | Disponível — [docs/MODULES.md](docs/MODULES.md), [examples/composition](examples/composition/README.md) |
| Editor de worldgen (terreno, composição modular, ilhas/faixas, density functions, surface rules, carvers, biomas e efeitos, minérios, vegetação, estruturas, Assembly, underground, dimension_type, spawns) | Disponível |
| Edição sem perdas de worldgen nativo (baseline byte a byte, original × atual, export seletivo) | Disponível |
| **Adaptive Native Preview** via Bridge 1.5.0 (perfis `FAST`, `BALANCED`, `FULL`, geração limitada, controle de fluidos, teleporte seguro, cancelamento com limpeza de tickets, mundos descartáveis `wf-*`) | Disponível |
| **Dois modos de preview Minecraft**: *Managed Development Preview* (ModDevGradle em cache, sem login Microsoft) e *External Minecraft Instance* (detecção de versões/mods, instalação do Bridge, sem Prism obrigatório) | Disponível |
| **Gerenciamento manual de projetos**: sem autosave permanente por padrão, sessões temporárias independentes para Blueprints, `Salvar como` com `storageId` independente | Disponível |
| **API unificada para IA + Painel `IA & API`** — MCP, HTTP `/api/ai`, CLI `wf op`; propostas revisadas pelo usuário; operações semânticas; contexto compacto | Disponível — [docs/AI_API.md](docs/AI_API.md) |
| **Desktop Windows** (Tauri 2, Node embarcado, instalador NSIS MSVC via GitHub Actions, Bridge 1.5.0 + `preview-runtime/`) | Disponível — [docs/DESKTOP.md](docs/DESKTOP.md) |
| Deterministic Apply (journal, backup, rollback), Delta, AI Context, Mod Content Intelligence, Portable AI Exchange, Calamidade Awakening 0.17.1 | Disponível |

Caso de aceitação: [examples/inverted-realm](examples/inverted-realm/README.md). Fluxos de IA: [examples/ai-workflows](examples/ai-workflows/README.md). Recuperação 1.2.1–1.3.3: [docs/RECOVERY-1.4.1.md](docs/RECOVERY-1.4.1.md). Medidas de contexto: [docs/TOKEN_EFFICIENCY.md](docs/TOKEN_EFFICIENCY.md).
Pendências: [ROADMAP.md](ROADMAP.md), [docs/LIMITATIONS.md](docs/LIMITATIONS.md). Histórico: [CHANGELOG.md](CHANGELOG.md).

## Desktop (uso normal, sem terminal)
1. Execute `WorldForge Studio_1.5.0_x64-setup.exe` (instala para o usuário, sem administrador; gerado via `.github/workflows/desktop.yml` em `windows-latest` MSVC).
2. Abra **WorldForge Studio**. Projetos ficam em `%USERPROFILE%\WorldForge\workspace` (preservados em atualizações e desinstalação).
3. **Preview in Minecraft**: use o *Managed Development Preview* diretamente (prepara o runtime NeoForge oficial em cache na 1ª vez, sem login Microsoft) ou aponte uma instância NeoForge 21.1 externa em *Projeto › Workspace e instância* e clique **Instalar Bridge nesta instância**.
4. **Módulos**: aba **Modules** › escolha módulos ou uma receita, ajuste parâmetros, veja o preview aproximado e salve como módulo/receita.
5. **Agentes de IA**: clique em **IA & API** na barra superior para copiar a URL HTTP local (`/api/ai`), o JSON pronto do MCP, ajustar permissões e acompanhar propostas.

## Desenvolvimento
## Requisitos (Windows)
- Node.js 20+ (testado com 22) · JDK 21 (para o Bridge) · Git.

## Iniciar o editor
```bat
npm install
npm run dev
```
Abra http://127.0.0.1:5173 (ou execute `scripts\start-editor.bat`). Projetos e exports ficam em `workspace\` (ignorado pelo Git). Atalhos: Ctrl+S salvar, Ctrl+Z/Ctrl+Y desfazer/refazer.

## Iniciar o Bridge (instância de desenvolvimento descartável)
```bat
cd bridge
gradlew.bat runClient
```
Ou `scripts\start-bridge.bat`. A instância fica em `bridge\run\client` (nunca usa seus saves reais). Alternativa: `gradlew.bat jar` e copiar `bridge\build\libs\worldforge_bridge-1.1.0.jar` para a pasta `mods` de uma instância NeoForge 21.1 de testes.

No editor: **Minecraft › Conectar ao Bridge… › Ler token da instância** (ou cole o token de `<pasta do jogo>\worldforge-bridge\session.json`) › **Conectar**. No menu principal do jogo já aparecem versão, mods e blocos; biomas/dimensões e amostras exigem um mundo aberto.

## Testar a dimensão no Minecraft
Com o Bridge conectado (pode estar no menu principal): **Viewport › ▶ Preview in Minecraft**. O editor exporta o datapack, o Bridge cria um mundo descartável `wf-<ns>-<hash>` (seed do projeto, criativo, pacífico), o Minecraft o carrega e você é teleportado para a dimensão. Mesmo worldgen ⇒ mesmo mundo reaproveitado; worldgen alterado ⇒ mundo novo (1.21.1 exige recriação; mundos antigos `wf-*` ficam em `saves` para você apagar). Se um mundo não descartável estiver aberto, saia para o menu antes.

Amostra nativa: escolha **Fast / Balanced / Detailed** › **Obter amostra nativa** (progressiva, com progresso, tempo e **Cancelar**) › aba **Comparar**.

## Comandos
- CI (GitHub Actions, `.github/workflows/ci.yml`): `npm ci`, build com typecheck e `npm test` em push/PR.
- `npm test` — testes essenciais (worldgen, projeto, import, exports, delta, catálogos, Portable AI Exchange, Calamidade) · `npm run typecheck` · `npm run build`
- `npm run wf -- export examples/ocean-islands/worldforge.project.json --kind ai` — CLI determinística
- `cd bridge && gradlew.bat test` — valida o datapack nos codecs reais do 1.21.1 e o HTTP do Bridge (Inverted Realm: `node --import tsx scripts/ir-native-fixture.ts` antes)
- `npm run desktop:build` — instalador Windows (ver [DESKTOP](docs/DESKTOP.md))

Documentação curta: [docs/REPO_MAP.md](docs/REPO_MAP.md) · [PROJECT_FORMAT](docs/PROJECT_FORMAT.md) · [BRIDGE_PROTOCOL](docs/BRIDGE_PROTOCOL.md) · [EXPORTS](docs/EXPORTS.md) · [LIMITATIONS](docs/LIMITATIONS.md) · [PORTABLE_AI_EXCHANGE](docs/PORTABLE_AI_EXCHANGE.md) · [CALAMIDADE_INTEGRATION](docs/CALAMIDADE_INTEGRATION.md) · [VALIDATION-1.2.0](docs/VALIDATION-1.2.0.md).

## Instalação a partir do código-fonte (Windows, sem o instalador)

1. Extraia o ZIP em uma pasta nova. Instale Node.js 20+ e Java 21.
2. Execute `scripts\start-editor.bat` (instala dependências via `npm ci` quando necessário). Abra http://127.0.0.1:5173.
3. Em Workspace e instância, configure pastas absolutas fora da instalação, por exemplo `D:\WorldForge\workspace` e `D:\WorldForge\minecraft`. O arquivo de configuração fica em `%USERPROFILE%\.worldforge\config.json`. Use Migração para copiar projetos antigos (inclusive autosaves, base Delta e assets). `WF_WORKSPACE` tem precedência.
4. Execute `scripts\start-all.bat` ou, só para Minecraft, `scripts\start-bridge.bat`. Coloque mods compatíveis com Minecraft 1.21.1 / NeoForge 21.1 na pasta `mods` da instância de testes. O Bridge informa o token local em `worldforge-bridge/session.json`. Conecte o editor e use Preview in Minecraft. Cada hash de datapack/seed cria ou reabre seu mundo descartável.
5. Opcional: `scripts\install-desktop.bat` cria atalhos "WorldForge Studio" na Área de Trabalho/Menu Iniciar.
6. Para atualizar, extraia a nova versão em outra pasta e execute o launcher. Mantenha as pastas persistentes e a configuração. O Bridge (versão 1.1.0, inalterado de 1.2.0 a 1.4.0) pode ser gerado com `bridge\gradlew.bat jar`; copie o JAR para a instância NeoForge de testes após remover versões anteriores.

### Aplicação em consumidor

Salve o projeto (Ctrl+S). Em Exportar > Aplicar em projeto consumidor, autorize um consumidor, planeje AI Context ou Delta, revise operações e hash do plano, confirme adoções individualmente quando necessárias e aplique. A opção Recuperar verifica o journal interrompido; Desfazer restaura a última aplicação. Consulte [EXPORTS](docs/EXPORTS.md) para CLI/MCP e [LIMITATIONS](docs/LIMITATIONS.md) para limites do Preview.

### Conflito externo e recuperação de projeto

O editor exibe aviso quando o projeto salvo muda no disco. Baixe as alterações locais ou use Duplicar antes de abrir a versão do disco. Autosaves por sessão em `projects/<id>/autosaves/<sessão>.json`, além de `autosave.json`, podem ser abertos por Arquivo > Abrir arquivo. Os bytes substituídos ficam em `asset-history/<sha256>`. Ao recuperar um projeto com NBT, confira os hashes e reimporte os bytes correspondentes se necessário. Não apague a pasta antiga enquanto estiver migrando.

## Mod Content Intelligence 1.1
O navegador Conteúdo aceita catálogos persistentes de instâncias e modpacks. Abra o mundo relevante no Bridge, escolha um ID e sincronize. O catálogo serve ao editor, CLI e MCP mesmo offline.
Consulte [o guia de ferramentas para agentes](docs/MCP_CONTENT_INTELLIGENCE.md) e o [changelog 1.1.0](CHANGELOG-1.1.0.md).

### Agentes externos — Portable AI Exchange 1.2.0

Exporte um **AI Creation Kit**, peça ao agente um Blueprint e revise o arquivo no menu **Projeto**. O agente pode trabalhar com o kit em qualquer chat. O editor e a CLI aceitam JSON e pacotes com NBT. Veja o [guia do formato](docs/PORTABLE_AI_EXCHANGE.md) e os [exemplos completos](examples/portable).

### Calamidade Awakening 0.17.1

A aba **Calamidade** cria, edita, remove e exporta cenas (céu, estrelas, efeitos, névoa, luz, cratera opcional, evento dimensional, boss e modelo de céu/cinematográfico) com histórico e autosave. O botão **Exportar addon (.jar)** gera um mod NeoForge com o runtime fixo `WorldForgeScenes` (Java 21, só API pública v1 do motor), o manifesto de cenas e o worldgen do projeto. No jogo: `/wfscene <id> play|event|boss <entidade>` (operador, na dimensão configurada). O motor Calamidade não é modificado.

```sh
npm run wf -- blueprint-import examples/calamidade/fiordes.zip --ns atlas_relevos --out exemplo-cal
npm run wf -- calamidade-addon exemplo-cal/worldforge.project.json --out Atlas-Fiordes-Calamidade.jar
```

[Guia de integração](docs/CALAMIDADE_INTEGRATION.md) · [changelog](CHANGELOG-1.2.0-CALAMIDADE.md).

## Fluxo humano–IA (1.4)
1. A IA usa `list_operations` → `get_worldgen_context`/`get_terrain_components` (só os alvos) → `propose_worldgen_patch` (MCP, `POST /api/ai/call` ou `wf op`). Offline: o Creation Kit + colar o `.patch.json`.
2. Você revisa em **Worldgen › Propostas IA** (diff por campo, corte APROXIMADO, Preview in Minecraft), aprova (Ctrl+Z desfaz) ou rejeita, e salva.
3. A IA continua do projeto salvo com contexto compacto; só o aprovado vai ao mod consumidor (`export_modified` → `plan_apply` → `apply_delta`, rollback disponível). O repositório consumidor nunca precisa ser lido nem compilado.
