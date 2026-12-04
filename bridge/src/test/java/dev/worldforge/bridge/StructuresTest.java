package dev.worldforge.bridge;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Holder;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.packs.PackLocationInfo;
import net.minecraft.server.packs.PackType;
import net.minecraft.server.packs.PathPackResources;
import net.minecraft.server.packs.repository.PackSource;
import net.minecraft.server.packs.repository.ServerPacksSource;
import net.minecraft.server.packs.resources.MultiPackResourceManager;
import net.minecraft.network.chat.Component;
import net.minecraft.util.datafix.DataFixers;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.LevelHeightAccessor;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.chunk.ProtoChunk;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.RandomState;
import net.minecraft.world.level.levelgen.structure.BoundingBox;
import net.minecraft.world.level.levelgen.structure.Structure;
import net.minecraft.world.level.levelgen.structure.StructureStart;
import net.minecraft.world.level.levelgen.structure.placement.RandomSpreadStructurePlacement;
import net.minecraft.world.level.levelgen.structure.templatesystem.StructureTemplateManager;
import net.minecraft.world.level.storage.LevelStorageSource;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 0.6.1: estrutura do datapack de presets (scripts/preset-packs.ts) pelos codecs reais: structure/template_pool/structure_set
 * carregam, random_spread do Minecraft = candidatos do editor, o NBT importado gera blocos reais num chunk, e o fluxo binário
 * do Preview in Minecraft (base64 → bytes intactos → mesmo hash do editor).
 */
class StructuresTest {
    static Path pack() {
        Path pack = Path.of(System.getProperty("wf.packs"));
        Assumptions.assumeTrue(Files.isRegularFile(pack.resolve("wf-expect.json")), "pack ausente: npx tsx scripts/preset-packs.ts");
        return pack;
    }
    static JsonObject expect() throws Exception { return JsonParser.parseString(Files.readString(pack().resolve("wf-expect.json"))).getAsJsonObject(); }

    @Test
    void binaryPreviewFlow() throws Exception {
        Path pack = pack();
        JsonObject exp = expect();
        Map<String, byte[]> files = new TreeMap<>();
        try (Stream<Path> s = Files.walk(pack)) {
            for (Path f : s.filter(Files::isRegularFile).toList()) {
                String rel = pack.relativize(f).toString().replace('\\', '/');
                if (!rel.equals("wf-expect.json")) files.put(rel, Files.readAllBytes(f));
            }
        }
        byte[] nbt = files.get(exp.get("nbtPath").getAsString());
        assertEquals(exp.get("nbtSha256").getAsString(), HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(nbt)), "NBT exportado não é byte a byte o importado");
        byte[] round = ClientWorlds.decodeNbt(exp.get("nbtPath").getAsString(), java.util.Base64.getEncoder().encodeToString(nbt));
        assertArrayEquals(nbt, round);
        assertEquals(exp.get("previewHash").getAsString(), ClientWorlds.hash(files, Long.parseLong(exp.get("seed").getAsString())), "hash do Preview difere do editor");
        BridgeException bad = assertThrows(BridgeException.class, () -> ClientWorlds.decodeNbt("data/x/structure/a.nbt", java.util.Base64.getEncoder().encodeToString("{}".getBytes())));
        assertEquals(400, bad.status);
    }

    @Test
    void structureGeneratesInRealChunk() throws Exception {
        JsonObject exp = expect();
        WorldgenPresetsTest.withPack((worldgen, stems) -> {
            Registry r = new Registry(worldgen);
            Structure tower = r.structures.get(ResourceLocation.parse("wf_presets:tower"));
            assertNotNull(tower, "structure não carregou");
            assertTrue(r.pools.containsKey(ResourceLocation.parse("wf_presets:tower")), "template_pool não carregou");
            var set = r.sets.get(ResourceLocation.parse("wf_presets:towers"));
            RandomSpreadStructurePlacement pl = assertInstanceOf(RandomSpreadStructurePlacement.class, set.placement());

            NoiseBasedChunkGenerator gen = (NoiseBasedChunkGenerator) stems.get(ResourceLocation.parse("wf_presets:continents")).generator();
            var settings = gen.generatorSettings().value();
            RandomState rs = RandomState.create(settings, worldgen.lookupOrThrow(Registries.NOISE), 1337L);
            var state = gen.createState(worldgen.lookupOrThrow(Registries.STRUCTURE_SET), rs, 1337L);
            int kept = 0;
            for (var c : exp.getAsJsonArray("candidates")) {
                JsonObject o = c.getAsJsonObject();
                int rx = o.get("rx").getAsInt(), rz = o.get("rz").getAsInt(), x = o.get("x").getAsInt(), z = o.get("z").getAsInt();
                assertEquals(new ChunkPos(x, z), pl.getPotentialStructureChunk(1337L, rx * 6, rz * 6), "candidato random_spread difere do editor");
                boolean real = pl.applyAdditionalChunkRestrictions(x, z, 1337L);
                assertEquals(o.get("kept").getAsBoolean(), real, "filtro de frequência difere do editor em " + x + "," + z);
                if (real) kept++;
            }
            assertTrue(kept > 0 && kept < exp.getAsJsonArray("candidates").size(), "frequência 0.75 deveria descartar parte");

            Path tmp = Files.createTempDirectory("wf-structures");
            try (var access = LevelStorageSource.createDefault(tmp).createAccess("wf-test");
                 MultiPackResourceManager rm = new MultiPackResourceManager(PackType.SERVER_DATA, List.of(ServerPacksSource.createVanillaPackSource(),
                         new PathPackResources(new PackLocationInfo("worldforge", Component.literal("worldforge"), PackSource.WORLD, Optional.empty()), pack())))) {
                var templates = new StructureTemplateManager(rm, access, DataFixers.getDataFixer(), BuiltInRegistries.BLOCK.asLookup());
                assertEquals(new net.minecraft.core.Vec3i(3, 4, 3), templates.get(ResourceLocation.parse("wf_presets:tower")).orElseThrow().getSize());
                net.minecraft.core.Registry<Biome> biomes = worldgen.registryOrThrow(Registries.BIOME);
                LevelHeightAccessor h = LevelHeightAccessor.create(settings.noiseSettings().minY(), settings.noiseSettings().height());
                int starts = 0, placed = 0;
                for (int rx = -12; rx < 12 && placed == 0; rx++) for (int rz = -12; rz < 12 && placed == 0; rz++) {
                    ChunkPos cp = pl.getPotentialStructureChunk(1337L, rx * 6, rz * 6);
                    if (!pl.isStructureChunk(state, cp.x, cp.z)) continue;
                    StructureStart start = tower.generate(worldgen, gen, gen.getBiomeSource(), rs, templates, 1337L, cp, 0, h, (Holder<Biome> b) -> tower.biomes().contains(b));
                    if (!start.isValid()) continue;
                    starts++;
                    BoundingBox bb = start.getPieces().get(0).getBoundingBox(); // caixa do start inclui a margem de terrain_adaptation
                    assertEquals(1, start.getPieces().size(), "esperava peça única");
                    assertEquals(3 * 4 * 3, bb.getXSpan() * bb.getYSpan() * bb.getZSpan(), "caixa da peça única ≠ tamanho do NBT");
                    Map<Long, ProtoChunk> cache = new java.util.HashMap<>();
                    java.util.function.Function<ChunkPos, ProtoChunk> mk = (pos) -> WorldgenPresetsTest.chunk(worldgen, stems, biomes, "continents", pos, null);
                    var level = WorldgenPresetsTest.FakeLevel.create(cache, mk, worldgen, 1337L);
                    for (int cx = bb.minX() >> 4; cx <= bb.maxX() >> 4; cx++) for (int cz = bb.minZ() >> 4; cz <= bb.maxZ() >> 4; cz++) {
                        ChunkPos c = new ChunkPos(cx, cz);
                        start.placeInChunk(level, new WorldgenPresetsTest.NoStructures(), gen, net.minecraft.util.RandomSource.create(1337L), new BoundingBox(c.getMinBlockX(), h.getMinBuildHeight(), c.getMinBlockZ(), c.getMaxBlockX(), h.getMaxBuildHeight(), c.getMaxBlockZ()), c);
                    }
                    int gold = 0, stairs = 0;
                    for (BlockPos p : BlockPos.betweenClosed(bb.minX(), bb.minY(), bb.minZ(), bb.maxX(), bb.maxY(), bb.maxZ())) {
                        var st = level.getBlockState(p);
                        if (st.is(Blocks.GOLD_BLOCK)) gold++;
                        if (st.is(Blocks.OAK_STAIRS)) stairs++;
                    }
                    System.out.printf("[WorldForge] estrutura: start em %s, caixa %s, ouro %d, degraus %d, biome %s%n", cp, bb, gold, stairs, level.getBiome(bb.getCenter()).unwrapKey().orElseThrow().location());
                    assertEquals(exp.get("goldBlocks").getAsInt(), gold, "blocos do NBT não colocados");
                    assertEquals(1, stairs, "blockstate com propriedades não colocado");
                    assertTrue(level.getBiome(bb.getCenter()).is(ResourceKey.create(Registries.BIOME, ResourceLocation.parse("wf_presets:mist"))), "estrutura fora do bioma");
                    placed++;
                }
                assertEquals(1, placed, "nenhuma estrutura válida gerada (starts " + starts + ")");
            }
        });
    }

    /** 0.8.1: composição Assembly montada pelo JigsawPlacement REAL: várias peças conectadas, blocos colocados, variante editada carregada. */
    @Test
    void assemblyConnectsInRealChunk() throws Exception {
        JsonObject asm = expect().getAsJsonObject("assembly");
        Assumptions.assumeTrue(asm != null, "fixture sem assembly");
        WorldgenPresetsTest.withPack((worldgen, stems) -> {
            Registry r = new Registry(worldgen);
            Structure village = r.structures.get(ResourceLocation.parse(asm.get("structure").getAsString()));
            assertNotNull(village, "structure de composição não carregou");
            for (String pool : List.of("village/start", "village/streets", "village/houses", "village/ends"))
                assertTrue(r.pools.containsKey(ResourceLocation.parse("wf_presets:" + pool)), "template_pool ausente: " + pool);
            NoiseBasedChunkGenerator gen = (NoiseBasedChunkGenerator) stems.get(ResourceLocation.parse("wf_presets:continents")).generator();
            var settings = gen.generatorSettings().value();
            RandomState rs = RandomState.create(settings, worldgen.lookupOrThrow(Registries.NOISE), 1337L);
            Path tmp = Files.createTempDirectory("wf-assembly");
            try (var access = LevelStorageSource.createDefault(tmp).createAccess("wf-test");
                 MultiPackResourceManager rm = new MultiPackResourceManager(PackType.SERVER_DATA, List.of(ServerPacksSource.createVanillaPackSource(),
                         new PathPackResources(new PackLocationInfo("worldforge", Component.literal("worldforge"), PackSource.WORLD, Optional.empty()), pack())))) {
                var templates = new StructureTemplateManager(rm, access, DataFixers.getDataFixer(), BuiltInRegistries.BLOCK.asLookup());
                var variant = templates.get(ResourceLocation.parse(asm.get("variant").getAsString())).orElseThrow();
                var jig = variant.filterBlocks(BlockPos.ZERO, new net.minecraft.world.level.levelgen.structure.templatesystem.StructurePlaceSettings(), Blocks.JIGSAW);
                assertEquals(1, jig.size(), "variante: conector editado não carregou");
                assertEquals("minecraft:mossy_cobblestone", jig.get(0).nbt().getString("final_state"));
                LevelHeightAccessor h = LevelHeightAccessor.create(settings.noiseSettings().minY(), settings.noiseSettings().height());
                StructureStart best = null;
                for (int cx = -8; cx < 8 && best == null; cx++) for (int cz = -8; cz < 8 && best == null; cz++) {
                    StructureStart st = village.generate(worldgen, gen, gen.getBiomeSource(), rs, templates, 1337L, new ChunkPos(cx * 7, cz * 7), 0, h, b -> true);
                    if (st.isValid() && st.getPieces().size() >= 4) best = st;
                }
                assertNotNull(best, "JigsawPlacement não montou a composição");
                var pieces = best.getPieces();
                java.util.Set<String> kinds = new java.util.TreeSet<>();
                int junctions = 0;
                for (var pc : pieces) {
                    var pe = assertInstanceOf(net.minecraft.world.level.levelgen.structure.PoolElementStructurePiece.class, pc);
                    kinds.add(pe.getElement().toString().replaceAll(".*wf_presets:([a-z_/]+).*", "$1"));
                    junctions += pe.getJunctions().size();
                }
                for (int i = 0; i < pieces.size(); i++) for (int j = i + 1; j < pieces.size(); j++) {
                    BoundingBox a = pieces.get(i).getBoundingBox(), b = pieces.get(j).getBoundingBox();
                    boolean overlap = a.minX() <= b.maxX() && a.maxX() >= b.minX() && a.minZ() <= b.maxZ() && a.maxZ() >= b.minZ() && a.minY() <= b.maxY() && a.maxY() >= b.minY();
                    assertFalse(overlap && !(pieces.get(i) instanceof net.minecraft.world.level.levelgen.structure.PoolElementStructurePiece pi && pi.getElement().getProjection() == net.minecraft.world.level.levelgen.structure.pools.StructureTemplatePool.Projection.TERRAIN_MATCHING), "peças rígidas sobrepostas");
                }
                System.out.printf("[WorldForge] assembly: %d peças, %d junções, tipos %s%n", pieces.size(), junctions, kinds);
                assertTrue(kinds.size() >= 2, "esperava peças diferentes conectadas: " + kinds);
                assertTrue(junctions >= 2 * (pieces.size() - 1), "peças não conectadas por jigsaw (junções " + junctions + ")");
                BoundingBox bb = best.getBoundingBox();
                Map<Long, ProtoChunk> cache = new java.util.HashMap<>();
                net.minecraft.core.Registry<Biome> biomes = worldgen.registryOrThrow(Registries.BIOME);
                java.util.function.Function<ChunkPos, ProtoChunk> mk = (pos) -> WorldgenPresetsTest.chunk(worldgen, stems, biomes, "continents", pos, null);
                var level = WorldgenPresetsTest.FakeLevel.create(cache, mk, worldgen, 1337L);
                for (int cx = bb.minX() >> 4; cx <= bb.maxX() >> 4; cx++) for (int cz = bb.minZ() >> 4; cz <= bb.maxZ() >> 4; cz++) {
                    ChunkPos c = new ChunkPos(cx, cz);
                    best.placeInChunk(level, new WorldgenPresetsTest.NoStructures(), gen, net.minecraft.util.RandomSource.create(1337L), new BoundingBox(c.getMinBlockX(), h.getMinBuildHeight(), c.getMinBlockZ(), c.getMaxBlockX(), h.getMaxBuildHeight(), c.getMaxBlockZ()), c);
                }
                int jigsaws = 0, built = 0;
                for (var pc : pieces) for (BlockPos p : BlockPos.betweenClosed(pc.getBoundingBox().minX(), pc.getBoundingBox().minY(), pc.getBoundingBox().minZ(), pc.getBoundingBox().maxX(), pc.getBoundingBox().maxY(), pc.getBoundingBox().maxZ())) {
                    var st = level.getBlockState(p);
                    if (st.is(Blocks.JIGSAW)) jigsaws++;
                    if (st.is(Blocks.COBBLESTONE) || st.is(Blocks.DIRT_PATH) || st.is(Blocks.GRAVEL) || st.is(Blocks.OAK_PLANKS)) built++;
                }
                assertEquals(0, jigsaws, "jigsaws não substituídos pelo final_state");
                assertTrue(built > 40, "blocos das peças não colocados: " + built);
            }
        });
    }

    record Registry(net.minecraft.core.Registry<Structure> structures, net.minecraft.core.Registry<net.minecraft.world.level.levelgen.structure.pools.StructureTemplatePool> pools,
                    net.minecraft.core.Registry<net.minecraft.world.level.levelgen.structure.StructureSet> sets) {
        Registry(net.minecraft.core.RegistryAccess a) { this(a.registryOrThrow(Registries.STRUCTURE), a.registryOrThrow(Registries.TEMPLATE_POOL), a.registryOrThrow(Registries.STRUCTURE_SET)); }
    }
}
