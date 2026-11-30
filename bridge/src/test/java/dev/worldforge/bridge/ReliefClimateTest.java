package dev.worldforge.bridge;

import com.google.gson.JsonObject;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.level.LevelHeightAccessor;
import net.minecraft.world.level.biome.Climate;
import net.minecraft.world.level.levelgen.DensityFunction;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.RandomState;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 0.8.3: Advanced Terrain pelos codecs e geradores REAIS. Relevo: altura do NoiseBasedChunkGenerator = superfície do preset
 * (router continents real) + deslocamento da density function encadeada `relief_<último>` (registry real). Clima: router de
 * erosão com ruído próprio e intervalo explícito por bioma respeitado; biomas subterrâneos da 0.8.2 preservados.
 */
class ReliefClimateTest {
    @Test
    void reliefAndClimateInRealGenerator() throws Exception {
        JsonObject exp = StructuresTest.expect().getAsJsonObject("relief");
        WorldgenPresetsTest.withPack((worldgen, stems) -> {
            NoiseBasedChunkGenerator gen = (NoiseBasedChunkGenerator) stems.get(ResourceLocation.parse("wf_presets:" + exp.get("dim").getAsString())).generator();
            var settings = gen.generatorSettings().value();
            RandomState rs = RandomState.create(settings, worldgen.lookupOrThrow(Registries.NOISE), 1337L);
            LevelHeightAccessor h = LevelHeightAccessor.create(settings.noiseSettings().minY(), settings.noiseSettings().height());
            DensityFunction.Visitor wire = new DensityFunction.Visitor() {
                public DensityFunction apply(DensityFunction f) { return f; }
                public DensityFunction.NoiseHolder visitNoise(DensityFunction.NoiseHolder n) { return new DensityFunction.NoiseHolder(n.noiseData(), rs.getOrCreateNoise(n.noiseData().unwrapKey().orElseThrow())); }
            };
            DensityFunction offset = worldgen.registryOrThrow(Registries.DENSITY_FUNCTION).get(ResourceLocation.parse(exp.get("last").getAsString()));
            assertNotNull(offset, "density function encadeada não carregou");
            offset = offset.mapAll(wire);
            DensityFunction cont = rs.router().continents();
            double h0 = exp.get("h0").getAsDouble(), amp = exp.get("amp").getAsDouble(), floor = exp.get("floor").getAsDouble();
            int sea = exp.get("seaLevel").getAsInt();
            List<Double> errWith = new ArrayList<>(), errWithout = new ArrayList<>();
            int big = 0;
            String explicit = exp.get("explicit").getAsString(), caveBiome = exp.get("caveBiome").getAsString();
            double eMin = exp.get("erosionMin").getAsDouble(), loE = 9, hiE = -9;
            int inBox = 0, inBoxOk = 0, explicitN = 0, explicitBad = 0, deepN = 0, deepOk = 0;
            Set<String> seen = new TreeSet<>();
            for (int i = 0; i < 24; i++) for (int j = 0; j < 24; j++) {
                int x = -2048 + i * 176, z = -2048 + j * 176;
                var ctx = new DensityFunction.SinglePointContext(x, 0, z);
                double off = offset.compute(ctx), s = cont.compute(ctx);
                int top = gen.getBaseHeight(x, z, Heightmap.Types.OCEAN_FLOOR_WG, h, rs) - 1;
                double surf = h0 + amp * s;
                if (surf > floor + 4 && surf + off > floor + 4) {
                    errWith.add(Math.abs(top - (surf + off))); errWithout.add(Math.abs(top - surf));
                    if (Math.abs(off) > 6) big++;
                }
                // Clima no ponto de superfície (quart acima do terreno).
                int qy = (Math.max(top, sea) + 2) >> 2;
                Climate.TargetPoint tp = rs.sampler().sample(x >> 2, qy, z >> 2);
                double ero = Climate.unquantizeCoord(tp.erosion()), c = Climate.unquantizeCoord(tp.continentalness()), dep = Climate.unquantizeCoord(tp.depth());
                loE = Math.min(loE, ero); hiE = Math.max(hiE, ero);
                String b = gen.getBiomeSource().getNoiseBiome(x >> 2, qy, z >> 2, rs.sampler()).unwrapKey().orElseThrow().location().toString();
                seen.add(b);
                if (b.equals(explicit)) { explicitN++; if (ero < eMin - 0.03) explicitBad++; }
                if (ero > eMin + 0.03 && c > 0.35 && dep < 0.2) { inBox++; if (b.equals(explicit)) inBoxOk++; }
                if (top - 60 > h.getMinBuildHeight() + 8) {
                    deepN++;
                    String d = gen.getBiomeSource().getNoiseBiome(x >> 2, (top - 60) >> 2, z >> 2, rs.sampler()).unwrapKey().orElseThrow().location().toString();
                    if (d.equals(caveBiome)) deepOk++;
                }
            }
            Collections.sort(errWith); Collections.sort(errWithout);
            double mWith = errWith.get(errWith.size() / 2), mWithout = errWithout.get(errWithout.size() / 2);
            System.out.printf("[WorldForge] relevo: %d pontos, mediana |Δ| com modificadores %.2f, sem %.2f, |offset|>6 em %d%n", errWith.size(), mWith, mWithout, big);
            System.out.printf("[WorldForge] clima: erosão %.2f..%.2f, %s: %d (fora da faixa %d), caixa %d/%d; subterrâneo %d/%d; biomas %s%n", loE, hiE, explicit, explicitN, explicitBad, inBoxOk, inBox, deepOk, deepN, seen);
            assertTrue(errWith.size() > 100 && big > 30, "modificadores sem efeito");
            assertTrue(mWith <= 2.5, "altura real ≠ preset + modificadores");
            assertTrue(mWithout > 2 * mWith, "relevo real ignora os modificadores");
            assertTrue(loE < 0 && hiE > eMin, "erosão sem variação");
            assertTrue(explicitN > 0 && explicitBad == 0, "intervalo explícito de erosão desrespeitado");
            assertTrue(inBox > 0 && inBoxOk == inBox, "bioma explícito não vence dentro da caixa");
            assertTrue(deepN > 100 && deepOk == deepN, "biomas subterrâneos da 0.8.2 não preservados");
        });
    }
}
