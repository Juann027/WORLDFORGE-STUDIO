# WorldForge Studio — Foundation 0.1

Editor visual local de dimensões e worldgen para **Minecraft Java 1.21.1 / NeoForge 21.1.x / Java 21**, com o próprio Minecraft como backend de validação (mod **WorldForge Bridge**) e exportação direta para datapack/mod e para IA (AI Context e Delta).

Fluxo 0.1: criar projeto → editar a dimensão oceânica com ilhas → preview aproximado → conectar Minecraft → amostra nativa e comparação → exportar worldgen → exportar AI Context e Delta.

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
- `npm test` — testes essenciais (worldgen, projeto, import, exports, delta) · `npm run typecheck` · `npm run build`
- `npm run wf -- export examples/ocean-islands/worldforge.project.json --kind ai` — CLI determinística
- `cd bridge && gradlew.bat test` — valida o datapack nos codecs reais do 1.21.1 e o HTTP do Bridge

Documentação curta: [docs/REPO_MAP.md](docs/REPO_MAP.md) · [PROJECT_FORMAT](docs/PROJECT_FORMAT.md) · [BRIDGE_PROTOCOL](docs/BRIDGE_PROTOCOL.md) · [EXPORTS](docs/EXPORTS.md) · [LIMITATIONS](docs/LIMITATIONS.md).

## Instalação e atualização Windows (1.0)

1. Extraia o ZIP em uma pasta nova. Instale Node.js 20+ e Java 21.
2. Execute `scripts\start-editor.bat` (instala dependências via `npm ci` quando necessário). Abra http://127.0.0.1:5173.
3. Em Workspace e instância, configure pastas absolutas fora da instalação, por exemplo `D:\WorldForge\workspace` e `D:\WorldForge\minecraft`. O arquivo de configuração fica em `%USERPROFILE%\.worldforge\config.json`. Use Migração para copiar projetos antigos (inclusive autosaves, base Delta e assets). `WF_WORKSPACE` tem precedência.
4. Execute `scripts\start-all.bat` ou, só para Minecraft, `scripts\start-bridge.bat`. Coloque mods compatíveis com Minecraft 1.21.1 / NeoForge 21.1 na pasta `mods` da instância de testes. O Bridge informa o token local em `worldforge-bridge/session.json`. Conecte o editor e use Preview in Minecraft. Cada hash de datapack/seed cria ou reabre seu mundo descartável.
5. Para atualizar, extraia a nova versão em outra pasta e execute o launcher. Mantenha as pastas persistentes e a configuração. O Bridge 1.0.0 pode ser gerado com `bridge\gradlew.bat jar`; copie o JAR para a instância NeoForge de testes após remover versões anteriores.

### Aplicação em consumidor

Salve o projeto (Ctrl+S). Em Exportar > Aplicar em projeto consumidor, autorize um consumidor, planeje AI Context ou Delta, revise operações e hash do plano, confirme adoções individualmente quando necessárias e aplique. A opção Recuperar verifica o journal interrompido; Desfazer restaura a última aplicação. Consulte [EXPORTS](docs/EXPORTS.md) para CLI/MCP e [LIMITATIONS](docs/LIMITATIONS.md) para limites do Preview.

### Conflito externo e recuperação de projeto

O editor exibe aviso quando o projeto salvo muda no disco. Baixe as alterações locais ou use Duplicar antes de abrir a versão do disco. Autosaves por sessão em `projects/<id>/autosaves/<sessão>.json`, além de `autosave.json`, podem ser abertos por Arquivo > Abrir arquivo. Os bytes substituídos ficam em `asset-history/<sha256>`. Ao recuperar um projeto com NBT, confira os hashes e reimporte os bytes correspondentes se necessário. Não apague a pasta antiga enquanto estiver migrando.

## Mod Content Intelligence 1.1
O navegador Conteúdo aceita catálogos persistentes de instâncias e modpacks. Abra o mundo relevante no Bridge, escolha um ID e sincronize. O catálogo serve ao editor, CLI e MCP mesmo offline.
Consulte [o guia de ferramentas para agentes](docs/MCP_CONTENT_INTELLIGENCE.md) e o [changelog 1.1.0](CHANGELOG-1.1.0.md).
