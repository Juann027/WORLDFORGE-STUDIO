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

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 0.4: carrega o datapack com TODOS os presets (scripts/preset-packs.ts) pelos codecs reais do 1.21.1 e gera colunas
 * nativas em cada dimensão. Pulado se o pack não foi gerado (-Pwf.packs=<dir>).
 */
class WorldgenPresetsTest {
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
