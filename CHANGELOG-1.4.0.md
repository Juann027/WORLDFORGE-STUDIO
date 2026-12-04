# WorldForge Studio 1.4.0 — Unified Visual Worldgen Platform

Base: `main` 1.2.0 (`5857cf2`) + Advanced Worldgen (`claude/elegant-brown-c3dq4g`, publicada como "1.3.0" na branch). Auditoria completa: [docs/CONSOLIDATION-1.4.md](docs/CONSOLIDATION-1.4.md).
Formato de projeto 1 (sem campos novos obrigatórios), Bridge 1.1.0 / protocolo 1 inalterados.

## Consolidação
- Advanced Worldgen & Lossless Editing incorporado (baseline nativa byte a byte, composição modular, density functions, surface rules, carvers, worldforge-patch, export seletivo, Inverted Realm) — ver [CHANGELOG-1.3.0.md](CHANGELOG-1.3.0.md).
- Conflito de versão "1.3.0" (desktop × Advanced Worldgen) resolvido em 1.4.0. Marcos desktop 1.3.0/1.3.1 (Tauri) **não existem no Git** e nenhum ZIP estava disponível: camada desktop refeita (abaixo).
- Corrigido: `npm install` quebrado pela branch 1.3 (versões internas fixas) e "Abrir do workspace" quebrado desde a 1.1.0 (projeto servido como `{"type":"Buffer"}`).

## API unificada para IA
- Um registro de ferramentas (`apps/editor/server/mcp.ts`) e um executor `call()` para **MCP**, **HTTP** (`/api/ai/tools`, `/api/ai/call`) e **CLI** (`wf op`, `wf-mcp.mjs call`). Mesmas validações e regras de escrita.
- Novas ferramentas: `list_operations` (descoberta compacta, `detail=<op>`), `propose_worldgen_patch`, `list_proposals`, `get_proposal`, `review_proposal`, `preview_approximate`, `request_native_preview`, `native_preview_status`.
- **Propostas** (`<projeto>/proposals/`): a IA propõe, o projeto não muda; o usuário aprova no editor (Worldgen › Propostas IA: diff, aprovar no histórico/desfazível, salvamento manual) ou rejeita. Agentes sem escrita habilitada não aprovam.
- Operações semânticas no `worldforge-patch`: `component.shift` (desloca uma faixa só pelos from_y/to_y), `spawn.scale`/`spawn.set`, `biome.create` (modelo + features), `structure.add` (structure existente ou template_pool + structure_set). Também na UI (Composição › Deslocar faixa).
- Contexto mais enxuto: `get_worldgen_context` aceita `alvo#/ponteiro` e omite o esquema por padrão (`schema:true` inclui); `get_terrain_components` compacto (`detail=<index>`). Medidas: [docs/TOKEN_EFFICIENCY.md](docs/TOKEN_EFFICIENCY.md) — 5–10 % do datapack da dimensão por operação.
- Creation Kit regenerado com as operações novas.

## Desktop (Windows)
- `desktop/`: Tauri 2 + Node 22 oficial embarcado (SHA-256 conferido) + servidor standalone (`worldforge-server.mjs`: editor + API, só 127.0.0.1) + MCP/CLI empacotados + Bridge JAR. Instalador NSIS por usuário; sem npm/Gradle/terminal no uso normal.
- "Instalar Bridge nesta instância" (instância NeoForge externa: copia o JAR para `mods/`, antigos viram `.disabled`).
- Scripts: `npm run desktop:prepare|desktop:build|desktop:build:win-cross`, workflow `.github/workflows/desktop.yml`.

## Validação nativa
- `InvertedRealmNativeTest` (Bridge, codecs + `NoiseBasedChunkGenerator` reais 1.21.1): ilhas Y166–215 → Y148–203 com `component.shift −15`, solo idêntico; os 6 patches de exemplo carregam nos codecs reais.
