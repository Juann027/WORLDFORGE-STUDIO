# Aplicativo desktop (1.4.1)

`desktop/` — Tauri 2 (Rust) + Node 22 oficial embarcado + `preview-runtime/` + Bridge 1.4.1. Uso normal sem npm, Gradle nem terminal.

```
WorldForge Studio.exe (Tauri 2, WebView2)
  └─ inicia  node\node.exe server\worldforge-server.mjs
        (WF_DESKTOP=1, WF_DESKTOP_SESSION=<64-hex>, só 127.0.0.1, porta 5180+)
        ├─ editor compilado (server\dist)
        ├─ API local /api (projetos, save-session com storageId UUID, exports, apply/rollback,
        │   catálogos, /api/minecraft-runtime, /api/minecraft-instance, /api/minecraft-connect)
        └─ API de IA /api/ai (mesmo registro do MCP; token Bearer opcional via WF_API_TOKEN)
  server\wf-mcp.mjs + wf-mcp.cmd  MCP stdio para agentes
  server\wf.mjs + wf.cmd          CLI completa
  bridge\worldforge_bridge-1.4.1.jar
  preview-runtime\                Runtime NeoForge ModDevGradle (Managed Development Preview)
```

## Ciclo de vida, segurança e desempenho
- **Sessão e segurança**: cookie `HttpOnly; SameSite=Strict` (`WF_DESKTOP_SESSION`) protege a interface e operações de workspace; `/api/ai/*` permanece acessível em `127.0.0.1` com suporte a `Authorization: Bearer <WF_API_TOKEN>` e checagem de `Origin`.
- **Fechamento limpo**: `WindowEvent::CloseRequested` dispara `worldforge-close` para confirmar alterações não salvas e encerrar previews ativos; ao sair (`/desktop-exit` ou encerramento do app), o `stdin` do Node é fechado e o processo filho encerrado (`kill` + `wait`), sem processos órfãos.
- **Workspace preservado**: padrão `%USERPROFILE%\WorldForge\workspace` (fora da pasta de instalação; preservado em atualizações e desinstalação). Log em `%LOCALAPPDATA%\dev.worldforge.studio\logs\server.log`.
- **Sem polling ou autosave permanente**: sem gravação automática a cada 800 ms nem leitura de disco a cada 4 s. Medição do servidor standalone (Linux Node 22): **243 ms** de inicialização, **74,7 MiB** RSS em repouso, saída limpa `0`.

## Dois modos de preview Minecraft
1. **Managed Development Preview** (padrão quando nenhuma instância externa está configurada): usa `preview-runtime/` (`net.neoforged.moddev` 2.0.148, NeoForge 21.1.267, Java 21). Prepara `launch.json` uma vez em `~/.worldforge/neoforge-toolchain/<hash>`, reutiliza `~/.gradle` (`--offline` primeiro), detecta JDK 21 (ou baixa Temurin 21 com SHA-256 conferido no Windows), instala o Bridge 1.4.1 e inicia o cliente diretamente sem Gradle repetido nem login Microsoft.
2. **External Minecraft Instance**: aponte qualquer instância NeoForge 1.21.1 (Prism, MultiMC, CurseForge ou manual — Prism não é obrigatório) em *Projeto › Workspace e instância*. O WorldForge detecta versões do MC/NeoForge, lista mods em `mods/`, aponta incompatibilidades claras, instala o Bridge (desativando versões antigas como `.disabled`) e lê `worldforge-bridge/session.json` automaticamente. Não contorna autenticação ou licenciamento do Minecraft.

## Compilar (reprodutível)
| Comando | Saída |
|---|---|
| `cd bridge && ./gradlew jar` | `bridge/build/libs/worldforge_bridge-1.4.1.jar` |
| `npm run desktop:prepare` | `desktop/staging/` (editor + bundles esbuild + Node + Bridge + `preview-runtime/`) |
| `npm run desktop:build` (Windows MSVC) | `desktop/src-tauri/target/release/bundle/nsis/WorldForge Studio_1.4.1_x64-setup.exe` |
| CI: `.github/workflows/desktop.yml` (`windows-latest` MSVC) | Instalador NSIS MSVC + `worldforge_bridge-1.4.1.jar` como artefatos do GitHub Actions |

## Estado da validação (1.4.1)
- **Executado neste ambiente (Linux)**: `npm run build`, `npm test` (125/125 testes em 24 arquivos, incluindo `desktop141.test.ts`), `./gradlew test jar` do Bridge 1.4.1 (`PreviewBudgetTest`, `InvertedRealmNativeTest`, `BridgeHttpTest`, `DisposableWorldsTest`, `DatapackCodecTest`), `npm run desktop:prepare` e smoke real do servidor standalone empacotado (243 ms startup, 74,7 MiB RSS, saída limpa 0).
- **Windows MSVC / execução gráfica real**: delegado ao GitHub Actions (`.github/workflows/desktop.yml` em `windows-latest`) e validação local na máquina Windows do usuário (não há Windows/WebView2/GPU Minecraft neste ambiente Linux).
