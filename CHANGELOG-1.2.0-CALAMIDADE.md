# WorldForge Studio 1.2.0 + Calamidade 0.17.1

- Aba Calamidade ativa com criação, edição, remoção e exportação de cenas.
- Runtime NeoForge Java 21 compilado contra Calamidade 0.17.1.
- JAR exportável contendo worldgen e cenas, incluindo assets próprios.
- Novo tipo declarativo `calamidade_scene` no Blueprint, Creation Kit, CLI e create_worldgen.
- IDs simbólicos de dimensão, validação e revisão de conflitos pelos mecanismos existentes.
- Exemplos importáveis com dimensão, céu, evento, boss, modelo de céu e modelo cinematográfico.
- Integração com histórico, autosave e acesso ao Preview in Minecraft após instalação do addon.
- Motor Calamidade mantido intacto. Suporte anterior de WorldForge preservado.

## Testes

Build de produção, typecheck e 103 testes automatizados aprovados. Importação, alteração de duração, autosave, reload e exportação de JAR no navegador headless confirmados. Servidor NeoForge 21.1.267 com os JARs reais do Calamidade e RimuLib iniciou, carregou dimensões e registrou comandos. Cinco operações retornaram sucesso (efeito, evento, boss, modelo cinematográfico e modelo no céu). Comando fora da dimensão retornou zero. A renderização do cliente ainda precisa de teste visual.
