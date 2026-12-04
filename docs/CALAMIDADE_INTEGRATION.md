# WorldForge Studio 1.2.0 — integração Calamidade 0.17.1

## Compatibilidade

- Minecraft Java 1.21.1, Java 21, NeoForge 21.1.267.
- Calamidade Awakening 0.17.1 Experimental, commit `c8499c4dfdd784b6b6eeae0ea5b66a3494dd1b8f`.
- RimuLib 1.3.0, instalada conforme os requisitos do motor.
- WorldForge 1.2.0 (Portable AI Exchange), projetos anteriores sem cenas continuam válidos.
- O motor permanece no repositório próprio. O WorldForge usa somente a API pública v1.

## Uso no editor

1. Abra o seu projeto WorldForge. Entre na aba **Calamidade**.
2. Crie uma cena com ID curto (letras minúsculas, números e underscore). Escolha a dimensão.
3. Configure efeitos, céu, névoa, luz, cratera opcional, evento dimensional, boss e modelo. As alterações usam o histórico e autosave existentes.
4. Clique em **Exportar addon (.jar)**. O JAR contém as classes de integração compiladas, um manifesto JSON de cenas e o worldgen exportado pelo projeto, incluindo NBTs autorizados e os recursos próprios referenciados.
5. Instale o JAR na pasta `mods` da instância de teste e no servidor (em multiplayer). Mantenha a mesma versão em ambos. Reinicie o jogo após alterações. Use apenas um JAR WorldForge Scenes por instância; substitua o anterior.
6. Entre na dimensão. Se o Bridge estiver conectado e detectar o addon e o motor correto, a aba oferece o Preview in Minecraft existente para dimensões do projeto. O teste do visual acontece no Minecraft.
7. Execute `/wfscene <id> play`. Quando habilitados, use `/wfscene <id> event` e `/wfscene <id> boss <entidade>`. As permissões de operador são exigidas. Os comandos só funcionam na dimensão configurada. Os efeitos podem depender de chunks carregados.

O perfil de céu é aplicado via SkyProfiles quando a dimensão é carregada. As cenas animadas são iniciadas explicitamente. Se usar a opção de cratera, a Terrain API modifica blocos no marcador de metade da duração; mantenha zero para cenas puramente visuais. Teste em mundo descartável. Para undo de crateras, consulte os comandos de terreno do Calamidade e suas condições de rollback.

## Mapeamento

| Campo | Implementação real |
|---|---|
| sky, skyTop, horizon, stars | SkyProfiles, SkyProfile, Backdrop, StarField |
| color, duration, radius | Effects.Definition (anéis, sem material adicional) |
| duração | Timeline com marcador `impact` na metade |
| light | Light.point, alcance igual ao raio |
| fog | Atmosphere.fog, densidade 0,45 |
| crater | TerrainEdit.carve e TerrainShape.crater |
| worldEvent | WorldEvents.Scope.DIMENSION |
| boss | Bosses.attach e transição de fase a 50% da vida |
| geometry, texture, modelMode | Model + SkyModel ou CinematicScene/CinematicObject |

## Blueprint e Creation Kit

O novo tipo é `calamidade_scene`. É aceito por criação, edição e remoção. O Creation Kit inclui o schema e defaults deste módulo.

```json
{
  "format": "worldforge-blueprint",
  "version": 1,
  "definitions": [
    {"kind":"dimension","id":"fiordes"},
    {"kind":"calamidade_scene","id":"aurora","values":{
      "dimension":"@dimension/fiordes","sky":true,"stars":1600,
      "color":7985407,"duration":140,"light":true,"fog":true
    }}
  ]
}
```

Os campos são parciais e os defaults completam a definição. As cores são RGB inteiros. O editor limita duração (4–2400 ticks), raio (2–32 blocos), cratera (0–8 blocos) e estrelas (0–6000). Há limite de 128 cenas e um céu por dimensão. Modelos precisam de ambos os campos `geometry` e `texture`, com IDs completos. Os modos são `sky` (objeto durante o efeito) ou `cinematic` (objeto na cena). O ZIP portátil pode conter os arquivos próprios `assets/<namespace>/geo/*.geo.json` e `assets/<namespace>/textures/*.png`, com manifesto e hashes. A origem e o hash da textura são verificados na exportação.

Use `examples/calamidade/aurora.blueprint.json` ou `examples/calamidade/fiordes.zip` (cristal original com modelo e textura). O segundo utiliza o namespace `atlas_relevos`.

## CLI

```sh
npm ci
npm run wf -- creation-kit --ns atlas_relevos --modules dimension,calamidade_scene --out kit-cal
npm run wf -- blueprint-import examples/calamidade/fiordes.zip --ns atlas_relevos --out exemplo-cal
npm run wf -- calamidade-addon exemplo-cal/worldforge.project.json --out Atlas-Fiordes-Calamidade.jar
```

O Minecraft Export antigo continua oferecendo datapack/resourcepack. Para cenas, use o exportador de addon; não é necessário instalar um segundo datapack idêntico ao que o JAR já contém. AI Context, Delta, MCP, journal e apply mantêm seu fluxo. Apply continua aplicando recursos do projeto, e o addon JAR é distribuído explicitamente.

## Implementação e limites

O exportador incorpora exclusivamente o bytecode fixo de `packages/calamidade/runtime/WorldForgeScenes.java`, compilado para Java 21. O projeto fornece dados ao runtime. Blueprints não inserem classes, scripts ou código executável. O editor e CLI compartilham `calamidadeAddon`; não precisam de Gradle para exportar. O NeoForge verifica a dependência exata do motor. O código Java pode ser recompilado com a API do Calamidade 0.17.1, Minecraft 1.21.1 Mojmap, NeoForge 21.1.267 e as dependências; execute depois `python packages/calamidade/runtime/embed.py <pasta de classes>`.

Esta integração oferece um fluxo executável para os módulos listados. O editor ainda não tem timeline gráfica multitrilha, edição avançada de materiais/shaders, câmera cinematográfica, animações de Blockbench, corpos celestes orbitais, múltiplos estados de céu e composição complexa de efeitos. As APIs Java completas continuam disponíveis para extensões manuais. O objeto de modelo tem posições/tamanho padrão; a importação preserva a geometria e textura. Catálogos incompletos exigem conferência de referências externas. O pacote foi testado no servidor real; renderização e desempenho no cliente gráfico precisam de validação visual.
