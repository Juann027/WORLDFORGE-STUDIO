package dev.worldforge.bridge;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.mojang.serialization.JsonOps;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.level.dimension.DimensionType;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 0.8.4: Dimension Properties pelos codecs REAIS. (1) O validador do editor concorda com DimensionType.DIRECT_CODEC em cada
 * caso (presets válidos + violações de faixa/tipo/guardY). (2) Os dimension_type exportados carregam no registry com os
 * valores dos presets e min_y/height iguais aos do noise_settings de cada dimensão.
 */
class DimensionPropertiesTest {
    @Test
    void codecAgreesWithEditorValidator() throws Exception {
        JsonObject exp = StructuresTest.expect().getAsJsonObject("dimType");
        int n = 0;
        for (JsonElement e : exp.getAsJsonArray("cases")) {
            JsonObject c = e.getAsJsonObject();
            var r = DimensionType.DIRECT_CODEC.parse(JsonOps.INSTANCE, c.get("json"));
            boolean ok = r.result().isPresent();
            System.out.printf("[WorldForge] dimension_type caso %d: codec %s, editor %s%s%n", n++, ok, c.get("ok").getAsBoolean(), r.error().map((x) -> " (" + x.message() + ")").orElse(""));
            assertEquals(c.get("ok").getAsBoolean(), ok, "editor e codec discordam: " + c.get("json"));
        }
    }

    @Test
    void exportedTypesLoadInRegistry() throws Exception {
        JsonObject fixed = StructuresTest.expect().getAsJsonObject("dimType").getAsJsonObject("fixed");
        WorldgenPresetsTest.withPack((worldgen, stems) -> {
            var types = worldgen.registryOrThrow(Registries.DIMENSION_TYPE);
            int checked = 0;
            for (var en : stems.entrySet()) {
                ResourceLocation id = en.getKey().location();
                if (!id.getNamespace().equals("wf_presets")) continue;
                DimensionType t = en.getValue().type().value();
                assertSame(types.get(id), t, "dimension_type não é o próprio: " + id);
                var ns = ((NoiseBasedChunkGenerator) en.getValue().generator()).generatorSettings().value().noiseSettings();
                assertEquals(ns.minY(), t.minY(), "min_y fora de sincronia: " + id);
                assertEquals(ns.height(), t.height(), "height fora de sincronia: " + id);
                if (fixed.has(id.getPath())) assertEquals(fixed.get(id.getPath()).getAsLong(), t.fixedTime().orElseThrow(), "fixed_time: " + id);
                else assertTrue(t.fixedTime().isEmpty(), "fixed_time inesperado (legado alterado?): " + id);
                checked++;
            }
            DimensionType nether = types.get(ResourceLocation.parse("wf_presets:mountains"));
            assertTrue(nether.ultraWarm() && nether.hasCeiling() && !nether.bedWorks() && nether.respawnAnchorWorks() && nether.piglinSafe());
            assertEquals(8.0, nether.coordinateScale());
            assertEquals(ResourceLocation.parse("minecraft:the_nether"), nether.effectsLocation());
            assertEquals(15, nether.monsterSpawnBlockLightLimit());
            DimensionType end = types.get(ResourceLocation.parse("wf_presets:floating_islands"));
            assertFalse(end.hasSkyLight()); assertEquals(256, end.logicalHeight());
            DimensionType legacy = types.get(ResourceLocation.parse("wf_presets:continents"));
            assertTrue(legacy.hasSkyLight() && legacy.bedWorks() && legacy.natural() && legacy.logicalHeight() == legacy.height());
            System.out.printf("[WorldForge] dimension_type: %d dimensões conferidas no registry%n", checked);
            assertEquals(7, checked);
        });
    }
}
