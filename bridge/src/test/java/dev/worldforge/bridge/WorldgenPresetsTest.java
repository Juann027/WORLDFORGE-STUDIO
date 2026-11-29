package dev.worldforge.bridge;

import net.minecraft.core.LayeredRegistryAccess;
import net.minecraft.core.Registry;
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
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.dimension.LevelStem;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.RandomState;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.StructureManager;
import net.minecraft.world.level.biome.BiomeManager;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.ProtoChunk;
import net.minecraft.world.level.chunk.UpgradeData;
import net.minecraft.world.level.levelgen.WorldGenerationContext;
import net.minecraft.world.level.levelgen.blending.Blender;
import net.minecraft.world.level.levelgen.structure.StructureStart;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Predicate;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 0.4: carrega o datapack com TODOS os presets (scripts/preset-packs.ts) pelos codecs reais do 1.21.1 e gera colunas
 * nativas em cada dimensão. Pulado se o pack não foi gerado (-Pwf.packs=<dir>).
 */
class WorldgenPresetsTest {
    /** StructureManager vazio: o teste gera chunks isolados, sem estruturas. */
    static final class NoStructures extends StructureManager {
        NoStructures() { super(null, null, null); }
        @Override public List<StructureStart> startsForStructure(ChunkPos pos, Predicate<net.minecraft.world.level.levelgen.structure.Structure> p) { return List.of(); }
    }

    /**
     * 0.4.1: gera chunks REAIS (ruído + surface rules do datapack) e confere blocos em várias profundidades: estrato absoluto,
     * camada relativa que acompanha o relevo, camada desligada ausente, topo relativo com cavernas, e ar/cavernas intactos.
     */
    @Test
    void materialLayersInRealChunks() throws Exception {
        withPack((worldgen, stems) -> {
            Registry<Biome> biomes = worldgen.registryOrThrow(Registries.BIOME);
            // Ilhas: terracotta Y 20..30 (absoluta) precede clay 4..6 abaixo do topo (relativa); diamond desligada.
            int strata = 0, clay = 0, stone = 0, landCols = 0, cliff = 0;
            for (int cx = -8; cx < 8; cx += 2) for (int cz = -8; cz < 8; cz += 2) {
                ProtoChunk ch = chunk(worldgen, stems, biomes, "ocean_islands", new ChunkPos(cx, cz), null);
                for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) {
                    int top = topSolid(ch, x, z);
                    for (int y = ch.getMinBuildHeight(); y <= top; y++) {
                        Block b = ch.getBlockState(new BlockPos(x, y, z)).getBlock();
                        assertNotSame(Blocks.DIAMOND_BLOCK, b, "camada desligada apareceu");
                        int d = top - y;
                        if (b == Blocks.AIR || b == Blocks.WATER || y <= ch.getMinBuildHeight() + 5) continue;
                        if (y >= 20 && y <= 30 && d > 3) { assertSame(Blocks.TERRACOTTA, b, "estrato em y=" + y); strata++; }
                        else if (top >= 65 && d >= 4 && d <= 6 && (y < 20 || y > 30)) { assertSame(Blocks.CLAY, b, "relativa d=" + d + " top=" + top); clay++; }
                        else if (d > 6 && (y < 20 || y > 30)) { assertSame(Blocks.STONE, b, "fallback default_block em y=" + y); stone++; }
                    }
                    if (top >= 65) landCols++;
                }
            }
            System.out.printf("[WorldForge] camadas ilhas: terracotta %d, clay %d, stone %d, colunas de terra %d%n", strata, clay, stone, landCols);
            assertTrue(strata > 1000 && clay > 100 && landCols > 20, "camadas não verificadas o suficiente");
            // Montanhas: andesite só em encostas íngremes (condição vanilla steep).
            int tops = 0;
            for (int cx = -16; cx < 16; cx += 4) for (int cz = -16; cz < 16; cz += 4) {
                ProtoChunk ch = chunk(worldgen, stems, biomes, "mountains", new ChunkPos(cx, cz), null);
                for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) { int top = topSolid(ch, x, z); if (top < 64) continue; tops++; if (ch.getBlockState(new BlockPos(x, top, z)).is(Blocks.ANDESITE)) cliff++; }
            }
            System.out.printf("[WorldForge] steep: andesite em %d/%d topos%n", cliff, tops);
            assertTrue(cliff > 0 && cliff < tops / 2, "condição steep: " + cliff + "/" + tops);

            // Continentes (cavernas): topo relativo moss_block, estrato tuff -20..-10; surface rules não preenchem ar.
            // 0.4.2: duna só em deserto (AND bioma) com mistura sand/red_sand; tuff só onde o ruído ≥ 0 (resto deepslate).
            int moss = 0, landTop = 0, tuff = 0, deepNoTuff = 0, air = 0, sand = 0, redSand = 0;
            for (int cx = -40; cx < 40; cx += 8) for (int cz = -40; cz < 40; cz += 8) {
                Set<Long> airBefore = new java.util.HashSet<>();
                ProtoChunk ch = chunk(worldgen, stems, biomes, "continents", new ChunkPos(cx, cz), airBefore);
                for (long pos : airBefore) {
                    BlockState st = ch.getBlockState(BlockPos.of(pos));
                    // Exceção vanilla: icebergs do frozen_ocean (SurfaceSystem.frozenOceanExtension), não surface rules do WorldForge.
                    if (st.is(Blocks.PACKED_ICE) || st.is(Blocks.SNOW_BLOCK) || st.is(Blocks.BLUE_ICE)) continue;
                    assertTrue(st.isAir(), "surface rule preencheu ar em " + BlockPos.of(pos) + ": " + st); air++;
                }
                for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) {
                    int top = topSolid(ch, x, z);
                    BlockPos tp = new BlockPos(ch.getPos().getMinBlockX() + x, top, ch.getPos().getMinBlockZ() + z);
                    Block tb = ch.getBlockState(tp).getBlock();
                    boolean desert = new BiomeManager(ch, 1337L).getBiome(tp).is(ResourceLocation.parse("minecraft:desert"));
                    if (top >= 66 && desert) { assertTrue(tb == Blocks.SAND || tb == Blocks.RED_SAND, "duna em deserto: " + tb); if (tb == Blocks.SAND) sand++; else redSand++; }
                    else if (top >= 66) { landTop++; if (tb == Blocks.MOSS_BLOCK) moss++; assertNotSame(Blocks.RED_SAND, tb, "mistura fora do bioma"); }
                    for (int y = -20; y <= -10; y++) { BlockState st = ch.getBlockState(new BlockPos(x, y, z)); if (!st.isAir() && st.getFluidState().isEmpty() && top - y > 3) {
                        assertTrue(st.is(Blocks.TUFF) || st.is(Blocks.DEEPSLATE), "estrato profundo y=" + y + ": " + st); if (st.is(Blocks.TUFF)) tuff++; else deepNoTuff++; } }
                }
            }
            System.out.printf("[WorldForge] camadas continentes: moss %d/%d topos de terra, deserto sand %d/red_sand %d, tuff %d × deepslate %d, ar preservado %d%n", moss, landTop, sand, redSand, tuff, deepNoTuff, air);
            assertTrue(landTop > 50 && moss >= landTop * 0.9, "topo relativo não acompanhou o relevo");
            assertTrue(sand > 20 && redSand > 20, "mistura por ruído sem os dois materiais");
            assertTrue(tuff > 1000 && deepNoTuff > 1000 && air > 1000, "condição de ruído não dividiu o estrato");
        });
    }

    static int topSolid(ProtoChunk ch, int x, int z) {
        for (int y = ch.getMaxBuildHeight() - 1; y >= ch.getMinBuildHeight(); y--) {
            BlockState st = ch.getBlockState(new BlockPos(x, y, z));
            if (!st.isAir() && st.getFluidState().isEmpty()) return y;
        }
        return ch.getMinBuildHeight();
    }

    /** Ruído + surface rules num ProtoChunk isolado (mesmo pipeline do jogo, sem features). Registra o ar pós-ruído. */
    static ProtoChunk chunk(RegistryAccess.Frozen worldgen, Registry<LevelStem> stems, Registry<Biome> biomes, String dim, ChunkPos pos, Set<Long> airOut) {
        NoiseBasedChunkGenerator gen = (NoiseBasedChunkGenerator) stems.get(ResourceLocation.parse("wf_presets:" + dim)).generator();
        var settings = gen.generatorSettings().value();
        RandomState rs = RandomState.create(settings, worldgen.lookupOrThrow(Registries.NOISE), 1337L);
        LevelHeightAccessor h = LevelHeightAccessor.create(settings.noiseSettings().minY(), settings.noiseSettings().height());
        ProtoChunk ch = new ProtoChunk(pos, UpgradeData.EMPTY, h, biomes, null);
        StructureManager sm = new NoStructures();
        gen.createBiomes(rs, Blender.empty(), sm, ch).join();
        ch.setPersistedStatus(net.minecraft.world.level.chunk.status.ChunkStatus.BIOMES);
        gen.fillFromNoise(Blender.empty(), rs, sm, ch).join();
        ch.setPersistedStatus(net.minecraft.world.level.chunk.status.ChunkStatus.NOISE);
        if (airOut != null) for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) for (int y = h.getMinBuildHeight(); y < 70; y++) {
            BlockPos p = new BlockPos(pos.getMinBlockX() + x, y, pos.getMinBlockZ() + z);
            if (ch.getBlockState(p).isAir()) airOut.add(p.asLong());
        }
        gen.buildSurface(ch, new WorldGenerationContext(gen, h), rs, sm, new BiomeManager(ch, 1337L), biomes, Blender.empty());
        return ch;
    }

    interface PackBody { void run(RegistryAccess.Frozen worldgen, Registry<LevelStem> stems) throws Exception; }

    static void withPack(PackBody body) throws Exception {
        Path pack = Path.of(System.getProperty("wf.packs"));
        Assumptions.assumeTrue(Files.isDirectory(pack.resolve("data")), "pack de presets ausente: npx tsx scripts/preset-packs.ts");
        PathPackResources wf = new PathPackResources(new PackLocationInfo("worldforge", Component.literal("worldforge"), PackSource.WORLD, Optional.empty()), pack);
        try (MultiPackResourceManager rm = new MultiPackResourceManager(PackType.SERVER_DATA, List.of(ServerPacksSource.createVanillaPackSource(), wf))) {
            LayeredRegistryAccess<RegistryLayer> layers = RegistryLayer.createRegistryAccess();
            RegistryAccess.Frozen worldgen = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.WORLDGEN), RegistryDataLoader.WORLDGEN_REGISTRIES);
            layers = layers.replaceFrom(RegistryLayer.WORLDGEN, worldgen);
            RegistryAccess.Frozen dims = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.DIMENSIONS), RegistryDataLoader.DIMENSION_REGISTRIES);
            body.run(worldgen, dims.registryOrThrow(Registries.LEVEL_STEM));
        }
    }

    @Test
    void allPresetsLoadAndGenerate() throws Exception {
        Path pack = Path.of(System.getProperty("wf.packs"));
        Assumptions.assumeTrue(Files.isDirectory(pack.resolve("data")), "pack de presets ausente: npx tsx scripts/preset-packs.ts");
        PathPackResources wf = new PathPackResources(new PackLocationInfo("worldforge", Component.literal("worldforge"), PackSource.WORLD, Optional.empty()), pack);
        try (MultiPackResourceManager rm = new MultiPackResourceManager(PackType.SERVER_DATA, List.of(ServerPacksSource.createVanillaPackSource(), wf))) {
            LayeredRegistryAccess<RegistryLayer> layers = RegistryLayer.createRegistryAccess();
            RegistryAccess.Frozen worldgen = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.WORLDGEN), RegistryDataLoader.WORLDGEN_REGISTRIES);
            layers = layers.replaceFrom(RegistryLayer.WORLDGEN, worldgen);
            RegistryAccess.Frozen dims = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.DIMENSIONS), RegistryDataLoader.DIMENSION_REGISTRIES);

            Registry<Biome> biomes = worldgen.registryOrThrow(Registries.BIOME);
            assertTrue(biomes.containsKey(ResourceLocation.parse("wf_presets:mist")), "bioma do projeto não carregou");
            Registry<LevelStem> stems = dims.registryOrThrow(Registries.LEVEL_STEM);
            int checked = 0;
            for (ResourceLocation id : new TreeSet<>(stems.keySet())) {
                if (id.getNamespace().equals("minecraft")) continue;
                NoiseBasedChunkGenerator gen = assertInstanceOf(NoiseBasedChunkGenerator.class, stems.get(id).generator());
                var settings = gen.generatorSettings().value();
                RandomState rs = RandomState.create(settings, worldgen.lookupOrThrow(Registries.NOISE), 1337L);
                LevelHeightAccessor h = LevelHeightAccessor.create(settings.noiseSettings().minY(), settings.noiseSettings().height());
                int n = 16, step = 64, min = Integer.MAX_VALUE, max = Integer.MIN_VALUE, land = 0, sea = settings.seaLevel();
                Set<String> seen = new TreeSet<>();
                for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) {
                    int x = -512 + i * step, z = -512 + j * step;
                    int y = gen.getBaseHeight(x, z, Heightmap.Types.OCEAN_FLOOR_WG, h, rs) - 1;
                    min = Math.min(min, y); max = Math.max(max, y);
                    if (y >= sea) land++;
                    seen.add(gen.getBiomeSource().getNoiseBiome(x >> 2, 64 >> 2, z >> 2, rs.sampler()).unwrapKey().orElseThrow().location().toString());
                }
                System.out.printf("[WorldForge] %s: y %d..%d, terra %.0f%%, biomas %s%n", id, min, max, 100.0 * land / (n * n), seen);
                assertTrue(max > settings.noiseSettings().minY() + 5, id + ": nenhum terreno gerado");
                if (id.getPath().equals("flat")) assertEquals(min, max, "plano deveria ter altura única");
                if (id.getPath().equals("continents")) assertTrue(seen.size() >= 2, "clima/zonas sem variação: " + seen);
                checked++;
            }
            assertEquals(5, checked, "esperava 5 dimensões de presets");
        }
    }
}
