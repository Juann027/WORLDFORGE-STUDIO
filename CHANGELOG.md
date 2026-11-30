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
