# Roadmap

## Entregue na 1.3
Importação sem perdas com baseline, composição modular, density functions, surface rules, carvers, biomas completos, patches incrementais por IA/MCP, export seletivo, caso Inverted Realm.

## Próximos passos
1. **Preview autoritativo no editor**: Bridge `/v1/sample` com corte vertical (hoje só amostra de altura/blocos de superfície) para comparar com o corte aproximado.
2. **Blueprint para dimensões importadas**: traduzir operações de Blueprint em `worldforge-patch`.
3. **Grafo visual com nós arrastáveis** para density functions (hoje árvore editável).
4. **Editor de árvores** (trunk/foliage placers, decorators) — hoje referenciados por ID e editáveis só em JSON.
5. **Diff estrutural no export `mod`** preservando a formatação original também de arquivos modificados.
6. **Instalador desktop real** (empacotamento Node + editor); hoje scripts `.bat` e atalho.
7. Validação no cliente gráfico do preview e do Bridge 1.1 neste fluxo (Gradle indisponível no ambiente de desenvolvimento).
