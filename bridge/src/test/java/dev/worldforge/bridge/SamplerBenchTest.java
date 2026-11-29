package dev.worldforge.bridge;

import net.minecraft.world.level.NoiseColumn;
import net.minecraft.world.level.levelgen.Heightmap;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

import java.util.concurrent.*;
import java.util.stream.IntStream;

/** Benchmark de métodos por coluna (gradlew test -Pwf.bench=true --tests '*SamplerBench*'). */
@EnabledIfSystemProperty(named = "wf.bench", matches = "true")
class SamplerBenchTest {
    @Test
    void columnMethods() throws Exception {
        TestWorlds w = new TestWorlds(TestWorlds.defaultPack());
        for (String dim : new String[]{"wf_islands:islands", "minecraft:overworld"}) {
            TestWorlds.Gen g = w.gen(dim, 1337L);
            int n = 24, step = 16, pts = n * n;
            g.gen().getBaseHeight(0, 0, Heightmap.Types.OCEAN_FLOOR_WG, g.height(), g.rs()); // aquecimento
            long t0 = System.nanoTime();
            for (int k = 0; k < pts; k++) { NoiseColumn c = g.gen().getBaseColumn(k % n * step, k / n * step, g.height(), g.rs()); c.getBlock(64); }
            long a = System.nanoTime() - t0;
            t0 = System.nanoTime();
            for (int k = 0; k < pts; k++) g.gen().getBaseHeight(k % n * step + 1, k / n * step + 1, Heightmap.Types.OCEAN_FLOOR_WG, g.height(), g.rs());
            long b = System.nanoTime() - t0;
            t0 = System.nanoTime();
            for (int k = 0; k < pts; k++) {
                g.gen().getBaseHeight(k % n * step + 2, k / n * step + 2, Heightmap.Types.OCEAN_FLOOR_WG, g.height(), g.rs());
                g.gen().getBaseHeight(k % n * step + 2, k / n * step + 2, Heightmap.Types.WORLD_SURFACE_WG, g.height(), g.rs());
            }
            long c = System.nanoTime() - t0;
            t0 = System.nanoTime();
            for (int k = 0; k < pts; k++) g.gen().getBiomeSource().getNoiseBiome((k % n * step) >> 2, 16, (k / n * step) >> 2, g.rs().sampler());
            long bio = System.nanoTime() - t0;
            net.minecraft.world.level.LevelHeightAccessor clip = net.minecraft.world.level.LevelHeightAccessor.create(g.height().getMinBuildHeight(), 160 - g.height().getMinBuildHeight());
            int same = 0;
            t0 = System.nanoTime();
            for (int k = 0; k < pts; k++) {
                int a1 = g.gen().getBaseHeight(k % n * step + 1, k / n * step + 1, Heightmap.Types.OCEAN_FLOOR_WG, clip, g.rs());
                if (a1 == g.gen().getBaseHeight(k % n * step + 1, k / n * step + 1, Heightmap.Types.OCEAN_FLOOR_WG, g.height(), g.rs())) same++;
            }
            long clipBoth = System.nanoTime() - t0;
            t0 = System.nanoTime();
            for (int k = 0; k < pts; k++) g.gen().getBaseHeight(k % n * step + 5, k / n * step + 5, Heightmap.Types.OCEAN_FLOOR_WG, clip, g.rs());
            long clipOnly = System.nanoTime() - t0;
            System.out.printf("[BENCH] %s clip y<160: %.2f ms/col, iguais ao completo %d/%d%n", dim, clipOnly / 1e6 / pts, same, pts);
            ExecutorService pool = Executors.newFixedThreadPool(4);
            t0 = System.nanoTime();
            pool.invokeAll(IntStream.range(0, 4).<Callable<Void>>mapToObj(part -> () -> {
                for (int k = part; k < pts; k += 4) g.gen().getBaseHeight(k % n * step + 3, k / n * step + 3, Heightmap.Types.OCEAN_FLOOR_WG, g.height(), g.rs());
                return null; }).toList());
            long d = System.nanoTime() - t0;
            pool.shutdown();
            System.out.printf("[BENCH] %s ms/coluna: baseColumn=%.2f baseHeight=%.2f 2xbaseHeight=%.2f biome=%.3f baseHeight×4thr=%.2f (pts=%d)%n",
                dim, a / 1e6 / pts, b / 1e6 / pts, c / 1e6 / pts, bio / 1e6 / pts, d / 1e6 / pts, pts);
        }
    }
}
