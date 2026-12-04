# Consolidação 1.4.0 — auditoria de branches e artefatos

Auditoria feita em 2026-12-04 sobre `origin` (todas as refs buscadas com `git fetch '+refs/heads/*:refs/remotes/origin/*'`).
Base da 1.4: `main` (`5857cf2`, merge da 1.2.0) + Advanced Worldgen (`claude/elegant-brown-c3dq4g`, 5 commits, fast-forward).

## Branches remotas

| Branch | Último commit | Além do `main` | Situação |
|---|---|---|---|
| `main` | `5857cf2` 1.2.0 (PR #1) | — | base |
| `release/1.0.0`, `release/1.1.0`, `release/1.2.0` | `712fc4d`, `3794981`, `dc598de` | 0 | já contidas no `main` |
| `claude/amazing-fermat-ah50dp`, `wizardly-darwin-q0vkc3`, `kind-newton-ljygq2`, `tender-goldberg-w8hyl4`, `elegant-mayer-f0d4wa`, `fervent-einstein-vq350h` | 0.2 … 0.9.2 | 0 | marcos antigos, todos ancestrais do `main` |
| `claude/funny-ramanujan-i8hdzx` | `b7c8079` regra Lightweight Rendering | 1 (só `AGENTS.md`/`CLAUDE.md`) | conteúdo já presente no `CLAUDE.md` do `main`; nada a recuperar |
| `claude/elegant-brown-c3dq4g` | `8e17210` "1.3" Advanced Worldgen | **5** | **incorporada** (fast-forward) |

## Marcos pedidos × o que existe

| Marco | Onde | Estado na 1.4 |
|---|---|---|
| Deterministic Apply + rollback (0.9.2/1.0) | `packages/project-core/src/node/apply.ts` | preservado (testes `apply.test.ts`, `invertedRealm.test.ts`) |
| Mod Content Intelligence (1.1) | `apps/editor/server/catalog.ts` | preservado |
| Portable AI Exchange (1.2) | `blueprint*.ts`, `creationKit.ts`, `portablePackage.ts` | preservado; Creation Kit regenerado com as operações 1.4 |
| Adaptive Native Preview (Fast/Balanced/Detailed) | `bridge/.../Sampler.java` (`SampleMode`), `Viewport.tsx` | preservado. "FULL" do pedido = perfil **Detailed** (nome existente mantido; limites 32/64/128 e prazos 30/90/240 s inalterados) |
| Advanced Worldgen & Lossless Editing ("1.3.0" da branch) | `density.ts`, `surfaceRules.ts`, `carvers.ts`, `nativeWorldgen.ts`, `worldgenPatch.ts`, `WorldgenPanel.tsx` | incorporado e renumerado para **1.4.0** |
| **Desktop 1.3.0 / 1.3.1 (Tauri) e correções de runtime desktop** | — | **AUSENTE no Git.** Nenhuma ref, commit, árvore ou mensagem contém Tauri (`git log --all --grep tauri`, `git ls-tree -r` em todas as refs). Nenhum ZIP/patch desses marcos existe neste ambiente. |

### Artefatos ausentes (precisam vir de quem os tem)
- Código Tauri dos marcos desktop **1.3.0** e **1.3.1** (src-tauri, scripts de runtime, correções de "desktop runtime fixes").
- ZIPs/instaladores entregues nesses marcos.

Como nada disso estava disponível, a 1.4 **implementa a camada desktop do zero** em `desktop/` (Tauri 2 + Node embarcado; ver [DESKTOP.md](DESKTOP.md)). Se o código 1.3.x aparecer, compare principalmente: gestão do runtime Java/Minecraft, cache e indexação — a 1.4 não reimplementa instalação automática de Java/NeoForge (ver LIMITATIONS).

## Conflito de versão
- "1.3.0" foi usado por dois trabalhos diferentes (desktop, fora do Git; Advanced Worldgen, branch `elegant-brown`). A 1.4.0 unifica: `package.json` raiz/editor/project-core, `GENERATOR` dos manifests, MCP `serverInfo.version`, Tauri `version`.
- O changelog da branch fica como [CHANGELOG-1.3.0.md](../CHANGELOG-1.3.0.md) ("Advanced Worldgen, publicado na 1.4.0").
- Bridge continua **1.1.0** (protocolo 1): nenhum código Java de runtime mudou; o mesmo JAR serve 1.2–1.4.

## Regressões encontradas e corrigidas
1. **`npm install` quebrado na branch 1.3**: o editor exigia `@worldforge/project-core@1.2.0`, mas o pacote virou 1.3.0 → E404 no registry público. Dependências internas agora são `*` (workspace).
2. **"Abrir do workspace" quebrado desde a 1.1.0**: `GET /api/projects/<id>` serializava o `Buffer` com `JSON.stringify` (`{"type":"Buffer",…}`) e o editor recusava o arquivo. Corrigido em `workspaceApi.ts` (Buffer/texto enviados como estão); coberto pelo smoke E2E do desktop.
