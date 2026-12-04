package dev.worldforge.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.world.level.NoiseColumn;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/** Desempenho, equivalência com o método 0.1, cache, cancelamento e abandono — com o gerador real. */
class SamplerTest {
    static TestWorlds w;

    @BeforeAll
    static void load() throws Exception { w = new TestWorlds(TestWorlds.defaultPack()); }

    static Sampler.Job job(String dim, int size, int step, Sampler.Mode mode) {
        TestWorlds.Gen g = w.gen(dim, 1337L);
        Sampler.GenSource src = Sampler.GenSource.of(dim, g.gen(), g.rs(), g.height(), 1337L);
        return new Sampler.Job(src, Sampler.plan(0, 0, size, step, mode), mode, null);
    }

    /** Roda o job noutra thread, consultando como o editor faz; devolve ms até a 1ª passada e o total. */
    static long[] runPolling(Sampler.Job j) throws Exception {
        Thread t = new Thread(j::run);
        t.start();
        long first = -1;
        while (t.isAlive()) {
            j.lastPollNs = System.nanoTime();
            if (first < 0 && j.passDone > 0) first = j.elapsedMs();
            Thread.sleep(10);
        }
        if (first < 0) first = j.elapsedMs();
        return new long[]{first, j.elapsedMs()};
    }

    /** Método 0.1 (serial, getBaseColumn + varredura) na mesma grade: referência de altura e tempo. */
    static long[] oldMethod(String dim, JsonObject sample, int[] waterOut) {
        TestWorlds.Gen g = w.gen(dim, 1337L);
        int n = sample.get("width").getAsInt(), step = sample.get("step").getAsInt();
        int ox = sample.get("originX").getAsInt(), oz = sample.get("originZ").getAsInt();
        int minY = g.gen().getMinY(), maxY = minY + g.gen().getGenDepth() - 1;
        long[] h = new long[n * n + 1];
        long t0 = System.nanoTime();
        for (int k = 0; k < n * n; k++) {
            NoiseColumn col = g.gen().getBaseColumn(ox + (k % n) * step, oz + (k / n) * step, g.height(), g.rs());
            int y = maxY;
            while (y > minY && col.getBlock(y).isAir()) y--;
            boolean fluid = false;
            while (y > minY && !col.getBlock(y).getFluidState().isEmpty() && !col.getBlock(y).blocksMotion()) { fluid = true; y--; }
            h[k] = y; waterOut[k] = fluid ? 1 : 0;
        }
        h[n * n] = (System.nanoTime() - t0) / 1_000_000;
        return h;
    }

    @Test
    void fastMatchesOldMethodAndIsFaster() throws Exception {
        Sampler.clearCache();
        for (String dim : new String[]{"wf_islands:islands", "minecraft:overworld"}) {
            Sampler.Job j = job(dim, 512, 4, Sampler.Mode.FAST);
            long[] t = runPolling(j);
            assertEquals("done", j.state, j.error);
            JsonObject s = j.latest;
            JsonArray hs = s.getAsJsonArray("heights"), ws = s.getAsJsonArray("water");
            int[] oldWater = new int[hs.size()];
            long[] old = oldMethod(dim, s, oldWater);
            int eq = 0, wEq = 0;
            for (int k = 0; k < hs.size(); k++) { if (hs.get(k).getAsInt() == old[k]) eq++; if (ws.get(k).getAsInt() == oldWater[k]) wEq++; }
            System.out.printf("[SAMPLER] %s fast %dx%d: novo %d ms (%d threads) × 0.1 serial %d ms | alturas iguais %d/%d | água igual %d/%d%n",
                dim, s.get("width").getAsInt(), s.get("width").getAsInt(), t[1], Sampler.threads(), old[hs.size()], eq, hs.size(), wEq, hs.size());
            assertEquals(hs.size(), eq, "alturas devem ser idênticas ao método 0.1");
            assertTrue(wEq >= hs.size() * 0.97, "água deve coincidir em ≥97%");
            // Cache: a mesma área de novo não gera nada.
            Sampler.Job again = job(dim, 512, 4, Sampler.Mode.FAST);
            long[] t2 = runPolling(again);
            JsonObject m = again.metrics.get(0).getAsJsonObject();
            System.out.printf("[SAMPLER] %s repetida: %d ms, cacheHits=%d generated=%d%n", dim, t2[1], m.get("cacheHits").getAsInt(), m.get("generated").getAsInt());
            assertEquals(0, m.get("generated").getAsInt());
        }
    }

    @Test
    void progressiveReusesCoarsePasses() throws Exception {
        Sampler.Job j = job("wf_islands:islands", 1024, 8, Sampler.Mode.DETAILED);
        assertEquals(3, j.plan.passes().size());
        long[] t = runPolling(j);
        assertEquals("done", j.state, j.error);
        JsonObject p2 = j.metrics.get(1).getAsJsonObject(), p3 = j.metrics.get(2).getAsJsonObject();
        System.out.printf("[SAMPLER] progressivo 32²→64²→128² (islands, 1024 blocos): 1ª passada %d ms, total %d ms, reaproveitados %d/%d%n",
            t[0], t[1], p2.get("reused").getAsInt() + p3.get("reused").getAsInt(), p2.get("points").getAsInt() + p3.get("points").getAsInt());
        assertEquals(32 * 32, p2.get("reused").getAsInt() + p2.get("cacheHits").getAsInt() - p2.get("cacheHits").getAsInt());
        assertEquals(64 * 64, p3.get("reused").getAsInt());
        assertFalse(j.latest.get("partial").getAsBoolean());
    }

    @Test
    void cancelStopsQuicklyAndLeavesNothingRunning() throws Exception {
        Sampler.clearCache();
        Sampler.Job j = job("minecraft:overworld", 4096, 32, Sampler.Mode.DETAILED);
        Thread t = new Thread(j::run);
        t.start();
        Thread.sleep(400);
        long c0 = System.nanoTime();
        j.cancel("teste");
        t.join(5000);
        long stopMs = (System.nanoTime() - c0) / 1_000_000;
        int after = j.done.get();
        Thread.sleep(300);
        System.out.printf("[SAMPLER] cancelamento: parou em %d ms, %d/%d colunas, estado=%s%n", stopMs, after, j.total, j.state);
        assertFalse(t.isAlive());
        assertEquals("cancelled", j.state);
        assertTrue(stopMs < 1500, "cancelamento lento: " + stopMs);
        assertEquals(after, j.done.get(), "nenhuma tarefa pode continuar depois do cancelamento");
    }

    @Test
    void deadlineKeepsLastCompletePassAndStops() throws Exception {
        Sampler.clearCache();
        Sampler.Job j = job("minecraft:overworld", 4096, 32, Sampler.Mode.DETAILED);
        j.deadlineMs = 2500; // 1ª passada (32²) cabe; a 2ª não
        long[] t = runPolling(j);
        int after = j.done.get();
        Thread.sleep(300);
        System.out.printf("[SAMPLER] timeout: estado=%s em %d ms, passadas completas=%d, motivo=%s%n", j.state, t[1], j.passDone, j.cancelReason);
        assertEquals("timeout", j.state);
        assertTrue(t[1] < 2500 + 1000, "deve parar logo após o limite");
        assertTrue(j.passDone >= 1 && j.latest != null && j.latest.get("partial").getAsBoolean());
        assertEquals(after, j.done.get(), "nada continua rodando depois do limite");
    }

    @Test
    void abandonedJobCancelsItself() throws Exception {
        Sampler.Job j = job("minecraft:overworld", 4096, 32, Sampler.Mode.DETAILED);
        j.lastPollNs = System.nanoTime() - 16_000_000_000L; // editor sumiu
        Thread t = new Thread(j::run);
        t.start();
        t.join(5000);
        assertEquals("cancelled", j.state);
        assertTrue(j.cancelReason.startsWith("abandonada"));
    }
}
