package dev.worldforge.bridge;

import net.minecraft.core.LayeredRegistryAccess;
import net.minecraft.core.RegistryAccess;
import net.minecraft.core.registries.Registries;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.RegistryDataLoader;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.RegistryLayer;
import net.minecraft.server.packs.PackLocationInfo;
import net.minecraft.server.packs.PackType;
import net.minecraft.server.packs.PathPackResources;
import net.minecraft.server.packs.repository.PackSource;
import net.minecraft.server.packs.repository.ServerPacksSource;
import net.minecraft.server.packs.resources.MultiPackResourceManager;
import net.minecraft.world.level.LevelHeightAccessor;
import net.minecraft.world.level.NoiseColumn;
import net.minecraft.world.level.dimension.LevelStem;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.RandomState;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * 1.4 — aceitação nativa do Inverted Realm: o datapack importado sem perdas e o mesmo após o patch semântico
 * component.shift (dy = -15) passam pelos codecs reais e pelo NoiseBasedChunkGenerator do 1.21.1.
 * Esperado: solo (Y < 128) idêntico coluna a coluna; faixa de ilhas existente nos dois e deslocada para baixo.
 * Fixture: node --import tsx scripts/ir-native-fixture.ts (gera bridge/build/wf-ir/{original,shifted}).
 */
class InvertedRealmNativeTest {
    record Scan(boolean[][] ground, int islandMin, int islandMax, int islandBlocks) {}

    static Scan scan(Path pack) throws Exception {
        PathPackResources wf = new PathPackResources(new PackLocationInfo("wf_ir", Component.literal("wf_ir"), PackSource.WORLD, Optional.empty()), pack);
        try (MultiPackResourceManager rm = new MultiPackResourceManager(PackType.SERVER_DATA, List.of(ServerPacksSource.createVanillaPackSource(), wf))) {
            LayeredRegistryAccess<RegistryLayer> layers = RegistryLayer.createRegistryAccess();
            RegistryAccess.Frozen worldgen = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.WORLDGEN), RegistryDataLoader.WORLDGEN_REGISTRIES);
            layers = layers.replaceFrom(RegistryLayer.WORLDGEN, worldgen);
            RegistryAccess.Frozen dims = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.DIMENSIONS), RegistryDataLoader.DIMENSION_REGISTRIES);
            LevelStem stem = dims.registryOrThrow(Registries.LEVEL_STEM).get(ResourceLocation.parse("respectcraft:inverted_realm"));
            assertNotNull(stem, "dimensão respectcraft:inverted_realm não carregou");
            NoiseBasedChunkGenerator gen = assertInstanceOf(NoiseBasedChunkGenerator.class, stem.generator());
            var s = gen.generatorSettings().value();
            RandomState rs = RandomState.create(s, worldgen.lookupOrThrow(Registries.NOISE), 1337L);
            int minY = s.noiseSettings().minY(), height = s.noiseSettings().height();
            LevelHeightAccessor h = LevelHeightAccessor.create(minY, height);
            int n = 24, step = 24, lo = Integer.MAX_VALUE, hi = Integer.MIN_VALUE, blocks = 0;
            boolean[][] ground = new boolean[n * n][128 - minY];
            for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) {
                NoiseColumn col = gen.getBaseColumn(-288 + i * step, -288 + j * step, h, rs);
                for (int y = minY; y < minY + height; y++) {
                    boolean solid = !col.getBlock(y).isAir() && col.getBlock(y).getFluidState().isEmpty();
                    if (y < 128) ground[j * n + i][y - minY] = solid;
                    else if (y >= 133 && solid) { lo = Math.min(lo, y); hi = Math.max(hi, y); blocks++; }
                }
            }
            return new Scan(ground, lo, hi, blocks);
        }
    }

    @Test
    void islandBandShiftsWhileGroundStaysIdentical() throws Exception {
        Path base = Path.of(System.getProperty("wf.ir", "build/wf-ir"));
        assumeTrue(Files.isDirectory(base.resolve("original/data")) && Files.isDirectory(base.resolve("shifted/data")), "fixture ausente: node --import tsx scripts/ir-native-fixture.ts");
        Scan a = scan(base.resolve("original")), b = scan(base.resolve("shifted"));
        System.out.printf("[WorldForge] Inverted Realm nativo: ilhas original Y %d..%d (%d blocos) | após shift Y %d..%d (%d blocos)%n", a.islandMin, a.islandMax, a.islandBlocks, b.islandMin, b.islandMax, b.islandBlocks);
        for (int c = 0; c < a.ground.length; c++) assertArrayEquals(a.ground[c], b.ground[c], "solo mudou na coluna " + c);
        assertTrue(a.islandBlocks > 0 && b.islandBlocks > 0, "faixa de ilhas vazia");
        assertTrue(a.islandMax <= 236 && b.islandMax <= 221, "ilhas fora da faixa: " + a.islandMax + " / " + b.islandMax);
        assertTrue(b.islandMax < a.islandMax, "faixa não desceu");
    }

    /** Os 6 patches de exemplo (frequência, densidade, shift, spawn, bioma novo + checkerboard, masmorra jigsaw) passam pelos codecs reais. */
    @Test
    void allExamplePatchesLoadInRealCodecs() throws Exception {
        Path pack = Path.of(System.getProperty("wf.ir", "build/wf-ir")).resolve("allpatches");
        assumeTrue(Files.isDirectory(pack.resolve("data")), "fixture ausente: node --import tsx scripts/ir-native-fixture.ts");
        PathPackResources wf = new PathPackResources(new PackLocationInfo("wf_ir_all", Component.literal("wf_ir_all"), PackSource.WORLD, Optional.empty()), pack);
        try (MultiPackResourceManager rm = new MultiPackResourceManager(PackType.SERVER_DATA, List.of(ServerPacksSource.createVanillaPackSource(), wf))) {
            LayeredRegistryAccess<RegistryLayer> layers = RegistryLayer.createRegistryAccess();
            RegistryAccess.Frozen worldgen = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.WORLDGEN), RegistryDataLoader.WORLDGEN_REGISTRIES);
            layers = layers.replaceFrom(RegistryLayer.WORLDGEN, worldgen);
            RegistryAccess.Frozen dims = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.DIMENSIONS), RegistryDataLoader.DIMENSION_REGISTRIES);
            assertNotNull(worldgen.registryOrThrow(Registries.BIOME).get(ResourceLocation.parse("respectcraft:crystal_wilds")));
            var dungeon = worldgen.registryOrThrow(Registries.STRUCTURE).get(ResourceLocation.parse("respectcraft:rare_dungeon"));
            assertNotNull(dungeon, "structure rare_dungeon");
            assertNotNull(worldgen.registryOrThrow(Registries.STRUCTURE_SET).get(ResourceLocation.parse("respectcraft:rare_dungeon")));
            LevelStem stem = dims.registryOrThrow(Registries.LEVEL_STEM).get(ResourceLocation.parse("respectcraft:inverted_realm"));
            assertEquals(2, stem.generator().getBiomeSource().possibleBiomes().size(), "checkerboard com 2 biomas");
            System.out.println("[WorldForge] 6 patches do Inverted Realm carregados pelos codecs reais (bioma, dimensão, structure, structure_set)");
        }
    }
}
