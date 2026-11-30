package dev.worldforge.bridge;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.mojang.serialization.JsonOps;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.RegistryOps;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.LevelHeightAccessor;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.ProtoChunk;
import net.minecraft.world.level.levelgen.DensityFunction;
import net.minecraft.world.level.levelgen.GenerationStep;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.RandomState;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.XoroshiroRandomSource;
import net.minecraft.world.level.levelgen.placement.PlacedFeature;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 0.8.2: Underground pelos codecs e geradores REAIS: formas de caverna distintas (density functions do editor avaliadas
 * com o NormalNoise do jogo), biomas subterrâneos por profundidade independentes da superfície, decoração efetiva de chão e
 * teto em chunks reais, aquífero sem inundação indiscriminada (contraste com o legado sem aquífero).
 */
class UndergroundTest {
    @Test
    void undergroundInRealChunks() throws Exception {
        JsonObject exp = StructuresTest.expect().getAsJsonObject("underground");
        WorldgenPresetsTest.withPack((worldgen, stems) -> {
            var biomes = worldgen.registryOrThrow(Registries.BIOME);
            NoiseBasedChunkGenerator gen = (NoiseBasedChunkGenerator) stems.get(ResourceLocation.parse("wf_presets:underground")).generator();
            var settings = gen.generatorSettings().value();
            assertTrue(settings.aquifersEnabled(), "aquífero não habilitado");
            RandomState rs = RandomState.create(settings, worldgen.lookupOrThrow(Registries.NOISE), 1337L);
            LevelHeightAccessor h = LevelHeightAccessor.create(settings.noiseSettings().minY(), settings.noiseSettings().height());
            int sea = exp.get("seaLevel").getAsInt();

            // 1) Formas: cada gerador isolado, decodificado pelo codec real e ligado aos NormalNoise do RandomState.
            var ops = RegistryOps.create(JsonOps.INSTANCE, worldgen);
            DensityFunction.Visitor wire = new DensityFunction.Visitor() {
                public DensityFunction apply(DensityFunction f) { return f; }
                public DensityFunction.NoiseHolder visitNoise(DensityFunction.NoiseHolder n) { return new DensityFunction.NoiseHolder(n.noiseData(), rs.getOrCreateNoise(n.noiseData().unwrapKey().orElseThrow())); }
            };
            Map<String, double[]> shape = new TreeMap<>();
            for (JsonElement e : exp.getAsJsonArray("generators")) {
                JsonObject g = e.getAsJsonObject();
                DensityFunction f = DensityFunction.DIRECT_CODEC.parse(ops, g.get("density")).getOrThrow().mapAll(wire);
                double fmin = 1e9, fmax = -1e9; int lo = Math.max(g.get("minY").getAsInt(), -40), air = 0, total = 0, vRuns = 0, vLen = 0, hRuns = 0, hLen = 0;
                for (int z = 0; z < 128; z += 16) {
                    boolean[][] a = new boolean[160][64];
                    for (int x = 0; x < 160; x++) for (int y = 0; y < 64; y++) { double v = f.compute(new DensityFunction.SinglePointContext(x, lo + y, z)); fmin = Math.min(fmin, v); fmax = Math.max(fmax, v); a[x][y] = v < 0; total++; if (a[x][y]) air++; }
                    for (int x = 0; x < 160; x++) for (int y = 0; y < 64; y++) if (a[x][y] && (y == 0 || !a[x][y - 1])) { vRuns++; int k = y; while (k < 64 && a[x][k]) k++; vLen += k - y; }
                    for (int y = 0; y < 64; y++) for (int x = 0; x < 160; x++) if (a[x][y] && (x == 0 || !a[x - 1][y])) { hRuns++; int k = x; while (k < 160 && a[k][y]) k++; hLen += k - x; }
                }
                double[] m = { (double) air / total, vRuns == 0 ? 0 : (double) vLen / vRuns, hRuns == 0 ? 0 : (double) hLen / hRuns };
                shape.put(g.get("shape").getAsString() + ":" + g.get("id").getAsString(), m);
                System.out.printf("[WorldForge] caverna %s/%s: ar %.3f, corrida vertical %.1f, horizontal %.1f (D %.2f..%.2f)%n", g.get("id").getAsString(), g.get("shape").getAsString(), m[0], m[1], m[2], fmin, fmax);
                
            }
            for (var en : shape.entrySet()) {
                assertTrue(en.getValue()[0] > 0.002, en.getKey() + ": gerador não abre cavernas");
                double[] m = en.getValue();
                if (en.getKey().startsWith("fissure")) assertTrue(m[1] > 2 * m[2], "fissura deveria ser alta e estreita: " + en.getKey());
                if (en.getKey().startsWith("tunnel")) assertTrue(m[2] > m[1], "túnel deveria ser horizontal: " + en.getKey());
                if (en.getKey().startsWith("cheese")) for (var o : shape.entrySet()) if (o.getKey().startsWith("spaghetti")) assertTrue(m[0] > o.getValue()[0], "cheese deveria abrir mais que espaguete");
            }

            // 2) Biomas subterrâneos: profundidade relativa ao terreno gerado; superfície intacta.
            Set<String> cave = new TreeSet<>();
            exp.getAsJsonArray("caveBiomes").forEach((b) -> cave.add(b.getAsString()));
            int deepOk = 0, deepN = 0, surfBad = 0; Set<String> deepSeen = new TreeSet<>(), surfSeen = new TreeSet<>();
            for (int i = 0; i < 12; i++) for (int j = 0; j < 12; j++) {
                int x = -1024 + i * 192, z = -1024 + j * 192;
                int top = gen.getBaseHeight(x, z, Heightmap.Types.OCEAN_FLOOR_WG, h, rs) - 1;
                String s = gen.getBiomeSource().getNoiseBiome(x >> 2, (Math.max(top, sea) + 2) >> 2, z >> 2, rs.sampler()).unwrapKey().orElseThrow().location().toString();
                surfSeen.add(s); if (cave.contains(s)) surfBad++;
                if (top - 60 > h.getMinBuildHeight() + 8) { deepN++; String d = gen.getBiomeSource().getNoiseBiome(x >> 2, (top - 60) >> 2, z >> 2, rs.sampler()).unwrapKey().orElseThrow().location().toString(); deepSeen.add(d); if (cave.contains(d)) deepOk++; }
            }
            System.out.printf("[WorldForge] biomas: superfície %s; profundo (%d/%d subterrâneos) %s%n", surfSeen, deepOk, deepN, deepSeen);
            assertEquals(0, surfBad, "bioma subterrâneo vazou para a superfície");
            assertTrue(deepN > 50 && deepOk == deepN, "bioma profundo não é subterrâneo");
            assertTrue(deepSeen.size() >= 2, "faixa subterrânea sem variação climática: " + deepSeen);

            // 3) Decoração + 4) aquífero em chunks reais.
            var placedReg = worldgen.registryOrThrow(Registries.PLACED_FEATURE);
            Map<String, Integer> got = new TreeMap<>();
            int caveAir = 0, caveWater = 0;
            for (int c = 0; c < 10; c++) {
                int cx = -40 + c * 9, cz = 13 - c * 7;
                Map<Long, ProtoChunk> cache = new HashMap<>();
                java.util.function.Function<ChunkPos, ProtoChunk> mk = (pos) -> WorldgenPresetsTest.chunk(worldgen, stems, biomes, "underground", pos, null);
                var level = WorldgenPresetsTest.FakeLevel.create(cache, mk, worldgen, 1337L);
                ProtoChunk center = WorldgenPresetsTest.FakeLevel.at(cache, mk, new ChunkPos(cx, cz));
                for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) WorldgenPresetsTest.FakeLevel.at(cache, mk, new ChunkPos(cx + dx, cz + dz));
                for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) {
                    int top = WorldgenPresetsTest.topSolid(center, center.getPos().getMinBlockX() + x, center.getPos().getMinBlockZ() + z);
                    for (int y = -50; y < Math.min(sea - 1, top - 8); y++) {
                        BlockState st = center.getBlockState(new BlockPos(center.getPos().getMinBlockX() + x, y, center.getPos().getMinBlockZ() + z));
                        if (st.isAir()) caveAir++; else if (st.is(Blocks.WATER)) caveWater++;
                    }
                }
                Map<Long, BlockState> before = new HashMap<>();
                for (ProtoChunk ch : cache.values()) for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) for (int y = -56; y <= sea; y++) {
                    BlockPos bp = new BlockPos(ch.getPos().getMinBlockX() + x, y, ch.getPos().getMinBlockZ() + z); before.put(bp.asLong(), ch.getBlockState(bp)); }
                int idx = 0;
                for (JsonElement e : exp.getAsJsonArray("features")) {
                    JsonObject fo = e.getAsJsonObject();
                    PlacedFeature pf = placedReg.get(ResourceLocation.parse(fo.get("id").getAsString()));
                    assertNotNull(pf, "placed_feature não carregou: " + fo.get("id"));
                    var biome = biomes.getHolderOrThrow(ResourceKey.create(Registries.BIOME, ResourceLocation.parse(fo.get("biome").getAsString())));
                    int step = switch (fo.get("step").getAsString()) { case "local_modifications" -> GenerationStep.Decoration.LOCAL_MODIFICATIONS.ordinal(); case "underground_decoration" -> GenerationStep.Decoration.UNDERGROUND_DECORATION.ordinal(); default -> GenerationStep.Decoration.VEGETAL_DECORATION.ordinal(); };
                    boolean inBiome = biome.value().getGenerationSettings().features().get(step).stream().anyMatch((x) -> x.unwrapKey().orElseThrow().location().toString().equals(fo.get("id").getAsString()));
                    assertTrue(inBiome, fo.get("id") + " fora da etapa " + fo.get("step") + " do bioma");
                    WorldgenRandom rnd = new WorldgenRandom(new XoroshiroRandomSource(1337L));
                    rnd.setFeatureSeed(rnd.setDecorationSeed(1337L, center.getPos().getMinBlockX(), center.getPos().getMinBlockZ()), idx++, step);
                    pf.placeWithBiomeCheck(level, gen, rnd, new BlockPos(center.getPos().getMinBlockX(), 0, center.getPos().getMinBlockZ()));
                }
                for (var en : before.entrySet()) {
                    BlockPos bp = BlockPos.of(en.getKey());
                    BlockState now = cache.get(ChunkPos.asLong(bp.getX() >> 4, bp.getZ() >> 4)).getBlockState(bp);
                    if (now != en.getValue()) got.merge(now.getBlock().builtInRegistryHolder().key().location().getPath(), 1, Integer::sum);
                }
            }
            int floor = got.getOrDefault("moss_block", 0) + got.getOrDefault("dripstone_block", 0) + got.getOrDefault("calcite", 0);
            int ceiling = got.getOrDefault("cave_vines", 0) + got.getOrDefault("cave_vines_plant", 0) + got.getOrDefault("hanging_roots", 0);
            int walls = got.getOrDefault("glow_lichen", 0);
            System.out.printf("[WorldForge] decoração: chão %d, teto %d, paredes %d → %s%n", floor, ceiling, walls, got);
            assertTrue(floor > 0, "decoração de chão não gerada: " + got);
            assertTrue(ceiling > 0, "decoração de teto não gerada: " + got);

            // Legado (continents: cavernas antigas, sem aquífero): toda caverna abaixo do nível do mar vira água.
            int legAir = 0, legWater = 0;
            for (int c = 0; c < 6; c++) {
                ProtoChunk ch = WorldgenPresetsTest.chunk(worldgen, stems, biomes, "continents", new ChunkPos(-30 + c * 11, 7 - c * 5), null);
                for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) {
                    int top = WorldgenPresetsTest.topSolid(ch, ch.getPos().getMinBlockX() + x, ch.getPos().getMinBlockZ() + z);
                    for (int y = -50; y < Math.min(sea - 1, top - 8); y++) { BlockState st = ch.getBlockState(new BlockPos(ch.getPos().getMinBlockX() + x, y, ch.getPos().getMinBlockZ() + z)); if (st.isAir()) legAir++; else if (st.is(Blocks.WATER)) legWater++; }
                }
            }
            System.out.printf("[WorldForge] aquífero: cavernas %d ar / %d água; legado sem aquífero %d ar / %d água%n", caveAir, caveWater, legAir, legWater);
            assertTrue(caveAir > 1000, "cavernas abaixo do nível do mar alagadas por inteiro (aquífero sem efeito)");
            assertTrue((double) caveWater / Math.max(1, caveAir + caveWater) < 0.6, "inundação indiscriminada");
            assertTrue(legWater > 0 && legAir == 0, "contraste do legado mudou (worldgen antigo alterado?)");
        });
    }
}
