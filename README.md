# Inverted Realm — Expansion V1 (WorldForge Studio 1.4.1 Package)

Pacote portátil e autocontido da **Expansão V1** da dimensão `respectcraft:inverted_realm` para revisão visual no **WorldForge Studio 1.4.1** (Windows desktop), antes de qualquer aplicação definitiva no repositório do RespectCraft.

## Conteúdo do pacote

- `workspace/projects/respectcraft_inverted_realm/` — **Projeto consolidado V1** pronto para abrir, inspecionar, comparar (`diff` contra a baseline de 17 arquivos) e rodar **Preview in Minecraft**. Inclui `worldforge.project.json`, `delta-base.json` e os 4 templates arquitetônicos em `assets/data/respectcraft/structure/*.nbt`.
- `workspace/projects/respectcraft_inverted_realm_baseline/` — **Baseline original (17 arquivos)** com as **5 propostas revisáveis independentes** em `proposals/` (para aprovar ou rejeitar categoria por categoria em *Worldgen › Propostas IA*).
- `workspace/catalogs/respectcraft.json` — Catálogo offline com os IDs reais do RespectCraft (`twisted_*`, `agua_viva`, `agua_viva_filhote`, `strawberry`).
- `patches/01-terrain-vertical.patch.json` … `05-structures.patch.json` — Patches incrementais `worldforge-patch` separados por categoria.
- `structures-nbt/data/respectcraft/structure/*.nbt` — Os 4 templates arquitetônicos reais (.nbt comprimidos para Minecraft 1.21.1):
  - `twisted_shrine.nbt` (9×10×9) — Santuário antigo de madeira retorcida, deepslate e altar de ametista/crying obsidian.
  - `amethyst_obelisk.nbt` (7×15×7) — Obelisco monolítico fraturado com coroa de cristal suspensa.
  - `floating_sanctuary_ruin.nbt` (11×11×11) — Pavilhão em ruínas para ilhas flutuantes de grande altitude.
  - `abyssal_crypt_ruin.nbt` (9×8×9) — Cripta subterrânea abobadada de deepslate, estantes retorcidas e crescimento de ametista.
- `exports/modified-only/` — Exportação seletiva (`modified-only`) contendo apenas os recursos novos/alterados + NBTs, preservando a baseline original intacta.
- `compact-context.json` e `change-summary.json` — Contexto compacto e resumo estruturado das 45 mudanças.

## Como abrir no WorldForge Studio 1.4.1 (Windows)

1. Extraia este ZIP em qualquer pasta do seu Windows (ex.: `C:\WorldForge-InvertedRealm-V1\`).
2. Abra o **WorldForge Studio 1.4.1**.
3. Vá em **Projeto › Workspace e instância…** e aponte a **Pasta persistente** para a subpasta `workspace` extraída (ou copie `workspace\projects\*` e `workspace\catalogs\respectcraft.json` para `%USERPROFILE%\WorldForge\workspace`).
4. Vá em **Projeto › Abrir do workspace…**:
   - Escolha **`RespectCraft — Inverted Realm (Expansion V1)`** para visualizar imediatamente a dimensão expandida completa (com baseline original preservada para diff/revert).
   - Ou escolha **`respectcraft_inverted_realm_baseline`** e abra **Worldgen › Propostas IA** para revisar, aprovar ou rejeitar cada uma das 5 categorias individualmente.
5. Para **Preview in Minecraft** com os blocos e água-vivas reais do RespectCraft:
   - Em **Projeto › Workspace e instância…**, aponte para sua instância NeoForge 1.21.1 contendo o JAR do RespectCraft, clique **Instalar Bridge nesta instância**, inicie o jogo pelo seu launcher e use **▶ Preview in Minecraft** (recomendado perfil `FAST` ou `BALANCED` inicialmente).

## Nota de compatibilidade com `InvertedRealm.java` (sem modificar o mod)

- Em `InvertedRealm.java` do RespectCraft, `ISLAND_FLOOR = 146` define o teto da busca de chão seguro na chegada (`groundTop` desce a partir de Y 146 até `level.getMinBuildHeight()`, que lê `-64` automaticamente).
- Nesta V1, o terreno principal permanece abaixo de **Y 138** e as ilhas flutuantes começam em **Y 152+**, mantendo **100% de compatibilidade** com o código Java atual do RespectCraft sem nenhuma modificação no mod.
- Se futuramente desejar picos de solo acima de Y 146 ou ilhas abaixo de Y 146, `ISLAND_FLOOR` em `InvertedRealm.java` precisará ser ajustado.

## Limitações de preview vs geração real

- **Preview aproximado do editor**: exibe corte/composição estimada; carvers, aquíferos localizados, estruturas NBT e blocos/entidades do RespectCraft aparecem apenas como placeholders/aproximações no editor.
- **Geração real autoritativa**: ocorre exclusivamente no Minecraft 1.21.1 + NeoForge 21.1 com o JAR real do RespectCraft via WorldForge Bridge 1.4.1.
