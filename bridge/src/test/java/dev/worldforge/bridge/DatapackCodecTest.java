package dev.worldforge.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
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
import net.minecraft.world.level.dimension.LevelStem;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.RandomState;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Carrega o datapack exportado pelo WorldForge com o mesmo pipeline de registries do jogo (vanilla + pack),
 * e amostra alturas com o gerador nativo. Falha se qualquer JSON for rejeitado pelos codecs 1.21.1.
 */
class DatapackCodecTest {
    @Test
    void exportedDatapackLoadsAndGeneratesIslands() throws Exception {
        Path pack = Path.of(System.getProperty("wf.datapack"));
        assertTrue(Files.isDirectory(pack.resolve("data")), "datapack não encontrado: " + pack);
        PathPackResources wf = new PathPackResources(new PackLocationInfo("worldforge", Component.literal("worldforge"), PackSource.WORLD, Optional.empty()), pack);
        try (MultiPackResourceManager rm = new MultiPackResourceManager(PackType.SERVER_DATA, List.of(ServerPacksSource.createVanillaPackSource(), wf))) {
            LayeredRegistryAccess<RegistryLayer> layers = RegistryLayer.createRegistryAccess();
            RegistryAccess.Frozen worldgen = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.WORLDGEN), RegistryDataLoader.WORLDGEN_REGISTRIES);
            layers = layers.replaceFrom(RegistryLayer.WORLDGEN, worldgen);
            RegistryAccess.Frozen dims = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.DIMENSIONS), RegistryDataLoader.DIMENSION_REGISTRIES);

            Registry<LevelStem> stems = dims.registryOrThrow(Registries.LEVEL_STEM);
            ResourceLocation id = stems.keySet().stream().filter(k -> !k.getNamespace().equals("minecraft")).findFirst().orElseThrow(() -> new AssertionError("nenhuma dimensão do pack"));
            LevelStem stem = stems.get(id);
            NoiseBasedChunkGenerator gen = assertInstanceOf(NoiseBasedChunkGenerator.class, stem.generator());
            var settings = gen.generatorSettings().value();
            long seed = Long.parseLong(System.getProperty("wf.seed", "1337"));
            RandomState rs = RandomState.create(settings, worldgen.lookupOrThrow(Registries.NOISE), seed);
            LevelHeightAccessor h = LevelHeightAccessor.create(settings.noiseSettings().minY(), settings.noiseSettings().height());

            int n = 32, step = 16, land = 0, sea = settings.seaLevel();
            int min = Integer.MAX_VALUE, max = Integer.MIN_VALUE;
            JsonArray heights = new JsonArray(), water = new JsonArray();
            for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) {
                int x = -256 + i * step, z = -256 + j * step;
                int y = gen.getBaseHeight(x, z, Heightmap.Types.OCEAN_FLOOR_WG, h, rs) - 1;
                heights.add(y); water.add(y < sea ? 1 : 0);
                if (y >= sea) land++;
                min = Math.min(min, y); max = Math.max(max, y);
            }
            JsonObject out = new JsonObject();
            out.addProperty("dimension", id.toString());
            out.addProperty("seed", seed);
            out.addProperty("originX", -256); out.addProperty("originZ", -256); out.addProperty("step", step);
            out.addProperty("width", n); out.addProperty("depth", n); out.addProperty("seaLevel", sea);
            out.add("heights", heights); out.add("water", water);
            Files.writeString(Path.of(System.getProperty("wf.sampleOut")), out.toString());
            System.out.printf("[WorldForge] %s: terra %.1f%%, y %d..%d, mar %d%n", id, 100.0 * land / (n * n), min, max, sea);
            // Estatística ampla (calibração do preview aproximado): fração de terra em 64×64 pontos, passo 64, 3 seeds.
            for (long sd : new long[]{1337L, 1L, 2L}) {
                RandomState r2 = RandomState.create(settings, worldgen.lookupOrThrow(Registries.NOISE), sd);
                int l2 = 0;
                for (int j = 0; j < 64; j++) for (int i = 0; i < 64; i++)
                    if (gen.getBaseHeight(-2048 + i * 64, -2048 + j * 64, Heightmap.Types.OCEAN_FLOOR_WG, h, r2) - 1 >= sea) l2++;
                System.out.printf("[WorldForge] seed %d: terra ampla %.1f%%%n", sd, 100.0 * l2 / 4096);
            }
            assertTrue(land > 0 && land < n * n, "esperava ilhas e oceano, terra=" + land);
            assertTrue(min >= sea - 40, "fundo abaixo do piso configurado: " + min);
        }
    }
}
