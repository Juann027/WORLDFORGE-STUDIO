# Aplicativo desktop (1.4)

`desktop/` — Tauri 2 (Rust) + Node 22 oficial embarcado. Uso normal sem npm, Gradle nem terminal.

```
WorldForge Studio.exe (Tauri, WebView2)
  └─ inicia  node\node.exe server\worldforge-server.mjs  (WF_DESKTOP=1, só 127.0.0.1, porta 5180+)
        ├─ editor compilado (server\dist)
        └─ API local /api (projetos, exports, apply/rollback, catálogos, /api/ai = mesmas ferramentas do MCP)
  server\wf-mcp.mjs  MCP stdio para agentes · server\wf.mjs  CLI completa
  bridge\worldforge_bridge-1.1.0.jar  (Projeto › Workspace e instância › Instalar Bridge nesta instância)
```
- O serviço local morre com a janela (stdin fechado + kill). Sem indexação ou polling em segundo plano: catálogos só sincronizam quando pedido; a lista de propostas recarrega sob demanda.
- Workspace padrão do desktop: `%USERPROFILE%\WorldForge\workspace` (fora da pasta de instalação), a menos que `WF_WORKSPACE` ou `~/.worldforge/config.json` digam outra coisa. Log: `%LOCALAPPDATA%\dev.worldforge.studio\logs\server.log`.
- Minecraft externo: aponte "Instância Minecraft" para a pasta da sua instância NeoForge 21.1 (Prism, MultiMC, CurseForge…) e clique **Instalar Bridge nesta instância** (copia o JAR para `mods/`; versões antigas viram `.disabled`). Inicie o jogo pelo seu launcher habitual — o WorldForge não contorna login nem licença; não exige conta Microsoft para editar.
- Instalação por usuário (NSIS, `currentUser`), sem administrador. WebView2: já presente no Windows 10/11; senão o instalador baixa o bootstrapper.

## Compilar
| Comando | Saída |
|---|---|
| `npm run desktop:prepare` | `desktop/staging/` (editor + bundles esbuild + Node do SO atual + Bridge se compilado) |
| `npm run desktop:build` (no Windows) | `desktop/src-tauri/target/release/bundle/nsis/WorldForge Studio_1.4.0_x64-setup.exe` |
| Linux → Windows: `node scripts/build-desktop.mjs --target win-x64 && cd desktop && npx tauri build --target x86_64-pc-windows-gnu` | mesmo instalador (mingw-w64 + NSIS; usado nesta entrega) |
| `npm run desktop:build:win-cross` | variante MSVC via `cargo-xwin` (exige acesso a `aka.ms` para baixar o CRT/SDK) |
| CI: `.github/workflows/desktop.yml` (manual/tag) | instalador como artefato do Actions (windows-latest, MSVC) |

Antes: `cd bridge && ./gradlew jar` para incluir o Bridge. `build-desktop.mjs` baixa o Node de nodejs.org e confere o SHA-256 pelo `SHASUMS256.txt`.

## Estado da validação (2026-12-04)
- Instalador gerado neste ambiente Linux por cross-compile GNU (22,5 MiB) e inspecionado: exe, `WebView2Loader.dll`, `node.exe` 22.12.0, servidor/MCP/CLI, editor, Bridge 1.1.0.
- Servidor standalone, MCP e CLI empacotados executados com Node (Linux) + smoke E2E no Chromium: abrir projeto, proposta → diff → aprovar → composição atualizada.
- **Não executado aqui:** instalar/abrir no Windows (sem Windows/WebView2 no ambiente). Primeira execução real pendente na máquina do usuário.
