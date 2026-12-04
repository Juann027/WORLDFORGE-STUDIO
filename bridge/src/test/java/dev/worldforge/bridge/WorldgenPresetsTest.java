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
import net.minecraft.core.Holder;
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

    /**
     * 0.5: minérios. Biome modifier global carrega no registry NeoForge; o bioma do projeto recebe as features em
     * UNDERGROUND_ORES; em chunks reais o veio só aparece no bioma associado, dentro da faixa Y e só sobre os targets.
     */
    @Test
    void oresInRealChunks() throws Exception {
        withPack((worldgen, stems) -> {
            Registry<Biome> biomes = worldgen.registryOrThrow(Registries.BIOME);
            var modifiers = worldgen.registryOrThrow(net.neoforged.neoforge.registries.NeoForgeRegistries.Keys.BIOME_MODIFIERS);
            assertTrue(modifiers.containsKey(ResourceLocation.parse("wf_presets:ore_wfglobal")), "biome modifier global não carregou");
            var placedReg = worldgen.registryOrThrow(Registries.PLACED_FEATURE);
            var mist = biomes.getHolderOrThrow(net.minecraft.resources.ResourceKey.create(Registries.BIOME, ResourceLocation.parse("wf_presets:mist")));
            var step = mist.value().getGenerationSettings().features().get(net.minecraft.world.level.levelgen.GenerationStep.Decoration.UNDERGROUND_ORES.ordinal());
            Set<String> inStep = new TreeSet<>();
            step.forEach((h) -> inStep.add(h.unwrapKey().orElseThrow().location().toString()));
            assertTrue(inStep.containsAll(Set.of("wf_presets:ore_wfgold", "minecraft:ore_diamond")), "UNDERGROUND_ORES do bioma: " + inStep);
            var ore = placedReg.getHolderOrThrow(net.minecraft.resources.ResourceKey.create(Registries.PLACED_FEATURE, ResourceLocation.parse("wf_presets:ore_wfgold"))).value();

            NoiseBasedChunkGenerator gen = (NoiseBasedChunkGenerator) stems.get(ResourceLocation.parse("wf_presets:continents")).generator();
            int mistChunks = 0, otherChunks = 0, gold = 0, iron = 0, otherChanged = 0;
            for (int cx = -48; cx < 48 && (mistChunks < 6 || otherChunks < 6); cx += 6) for (int cz = -48; cz < 48 && (mistChunks < 6 || otherChunks < 6); cz += 6) {
                java.util.Map<Long, ProtoChunk> cache = new java.util.HashMap<>();
                var level = FakeLevel.create(cache, (pos) -> chunk(worldgen, stems, biomes, "continents", pos, null), worldgen, 1337L);
                ProtoChunk center = FakeLevel.at(cache, (pos) -> chunk(worldgen, stems, biomes, "continents", pos, null), new ChunkPos(cx, cz));
                int mistPts = 0;
                for (int[] o : new int[][]{{0, 0}, {15, 0}, {0, 15}, {15, 15}, {8, 8}})
                    if (level.getBiome(new BlockPos(center.getPos().getMinBlockX() + o[0], 0, center.getPos().getMinBlockZ() + o[1])).is(mist.unwrapKey().orElseThrow())) mistPts++;
                boolean isMist = mistPts == 5, isOther = mistPts == 0;
                if (!(isMist && mistChunks < 6) && !(isOther && otherChunks < 6)) continue;
                for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) FakeLevel.at(cache, (pos) -> chunk(worldgen, stems, biomes, "continents", pos, null), new ChunkPos(cx + dx, cz + dz));
                java.util.Map<Long, BlockState> before = new java.util.HashMap<>();
                for (ProtoChunk ch : cache.values()) for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) for (int y = -64; y <= 64; y++) {
                    BlockPos bp = new BlockPos(ch.getPos().getMinBlockX() + x, y, ch.getPos().getMinBlockZ() + z); before.put(bp.asLong(), ch.getBlockState(bp)); }
                net.minecraft.world.level.levelgen.WorldgenRandom rnd = new net.minecraft.world.level.levelgen.WorldgenRandom(new net.minecraft.world.level.levelgen.XoroshiroRandomSource(1337L));
                rnd.setDecorationSeed(1337L, center.getPos().getMinBlockX(), center.getPos().getMinBlockZ());
                ore.placeWithBiomeCheck(level, gen, rnd, new BlockPos(center.getPos().getMinBlockX(), 0, center.getPos().getMinBlockZ()));
                for (var e : before.entrySet()) {
                    BlockPos bp = BlockPos.of(e.getKey());
                    BlockState now = cache.get(ChunkPos.asLong(bp.getX() >> 4, bp.getZ() >> 4)).getBlockState(bp);
                    if (now == e.getValue()) continue;
                    if (isOther) { otherChanged++; continue; }
                    assertTrue(bp.getY() >= -40 - 9 && bp.getY() <= 40 + 9, "minério fora da faixa Y: " + bp);
                    if (now.is(Blocks.RAW_GOLD_BLOCK)) { assertTrue(e.getValue().is(net.minecraft.tags.BlockTags.STONE_ORE_REPLACEABLES), "target pedra violado: " + e.getValue()); gold++; }
                    else if (now.is(Blocks.RAW_IRON_BLOCK)) { assertTrue(e.getValue().is(net.minecraft.tags.BlockTags.DEEPSLATE_ORE_REPLACEABLES), "target deepslate violado: " + e.getValue()); iron++; }
                    else fail("bloco inesperado " + now + " em " + bp);
                }
                if (isMist) mistChunks++; else otherChunks++;
            }
            System.out.printf("[WorldForge] minérios: %d chunks mist → raw_gold %d, raw_iron %d; %d chunks fora → %d blocos alterados; UNDERGROUND_ORES %s%n", mistChunks, gold, iron, otherChunks, otherChanged, inStep);
            assertTrue(mistChunks >= 3 && otherChunks >= 3, "amostra insuficiente de biomas");
            assertTrue(gold > 50 && iron > 50, "minério não gerado sobre os dois targets");
            assertEquals(0, otherChanged, "minério fora do bioma associado");
        });
    }

    /** WorldGenLevel mínimo sobre ProtoChunks isolados (Proxy): o suficiente para PlacedFeature/OreFeature. */
    static final class FakeLevel {
        static ProtoChunk at(java.util.Map<Long, ProtoChunk> cache, java.util.function.Function<ChunkPos, ProtoChunk> gen, ChunkPos p) {
            return cache.computeIfAbsent(p.toLong(), (k) -> gen.apply(p));
        }
        static net.minecraft.world.level.WorldGenLevel create(java.util.Map<Long, ProtoChunk> cache, java.util.function.Function<ChunkPos, ProtoChunk> gen, RegistryAccess access, long seed) {
            Object[] self = new Object[1];
            java.lang.reflect.InvocationHandler h = (proxy, m, a) -> {
                switch (m.getName()) {
                    case "getChunk": if (a.length >= 3) return at(cache, gen, new ChunkPos((int) a[0], (int) a[1])); break;
                    case "getBlockState": { BlockPos p = (BlockPos) a[0]; return at(cache, gen, new ChunkPos(p)).getBlockState(p); }
                    case "getFluidState": { BlockPos p = (BlockPos) a[0]; return at(cache, gen, new ChunkPos(p)).getFluidState(p); }
                    case "setBlock": if (a.length == 4) { BlockPos p = (BlockPos) a[0]; at(cache, gen, new ChunkPos(p)).setBlockState(p, (BlockState) a[1], false); return true; } break;
                    case "getMinBuildHeight": return -64;
                    case "getHeight": if (a == null || a.length == 0) return 384; if (a.length == 3) return at(cache, gen, new ChunkPos((int) a[1] >> 4, (int) a[2] >> 4)).getHeight((net.minecraft.world.level.levelgen.Heightmap.Types) a[0], (int) a[1] & 15, (int) a[2] & 15) + 1; break;
                    case "isStateAtPosition": { BlockPos p = (BlockPos) a[0]; return ((Predicate<BlockState>) a[1]).test(at(cache, gen, new ChunkPos(p)).getBlockState(p)); }
                    case "isFluidAtPosition": { BlockPos p = (BlockPos) a[0]; return ((Predicate<net.minecraft.world.level.material.FluidState>) a[1]).test(at(cache, gen, new ChunkPos(p)).getFluidState(p)); }
                    case "getBlockEntity": return null;
                    case "scheduleTick": return null;
                    case "getBlockTicks": case "getFluidTicks": return net.minecraft.world.ticks.BlackholeTickAccess.emptyLevelList();
                    case "getSeed": return seed;
                    case "registryAccess": return access;
                    case "holderLookup": if (a[0] == net.minecraft.core.registries.Registries.BLOCK) return net.minecraft.core.registries.BuiltInRegistries.BLOCK.asLookup(); break; // JigsawReplacementProcessor (0.8.1)
                    case "isClientSide": return false;
                    case "ensureCanWrite": return true;
                    case "getBiomeManager": return new BiomeManager((net.minecraft.world.level.WorldGenLevel) self[0], seed);
                    case "getUncachedNoiseBiome": return at(cache, gen, new ChunkPos((int) a[0] >> 2, (int) a[2] >> 2)).getNoiseBiome((int) a[0], (int) a[1], (int) a[2]);
                    case "getRandom": return net.minecraft.util.RandomSource.create(seed);
                    case "hashCode": return System.identityHashCode(proxy);
                    case "equals": return proxy == a[0];
                    case "toString": return "FakeLevel";
                    default:
                }
                if (m.isDefault()) return java.lang.reflect.InvocationHandler.invokeDefault(proxy, m, a);
                throw new UnsupportedOperationException("FakeLevel: " + m);
            };
            self[0] = java.lang.reflect.Proxy.newProxyInstance(FakeLevel.class.getClassLoader(), new Class<?>[]{net.minecraft.world.level.WorldGenLevel.class}, h);
            return (net.minecraft.world.level.WorldGenLevel) self[0];
        }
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

    static void withPack(PackBody body) throws Exception { withPack(Path.of(System.getProperty("wf.packs")), body); }

    static void withPack(Path pack, PackBody body) throws Exception {
        Assumptions.assumeTrue(Files.isDirectory(pack.resolve("data")), "pack de presets ausente: npx tsx scripts/preset-packs.ts");
        PathPackResources wf = new PathPackResources(new PackLocationInfo("worldforge", Component.literal("worldforge"), PackSource.WORLD, Optional.empty()), pack);
        try (MultiPackResourceManager rm = new MultiPackResourceManager(PackType.SERVER_DATA, List.of(ServerPacksSource.createVanillaPackSource(), wf))) {
            LayeredRegistryAccess<RegistryLayer> layers = RegistryLayer.createRegistryAccess();
            // Mesma lista que o servidor NeoForge usa: vanilla + registries de datapack do NeoForge (biome_modifier).
            RegistryAccess.Frozen worldgen = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.WORLDGEN), net.neoforged.neoforge.registries.DataPackRegistriesHooks.getDataPackRegistries());
            layers = layers.replaceFrom(RegistryLayer.WORLDGEN, worldgen);
            RegistryAccess.Frozen dims = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.DIMENSIONS), RegistryDataLoader.DIMENSION_REGISTRIES);
            bindBlockTags(rm);
            body.run(worldgen, dims.registryOrThrow(Registries.LEVEL_STEM));
        }
    }

    /** Tags de bloco (vanilla + pack) ligadas como no reload do servidor: tag_match dos minérios depende delas. */
    static void bindBlockTags(MultiPackResourceManager rm) {
        var reg = net.minecraft.core.registries.BuiltInRegistries.BLOCK;
        var loader = new net.minecraft.tags.TagLoader<Holder<Block>>((id) -> reg.getHolder(net.minecraft.resources.ResourceKey.create(Registries.BLOCK, id)), Registries.tagsDirPath(Registries.BLOCK));
        java.util.Map<net.minecraft.tags.TagKey<Block>, List<Holder<Block>>> tags = new java.util.HashMap<>();
        loader.loadAndBuild(rm).forEach((id, hs) -> tags.put(net.minecraft.tags.TagKey.create(Registries.BLOCK, id), List.copyOf(hs)));
        reg.bindTags(tags);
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
            assertEquals(7, checked, "esperava 7 dimensões de presets (0.8.2: + underground; 0.8.3: + relief)");
        }
    }
}
