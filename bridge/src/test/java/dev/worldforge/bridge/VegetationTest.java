package dev.worldforge.bridge;

import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.ProtoChunk;
import net.minecraft.world.level.levelgen.GenerationStep;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.XoroshiroRandomSource;
import net.minecraft.world.level.levelgen.placement.PlacedFeature;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 0.6.2: vegetação do pack de presets (scripts/preset-packs.ts) pelos codecs reais: features carregam, entram em
 * VEGETAL_DECORATION do bioma mist (sem perder as existentes), modifier global carrega, e as placed_features geram
 * árvore/flores/cogumelo gigante em chunks REAIS do bioma — e nada fora dele.
 */
class VegetationTest {
    static final List<String> MINE = List.of("wf_presets:veg_wftree", "wf_presets:veg_wfflowers", "wf_presets:veg_wfshroom");
    static final Map<Block, String> EXPECT = Map.of(Blocks.BIRCH_LOG, "tronco", Blocks.AZALEA_LEAVES, "folhagem", Blocks.CORNFLOWER, "flor", Blocks.LILY_OF_THE_VALLEY, "flor",
            Blocks.RED_MUSHROOM_BLOCK, "chapéu", Blocks.MUSHROOM_STEM, "caule");

    @Test
    void vegetationInRealChunks() throws Exception {
        WorldgenPresetsTest.withPack((worldgen, stems) -> {
            var biomes = worldgen.registryOrThrow(Registries.BIOME);
            var modifiers = worldgen.registryOrThrow(net.neoforged.neoforge.registries.NeoForgeRegistries.Keys.BIOME_MODIFIERS);
            assertTrue(modifiers.containsKey(ResourceLocation.parse("wf_presets:veg_wfsea")), "biome modifier global não carregou");
            assertTrue(worldgen.registryOrThrow(Registries.PLACED_FEATURE).containsKey(ResourceLocation.parse("wf_presets:veg_wfsea")), "seagrass não carregou");
            var mist = biomes.getHolderOrThrow(ResourceKey.create(Registries.BIOME, ResourceLocation.parse("wf_presets:mist")));
            Set<String> inStep = new TreeSet<>();
            mist.value().getGenerationSettings().features().get(GenerationStep.Decoration.VEGETAL_DECORATION.ordinal()).forEach((h) -> inStep.add(h.unwrapKey().orElseThrow().location().toString()));
            assertTrue(inStep.containsAll(MINE) && inStep.contains("minecraft:flower_default"), "VEGETAL_DECORATION do bioma: " + inStep);
            var placedReg = worldgen.registryOrThrow(Registries.PLACED_FEATURE);
            List<PlacedFeature> feats = MINE.stream().map((id) -> placedReg.get(ResourceLocation.parse(id))).toList();

            NoiseBasedChunkGenerator gen = (NoiseBasedChunkGenerator) stems.get(ResourceLocation.parse("wf_presets:continents")).generator();
            int mistChunks = 0, otherChunks = 0, otherChanged = 0;
            Map<String, Integer> got = new TreeMap<>();
            for (int cx = -48; cx < 48 && (mistChunks < 6 || otherChunks < 4); cx += 6) for (int cz = -48; cz < 48 && (mistChunks < 6 || otherChunks < 4); cz += 6) {
                Map<Long, ProtoChunk> cache = new HashMap<>();
                java.util.function.Function<ChunkPos, ProtoChunk> mk = (pos) -> WorldgenPresetsTest.chunk(worldgen, stems, biomes, "continents", pos, null);
                var level = WorldgenPresetsTest.FakeLevel.create(cache, mk, worldgen, 1337L);
                ProtoChunk center = WorldgenPresetsTest.FakeLevel.at(cache, mk, new ChunkPos(cx, cz));
                int mistPts = 0;
                for (int[] o : new int[][]{{0, 0}, {15, 0}, {0, 15}, {15, 15}, {8, 8}})
                    if (level.getBiome(new BlockPos(center.getPos().getMinBlockX() + o[0], 64, center.getPos().getMinBlockZ() + o[1])).is(mist.unwrapKey().orElseThrow())) mistPts++;
                boolean isMist = mistPts == 5, isOther = mistPts == 0;
                if (!(isMist && mistChunks < 6) && !(isOther && otherChunks < 4)) continue;
                for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) WorldgenPresetsTest.FakeLevel.at(cache, mk, new ChunkPos(cx + dx, cz + dz));
                Map<Long, BlockState> before = new HashMap<>();
                for (ProtoChunk ch : cache.values()) for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) for (int y = 40; y <= 200; y++) {
                    BlockPos bp = new BlockPos(ch.getPos().getMinBlockX() + x, y, ch.getPos().getMinBlockZ() + z); before.put(bp.asLong(), ch.getBlockState(bp)); }
                for (int i = 0; i < feats.size(); i++) {
                    WorldgenRandom rnd = new WorldgenRandom(new XoroshiroRandomSource(1337L));
                    rnd.setFeatureSeed(rnd.setDecorationSeed(1337L, center.getPos().getMinBlockX(), center.getPos().getMinBlockZ()), i, GenerationStep.Decoration.VEGETAL_DECORATION.ordinal());
                    feats.get(i).placeWithBiomeCheck(level, gen, rnd, new BlockPos(center.getPos().getMinBlockX(), 0, center.getPos().getMinBlockZ()));
                }
                for (var e : before.entrySet()) {
                    BlockPos bp = BlockPos.of(e.getKey());
                    BlockState now = cache.get(ChunkPos.asLong(bp.getX() >> 4, bp.getZ() >> 4)).getBlockState(bp);
                    if (now == e.getValue()) continue;
                    if (isOther) { otherChanged++; continue; }
                    String what = EXPECT.get(now.getBlock());
                    if (what != null) got.merge(now.getBlock().builtInRegistryHolder().key().location().getPath(), 1, Integer::sum);
                }
                if (isMist) mistChunks++; else otherChunks++;
            }
            System.out.printf("[WorldForge] vegetação: %d chunks mist → %s; %d chunks fora → %d blocos alterados; VEGETAL_DECORATION %s%n", mistChunks, got, otherChunks, otherChanged, inStep);
            assertTrue(mistChunks >= 3 && otherChunks >= 2, "amostra insuficiente de biomas");
            for (String b : List.of("birch_log", "azalea_leaves", "red_mushroom_block", "mushroom_stem")) assertTrue(got.getOrDefault(b, 0) > 0, "não gerou " + b + ": " + got);
            assertTrue(got.getOrDefault("cornflower", 0) + got.getOrDefault("lily_of_the_valley", 0) > 0, "flores não geradas: " + got);
            assertEquals(0, otherChanged, "vegetação fora do bioma associado");
        });
    }
}
