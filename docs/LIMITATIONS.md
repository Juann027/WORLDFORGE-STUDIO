# Limitações reais (0.1)

- **Preview aproximado ≠ nativo.** O preview local usa a mesma fórmula de densidade e a mesma estrutura do `NormalNoise` (duas Perlin, fatores por oitava), mas um Perlin próprio: as formas das ilhas diferem do jogo. A distribuição foi calibrada (fator 1.06): terra ≈ 22% no preview × ≈ 22% nativo (limiar 0.25, 3 seeds, área 4096²). Comparação real: amostra nativa pelo Bridge.
- **Seed:** 1.21.1 usa a seed do mundo; a seed do projeto serve ao preview e é a recomendada ao criar o mundo de teste.
- **Sem hot reload.** Mudou o worldgen → reexportar e criar mundo novo (`wf-*`). Chunks existentes não são regenerados. Dimensões de datapack disparam o aviso de "configurações experimentais" ao criar o mundo.
- **Amostra nativa** usa a coluna base do gerador (sem surface rules) exceto em chunks já carregados; altura = terreno de ruído, sem features (árvores etc.). Custo medido (gerador real, 1 thread): overworld ≈ 2,9–3,5 ms/coluna, ilhas ≈ 1,5 ms; escala ~linear com `samplerThreads`. Corte de altura do varrimento (2,3× nas ilhas) não foi ativado: não garante exatidão com terreno flutuante.
- **Validado aqui:** datapack exportado carrega pelo `RegistryDataLoader` real do 1.21.1 (vanilla + pack) e o gerador nativo produz ilhas (teste JUnit com FML). HTTP do Bridge testado (token, origem, limites, rotas). **Não executado aqui:** cliente/servidor Minecraft completo com o editor conectado (o servidor dedicado exige aceitar o EULA, decisão do usuário) — o fluxo editor↔Bridge ao vivo precisa ser conferido na sua máquina.
- Apenas o preset `ocean_islands`. Ores, Structures, Vegetation, Mob Spawns, Atmosphere e Events: só navegação/reserva no formato. Biomas: escolha de IDs existentes.
- Importação: PNG/JSON/ZIP/JAR como dados; NBT/SCHEM/BBMODEL apenas indexados. Texturas > 256 KiB não são guardadas. JSON de JARs fica só indexado (não editável).
- Calamidade: adaptadores reservados e detecção de dependência; nenhuma integração executável.
- Não é compatível com geradores customizados arbitrários: o merge preserva campos desconhecidos, mas o preview só entende o preset.
