package dev.worldforge.bridge;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Holder;
import net.minecraft.core.Registry;
import net.minecraft.core.RegistryAccess;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.packs.PackLocationInfo;
import net.minecraft.server.packs.PackType;
import net.minecraft.server.packs.PathPackResources;
import net.minecraft.server.packs.repository.PackSource;
import net.minecraft.server.packs.repository.ServerPacksSource;
import net.minecraft.server.packs.resources.MultiPackResourceManager;
import net.minecraft.util.datafix.DataFixers;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.LevelHeightAccessor;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.biome.BiomeManager;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.ProtoChunk;
import net.minecraft.world.level.chunk.UpgradeData;
import net.minecraft.world.level.dimension.LevelStem;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.RandomState;
import net.minecraft.world.level.levelgen.WorldGenerationContext;
import net.minecraft.world.level.levelgen.blending.Blender;
import net.minecraft.world.level.levelgen.structure.Structure;
import net.minecraft.world.level.levelgen.structure.StructureStart;
import net.minecraft.world.level.levelgen.structure.placement.RandomSpreadStructurePlacement;
import net.minecraft.world.level.levelgen.structure.templatesystem.StructureTemplateManager;
import net.minecraft.world.level.storage.LevelStorageSource;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 1.5: composições modulares (scripts/composition-pack.ts) nos codecs reais do 1.21.1 — Caso A, as receitas built-in e
 * dimensões que cobrem TODOS os módulos da biblioteca. Pulado se o pack não foi gerado (-Pwf.composition=<dir>).
 */
class CompositionNativeTest {
    static Path pack() {
        Path pack = Path.of(System.getProperty("wf.composition"));
        Assumptions.assumeTrue(Files.isRegularFile(pack.resolve("wf-expect.json")), "pack ausente: npx tsx scripts/composition-pack.ts");
        return pack;
    }

    static JsonObject expect() throws Exception { return JsonParser.parseString(Files.readString(pack().resolve("wf-expect.json"))).getAsJsonObject(); }

    static NoiseBasedChunkGenerator gen(Registry<LevelStem> stems, String dim) {
        return assertInstanceOf(NoiseBasedChunkGenerator.class, stems.get(ResourceLocation.parse("wf_comp:" + dim)).generator(), dim);
    }

    static ProtoChunk chunk(RegistryAccess.Frozen worldgen, NoiseBasedChunkGenerator gen, RandomState rs, ChunkPos pos) {
        var settings = gen.generatorSettings().value();
        LevelHeightAccessor h = LevelHeightAccessor.create(settings.noiseSettings().minY(), settings.noiseSettings().height());
        Registry<Biome> biomes = worldgen.registryOrThrow(Registries.BIOME);
        ProtoChunk ch = new ProtoChunk(pos, UpgradeData.EMPTY, h, biomes, null);
        var sm = new WorldgenPresetsTest.NoStructures();
        gen.createBiomes(rs, Blender.empty(), sm, ch).join();
        ch.setPersistedStatus(net.minecraft.world.level.chunk.status.ChunkStatus.BIOMES);
        gen.fillFromNoise(Blender.empty(), rs, sm, ch).join();
        ch.setPersistedStatus(net.minecraft.world.level.chunk.status.ChunkStatus.NOISE);
        gen.buildSurface(ch, new WorldGenerationContext(gen, h), rs, sm, new BiomeManager(ch, 1337L), biomes, Blender.empty());
        return ch;
    }

    /** Todas as dimensões compostas carregam; biomas, features, estruturas e sets resolvem; terreno e biomas aparecem. */
    @Test
    void composedDimensionsLoadAndGenerate() throws Exception {
        JsonObject exp = expect();
        WorldgenPresetsTest.withPack(pack(), (worldgen, stems) -> {
            Registry<Biome> biomes = worldgen.registryOrThrow(Registries.BIOME);
            var sets = worldgen.registryOrThrow(Registries.STRUCTURE_SET);
            int dims = 0, features = 0;
            for (var e : exp.getAsJsonObject("dims").entrySet()) {
                String dim = e.getKey();
                JsonObject d = e.getValue().getAsJsonObject();
                Set<String> want = new TreeSet<>();
                for (JsonElement b : d.getAsJsonArray("biomes")) {
                    want.add(b.getAsString());
                    Biome bio = biomes.get(ResourceLocation.parse(b.getAsString()));
                    assertNotNull(bio, dim + ": bioma não carregou " + b);
                    for (var step : bio.getGenerationSettings().features()) features += step.size(); // HolderSet resolvido = placed_feature carregou
                }
                for (JsonElement s : d.getAsJsonArray("structureSets")) assertTrue(sets.containsKey(ResourceLocation.parse(s.getAsString())), dim + ": structure_set " + s);
                NoiseBasedChunkGenerator gen = gen(stems, dim);
                var settings = gen.generatorSettings().value();
                RandomState rs = RandomState.create(settings, worldgen.lookupOrThrow(Registries.NOISE), 1337L);
                LevelHeightAccessor h = LevelHeightAccessor.create(settings.noiseSettings().minY(), settings.noiseSettings().height());
                int min = Integer.MAX_VALUE, max = Integer.MIN_VALUE;
                Set<String> seen = new TreeSet<>();
                for (int i = 0; i < 24; i++) for (int j = 0; j < 24; j++) {
                    int x = -1536 + i * 128, z = -1536 + j * 128;
                    int y = gen.getBaseHeight(x, z, Heightmap.Types.OCEAN_FLOOR_WG, h, rs) - 1;
                    min = Math.min(min, y); max = Math.max(max, y);
                    for (int sy : new int[]{-40, 0, 80, 200})
                        seen.add(gen.getBiomeSource().getNoiseBiome(x >> 2, sy >> 2, z >> 2, rs.sampler()).unwrapKey().orElseThrow().location().toString());
                }
                Set<String> hit = new TreeSet<>(want); hit.retainAll(seen);
                System.out.printf("[WorldForge] composição %s: y %d..%d, biomas da composição vistos %d/%d %s%n", dim, min, max, hit.size(), want.size(), hit);
                assertTrue(max > settings.noiseSettings().minY() + 5, dim + ": nenhum terreno");
                if (!want.isEmpty()) assertFalse(hit.isEmpty(), dim + ": nenhum bioma da composição no biome_source; vistos " + seen);
                dims++;
            }
            assertEquals(exp.getAsJsonObject("dims").size(), dims);
            assertTrue(features > 20, "poucas features nos biomas compostos: " + features);
            System.out.printf("[WorldForge] %d dimensões compostas, %d módulos da biblioteca cobertos, %d placed features nos biomas%n", dims, exp.get("libraryModules").getAsInt(), features);
        });
    }

    /** Ilhas flutuantes do Caso A: blocos sólidos dentro da faixa pedida, separados do chão por ar (chunks reais). */
    @Test
    void floatingBandsInRealChunks() throws Exception {
        JsonObject exp = expect();
        WorldgenPresetsTest.withPack(pack(), (worldgen, stems) -> {
            for (String dim : List.of("realm", "sky_archipelago")) {
                var band = exp.getAsJsonObject("dims").getAsJsonObject(dim).getAsJsonArray("floating").get(0).getAsJsonArray();
                int yMin = band.get(0).getAsInt(), yMax = band.get(1).getAsInt();
                NoiseBasedChunkGenerator gen = gen(stems, dim);
                RandomState rs = RandomState.create(gen.generatorSettings().value(), worldgen.lookupOrThrow(Registries.NOISE), 1337L);
                int floating = 0, outside = 0, cols = 0;
                for (int cx = -24; cx < 24; cx += 4) for (int cz = -24; cz < 24; cz += 4) {
                    ProtoChunk ch = chunk(worldgen, gen, rs, new ChunkPos(cx, cz));
                    for (int x = 0; x < 16; x += 2) for (int z = 0; z < 16; z += 2) {
                        cols++;
                        boolean airBelow = false;
                        for (int y = yMin - 24; y <= yMax + 24; y++) {
                            BlockState st = ch.getBlockState(new BlockPos(ch.getPos().getMinBlockX() + x, y, ch.getPos().getMinBlockZ() + z));
                            boolean solid = !st.isAir() && st.getFluidState().isEmpty();
                            if (!solid) { airBelow = true; continue; }
                            if (airBelow && y >= yMin && y <= yMax) floating++;
                            if (airBelow && y > yMax + 16) outside++;
                        }
                    }
                }
                System.out.printf("[WorldForge] %s: faixa Y%d–%d → %d blocos flutuantes em %d colunas, %d acima da faixa%n", dim, yMin, yMax, floating, cols, outside);
                assertTrue(floating > 500, dim + ": ilhas flutuantes ausentes na faixa");
                assertEquals(0, outside, dim + ": ilhas fora da faixa");
            }
        });
    }

    /** Estrutura rara do Caso A: placement random_spread real + StructureStart válido com templates vanilla (só referência). */
    @Test
    void rareStructureStarts() throws Exception {
        WorldgenPresetsTest.withPack(pack(), (worldgen, stems) -> {
            var set = worldgen.registryOrThrow(Registries.STRUCTURE_SET).get(ResourceLocation.parse("wf_comp:ruins_set"));
            assertNotNull(set, "ruins_set");
            RandomSpreadStructurePlacement pl = assertInstanceOf(RandomSpreadStructurePlacement.class, set.placement());
            Structure ruins = set.structures().get(0).structure().value();
            NoiseBasedChunkGenerator gen = gen(stems, "realm");
            var settings = gen.generatorSettings().value();
            RandomState rs = RandomState.create(settings, worldgen.lookupOrThrow(Registries.NOISE), 1337L);
            var state = gen.createState(worldgen.lookupOrThrow(Registries.STRUCTURE_SET), rs, 1337L);
            LevelHeightAccessor h = LevelHeightAccessor.create(settings.noiseSettings().minY(), settings.noiseSettings().height());
            Path tmp = Files.createTempDirectory("wf-composition");
            try (var access = LevelStorageSource.createDefault(tmp).createAccess("wf-test");
                 MultiPackResourceManager rm = new MultiPackResourceManager(PackType.SERVER_DATA, List.of(ServerPacksSource.createVanillaPackSource(),
                         new PathPackResources(new PackLocationInfo("worldforge", Component.literal("worldforge"), PackSource.WORLD, Optional.empty()), pack())))) {
                var templates = new StructureTemplateManager(rm, access, DataFixers.getDataFixer(), BuiltInRegistries.BLOCK.asLookup());
                int candidates = 0, valid = 0;
                for (int rx = -10; rx < 10; rx++) for (int rz = -10; rz < 10; rz++) {
                    ChunkPos cp = pl.getPotentialStructureChunk(1337L, rx * pl.spacing(), rz * pl.spacing());
                    if (!pl.isStructureChunk(state, cp.x, cp.z)) continue;
                    candidates++;
                    StructureStart st = ruins.generate(worldgen, gen, gen.getBiomeSource(), rs, templates, 1337L, cp, 0, h, (Holder<Biome> b) -> ruins.biomes().contains(b));
                    if (st.isValid()) { valid++; assertFalse(st.getPieces().isEmpty()); }
                }
                System.out.printf("[WorldForge] ruins_set spacing %d: %d candidatos, %d starts válidos%n", pl.spacing(), candidates, valid);
                assertTrue(candidates > 50 && valid > 0, "estrutura rara não gerou nenhum start válido");
            }
        });
    }
}
