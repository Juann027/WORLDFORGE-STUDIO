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
Ou `scripts\start-bridge.bat`. A instância fica em `bridge\run\client` (nunca usa seus saves reais). Alternativa: `gradlew.bat jar` e copiar `bridge\build\libs\worldforge_bridge-0.1.0.jar` para a pasta `mods` de uma instância NeoForge 21.1 de testes.

No editor: **Minecraft › Conectar ao Bridge… › Ler token da instância** (ou cole o token de `<pasta do jogo>\worldforge-bridge\session.json`) › **Conectar**. No menu principal do jogo já aparecem versão, mods e blocos; biomas/dimensões e amostras exigem um mundo aberto.

## Testar a dimensão no Minecraft
1. Editor: **Exportar › Minecraft Export › Gravar** → `workspace\exports\<id>\minecraft\datapack`.
2. Jogo: Novo mundo, nome começando com **`wf-`** (ex.: `wf-ilhas`), seed do projeto (Inspector › Seed), **Pacotes de dados** › abrir pasta › copiar a pasta `datapack` › ativar › criar (aceitar o aviso experimental).
3. Editor: **Viewport › Dimensão nativa** = `<ns>:islands` › **Obter amostra nativa** → aba **Comparar**. **Ver no jogo** teleporta você para o centro (só em mundos `wf-*`).

## Comandos
- `npm test` — testes essenciais (worldgen, projeto, import, exports, delta) · `npm run typecheck` · `npm run build`
- `npm run wf -- export examples/ocean-islands/worldforge.project.json --kind ai` — CLI determinística
- `cd bridge && gradlew.bat test` — valida o datapack nos codecs reais do 1.21.1 e o HTTP do Bridge

Documentação curta: [docs/REPO_MAP.md](docs/REPO_MAP.md) · [PROJECT_FORMAT](docs/PROJECT_FORMAT.md) · [BRIDGE_PROTOCOL](docs/BRIDGE_PROTOCOL.md) · [EXPORTS](docs/EXPORTS.md) · [LIMITATIONS](docs/LIMITATIONS.md).
