package dev.worldforge.bridge;

import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.MobCategory;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.biome.MobSpawnSettings;
import net.neoforged.neoforge.common.world.BiomeModifier;
import net.neoforged.neoforge.registries.NeoForgeRegistries;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 0.7: spawns do pack de presets pelos codecs reais. Bioma do projeto (mist): listas efetivas, pesos, grupos, substituição,
 * remoção, custos e preservação dos spawns prévios. Bioma externo (desert): biome modifiers do pack aplicados pelo próprio
 * NeoForge (ModifiableBiomeInfo) → add_spawns na categoria natural, remove_spawns, add_spawn_costs.
 */
class MobSpawnsTest {
    static String list(MobSpawnSettings s, MobCategory c) {
        return s.getMobs(c).unwrap().stream().map((d) -> BuiltInRegistries.ENTITY_TYPE.getKey(d.type).getPath() + ":" + d.getWeight().asInt() + ":" + d.minCount + "-" + d.maxCount).collect(Collectors.joining(","));
    }

    @Test
    void spawnListsWithRealCodecsAndModifiers() throws Exception {
        WorldgenPresetsTest.withPack((worldgen, stems) -> {
            var biomes = worldgen.registryOrThrow(Registries.BIOME);
            MobSpawnSettings mist = biomes.get(ResourceLocation.parse("wf_presets:mist")).getMobSettings();
            assertEquals("cow:3:1-2,fox:20:2-3", list(mist, MobCategory.CREATURE), "creature do bioma do projeto");
            assertEquals("zombie:95:4-4", list(mist, MobCategory.MONSTER));
            assertEquals("bat:10:8-8", list(mist, MobCategory.AMBIENT), "spawns prévios preservados");
            assertNotNull(mist.getMobSpawnCost(EntityType.FOX), "custo do fox");
            assertEquals(0.7, mist.getMobSpawnCost(EntityType.FOX).charge(), 1e-9);
            assertEquals(0.12, mist.getMobSpawnCost(EntityType.FOX).energyBudget(), 1e-9);
            assertNotNull(mist.getMobSpawnCost(EntityType.BAT), "custo prévio preservado");

            var desertHolder = biomes.getHolderOrThrow(ResourceKey.create(Registries.BIOME, ResourceLocation.parse("minecraft:desert")));
            String before = list(desertHolder.value().getMobSettings(), MobCategory.CREATURE);
            assertTrue(before.contains("rabbit"), "deserto vanilla deveria ter coelhos: " + before);
            List<BiomeModifier> mods = new ArrayList<>();
            var reg = worldgen.registryOrThrow(NeoForgeRegistries.Keys.BIOME_MODIFIERS);
            for (String id : List.of("spawn_frog", "spawn_cost_frog", "spawn_norabbit")) mods.add(reg.getOrThrow(ResourceKey.create(NeoForgeRegistries.Keys.BIOME_MODIFIERS, ResourceLocation.parse("wf_presets:" + id))));
            desertHolder.value().modifiableBiomeInfo().applyBiomeModifiers(desertHolder, mods, worldgen);
            MobSpawnSettings desert = desertHolder.value().getMobSettings();
            String after = list(desert, MobCategory.CREATURE);
            System.out.printf("[WorldForge] spawns: mist creature=%s monster=%s; desert creature %s → %s%n", list(mist, MobCategory.CREATURE), list(mist, MobCategory.MONSTER), before, after);
            assertFalse(after.contains("rabbit"), "remove_spawns não removeu: " + after);
            assertTrue(after.contains("frog:7:1-2"), "add_spawns não adicionou na categoria natural (creature): " + after);
            assertTrue(list(desert, MobCategory.MONSTER).contains("husk"), "monstros do deserto preservados");
            assertNotNull(desert.getMobSpawnCost(EntityType.FROG), "add_spawn_costs não aplicou");
        });
    }
}
