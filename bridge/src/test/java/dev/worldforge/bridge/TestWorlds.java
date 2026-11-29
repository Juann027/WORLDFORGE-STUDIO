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
import net.minecraft.world.level.dimension.LevelStem;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.RandomState;

import java.nio.file.Path;
import java.util.List;
import java.util.Optional;

/** Carrega vanilla + datapack pelo pipeline real de registries (sem servidor). */
final class TestWorlds {
    record Gen(ResourceLocation id, NoiseBasedChunkGenerator gen, RandomState rs, LevelHeightAccessor height, int seaLevel) {}

    final RegistryAccess.Frozen worldgen;
    final RegistryAccess.Frozen dims;

    TestWorlds(Path pack) throws Exception {
        PathPackResources wf = new PathPackResources(new PackLocationInfo("worldforge", Component.literal("worldforge"), PackSource.WORLD, Optional.empty()), pack);
        try (MultiPackResourceManager rm = new MultiPackResourceManager(PackType.SERVER_DATA, List.of(ServerPacksSource.createVanillaPackSource(), wf))) {
            LayeredRegistryAccess<RegistryLayer> layers = RegistryLayer.createRegistryAccess();
            worldgen = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.WORLDGEN), RegistryDataLoader.WORLDGEN_REGISTRIES);
            layers = layers.replaceFrom(RegistryLayer.WORLDGEN, worldgen);
            dims = RegistryDataLoader.load(rm, layers.getAccessForLoading(RegistryLayer.DIMENSIONS), RegistryDataLoader.DIMENSION_REGISTRIES);
        }
    }

    static Path defaultPack() { return Path.of(System.getProperty("wf.datapack")); }

    Gen gen(String id, long seed) {
        ResourceLocation rl = ResourceLocation.parse(id);
        LevelStem stem = dims.registryOrThrow(Registries.LEVEL_STEM).get(rl);
        if (stem == null) // dimensões vanilla vêm do world preset "normal"
            stem = worldgen.registryOrThrow(Registries.WORLD_PRESET).getOrThrow(net.minecraft.world.level.levelgen.presets.WorldPresets.NORMAL)
                .createWorldDimensions().dimensions().get(net.minecraft.resources.ResourceKey.create(Registries.LEVEL_STEM, rl));
        NoiseBasedChunkGenerator g = (NoiseBasedChunkGenerator) stem.generator();
        var s = g.generatorSettings().value();
        RandomState rs = RandomState.create(s, worldgen.lookupOrThrow(Registries.NOISE), seed);
        return new Gen(rl, g, rs, LevelHeightAccessor.create(s.noiseSettings().minY(), s.noiseSettings().height()), s.seaLevel());
    }
}
