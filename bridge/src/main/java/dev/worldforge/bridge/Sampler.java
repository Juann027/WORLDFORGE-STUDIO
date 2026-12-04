package dev.worldforge.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.core.QuartPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.level.LevelHeightAccessor;
import net.minecraft.world.level.chunk.ChunkGenerator;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.RandomState;

import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Amostragem nativa progressiva, cancelável e com cache.
 * <ul>
 * <li>Passadas aninhadas (mesma origem e extensão; passo dobra): 32² → 64² → 128². Cada passada reaproveita a anterior.</li>
 * <li>Por coluna: {@code getBaseHeight(OCEAN_FLOOR_WG)} (≈20% mais barato que {@code getBaseColumn}) + bioma do ruído.</li>
 * <li>Paralelismo: o próprio Minecraft chama o gerador de várias threads de worldgen ao mesmo tempo (fillFromNoise e
 *     getBaseHeight de estruturas). Mesmo assim o resultado paralelo é comparado ao serial em teste e
 *     {@code samplerThreads=1} desliga o paralelismo.</li>
 * <li>Cancelamento cooperativo: cada coluna confere a flag; tarefas na fila saem sem trabalhar.</li>
 * </ul>
 */
final class Sampler {
    /** Coluna amostrada. source: 'g' gerador (base, sem features), 'l' chunk carregado (blocos reais). */
    record Col(int height, boolean water, String surface, String biome, char source) {}

    /** Fonte de geração desacoplada de ServerLevel (testável). */
    record GenSource(String dimension, ChunkGenerator gen, RandomState rs, LevelHeightAccessor height, int seaLevel, String baseBlock, String fluidBlock, long key) {
        static GenSource of(String dimension, ChunkGenerator gen, RandomState rs, LevelHeightAccessor h, long seed) {
            String base = "minecraft:stone", fluid = "minecraft:water";
            if (gen instanceof NoiseBasedChunkGenerator n) {
                var s = n.generatorSettings().value();
                base = BuiltInRegistries.BLOCK.getKey(s.defaultBlock().getBlock()).toString();
                fluid = BuiltInRegistries.BLOCK.getKey(s.defaultFluid().getBlock()).toString();
            }
            // Revisão do worldgen = instância do gerador (muda ao recarregar o mundo/datapack) + seed + dimensão.
            long key = (((long) System.identityHashCode(gen)) << 32) ^ seed * 0x9E3779B97F4A7C15L ^ dimension.hashCode();
            return new GenSource(dimension, gen, rs, h, gen.getSeaLevel(), base, fluid, key);
        }
    }

    /** Lê colunas de chunks já carregados (no servidor real, na thread do servidor). Devolve só as encontradas. */
    interface LoadedReader { Map<Long, Col> read(long[] points, BooleanSupplier cancelled); }
    interface BooleanSupplier { boolean getAsBoolean(); }

    enum Mode {
        FAST(32), BALANCED(64), DETAILED(128);
        final int maxN;
        Mode(int maxN) { this.maxN = maxN; }
        static Mode parse(String s) {
            try { return valueOf(s.toUpperCase(Locale.ROOT)); } catch (RuntimeException e) { throw new BridgeException(400, "modo inválido: " + s + " (fast|balanced|detailed)"); }
        }
        long deadlineMs() { return switch (this) { case FAST -> 30_000; case BALANCED -> 90_000; case DETAILED -> 240_000; }; }
    }

    record Pass(int n, int step) {}
    record Plan(int originX, int originZ, int extent, List<Pass> passes) {}

    static final int COARSE_N = 32;

    /** Grade final: n ≤ maxN do modo, múltiplo de 32; passadas anteriores com n/2, n/4… até 32. Mesma origem em todas. */
    static Plan plan(int centerX, int centerZ, int size, int step, Mode mode) {
        size = Math.max(16, Math.min(Operations.MAX_SIZE, size));
        step = Math.max(1, step);
        int n = Math.max(COARSE_N, Math.min(mode.maxN, (int) Math.ceil(size / (double) step)));
        n = Math.min(mode.maxN, (n + COARSE_N - 1) / COARSE_N * COARSE_N);
        while (Integer.highestOneBit(n / COARSE_N) != n / COARSE_N) n -= COARSE_N; // n/32 potência de 2 → passadas aninhadas
        int fineStep = Math.max(step, (int) Math.ceil(size / (double) n));
        int extent = n * fineStep;
        List<Pass> passes = new ArrayList<>();
        for (int k = n; k >= COARSE_N; k /= 2) passes.add(0, new Pass(k, extent / k));
        return new Plan(centerX - extent / 2, centerZ - extent / 2, extent, passes);
    }

    // ---- cache global LRU (só resultados do gerador; chunks carregados mudam e não são cacheados) ----
    static final int CACHE_MAX = 200_000;
    private static final Map<Object, Col> CACHE = Collections.synchronizedMap(new LinkedHashMap<>(4096, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<Object, Col> e) { return size() > CACHE_MAX; }
    });
    private record Key(long gen, long point) {}
    static void clearCache() { CACHE.clear(); }
    static long point(int x, int z) { return ((long) x << 32) | (z & 0xffffffffL); }
    static int px(long p) { return (int) (p >> 32); }
    static int pz(long p) { return (int) p; }

    private static final int THREADS = Math.max(1, Integer.getInteger("worldforge.bridge.samplerThreads", Math.min(4, Math.max(1, Runtime.getRuntime().availableProcessors() - 2))));
    private static final ExecutorService POOL = Executors.newFixedThreadPool(THREADS, r -> {
        Thread t = new Thread(r, "WorldForge-Sampler-Gen");
        t.setDaemon(true);
        t.setPriority(Thread.MIN_PRIORITY);
        return t;
    });
    static int threads() { return THREADS; }

    /** Uma amostragem em andamento. Estado lido pelo HTTP enquanto a thread do job escreve. */
    static final class Job {
        final String id = UUID.randomUUID().toString().substring(0, 8);
        final GenSource src;
        final Plan plan;
        final Mode mode;
        final long startNs = System.nanoTime();
        final AtomicBoolean cancelled = new AtomicBoolean();
        final AtomicInteger done = new AtomicInteger();
        final int total;
        volatile String state = "running"; // running|done|cancelled|timeout|failed
        volatile String error;
        volatile String cancelReason;
        volatile int passDone = 0;
        volatile JsonObject latest;
        volatile long lastPollNs = System.nanoTime();
        /** Limite do modo (configurável em teste). Ao estourar, mantém a última passada completa e para. */
        volatile long deadlineMs;
        final JsonArray metrics = new JsonArray();
        private final Map<Long, Col> cols = new ConcurrentHashMap<>();
        private final LoadedReader loaded;

        Job(GenSource src, Plan plan, Mode mode, LoadedReader loaded) {
            this.src = src; this.plan = plan; this.mode = mode; this.loaded = loaded;
            this.total = plan.passes().stream().mapToInt(p -> p.n() * p.n()).sum();
            this.deadlineMs = mode.deadlineMs();
        }

        /** Também cancela se o editor parou de consultar (aba fechada, rede caiu): nada roda órfão. */
        boolean stop() {
            if (!cancelled.get() && System.nanoTime() - lastPollNs > 15_000_000_000L) cancel("abandonada: o editor parou de consultar por 15 s");
            if (!cancelled.get() && elapsedMs() > deadlineMs) { state = "timeout"; cancel("limite do modo " + mode.name().toLowerCase(Locale.ROOT) + " (" + deadlineMs / 1000 + " s) atingido"); }
            return cancelled.get();
        }
        void cancel(String reason) { if (cancelled.compareAndSet(false, true)) cancelReason = reason; }
        long elapsedMs() { return (System.nanoTime() - startNs) / 1_000_000; }

        /** Executa todas as passadas na thread chamadora; o trabalho pesado vai para o POOL. */
        void run() {
            try {
                for (int pi = 0; pi < plan.passes().size(); pi++) {
                    if (stop()) break;
                    runPass(pi);
                }
                if (state.equals("running")) state = cancelled.get() ? "cancelled" : "done";
            } catch (Throwable t) {
                state = "failed";
                error = t.getClass().getSimpleName() + ": " + t.getMessage();
                WorldForgeBridge.LOG.warn("[WorldForge] amostra {} falhou", id, t);
            }
        }

        private void runPass(int pi) throws InterruptedException {
            Pass pass = plan.passes().get(pi);
            long t0 = System.nanoTime();
            int n = pass.n();
            long[] pts = new long[n * n];
            List<Long> pending = new ArrayList<>();
            for (int k = 0; k < pts.length; k++) {
                pts[k] = point(plan.originX() + (k % n) * pass.step(), plan.originZ() + (k / n) * pass.step());
                if (cols.containsKey(pts[k])) done.incrementAndGet(); else pending.add(pts[k]);
            }
            int reused = pts.length - pending.size();
            // 1) chunks carregados: blocos reais, nenhuma geração.
            int fromLoaded = 0;
            long tl = System.nanoTime();
            if (loaded != null && !pending.isEmpty()) {
                Map<Long, Col> got = loaded.read(pending.stream().mapToLong(Long::longValue).toArray(), this::stop);
                cols.putAll(got);
                fromLoaded = got.size();
                done.addAndGet(fromLoaded);
                pending.removeIf(got::containsKey);
            }
            long loadedMs = (System.nanoTime() - tl) / 1_000_000;
            // 2) cache global.
            int hits = 0;
            for (Iterator<Long> it = pending.iterator(); it.hasNext(); ) {
                long p = it.next();
                Col c = CACHE.get(new Key(src.key(), p));
                if (c != null) { cols.put(p, c); hits++; done.incrementAndGet(); it.remove(); }
            }
            // 3) gerador em paralelo, em lotes pequenos para cancelar rápido.
            long tg = System.nanoTime();
            int generated = pending.size();
            if (!pending.isEmpty() && !stop()) {
                int batch = 32;
                List<Future<?>> fs = new ArrayList<>();
                for (int i = 0; i < pending.size(); i += batch) {
                    List<Long> part = pending.subList(i, Math.min(pending.size(), i + batch));
                    fs.add(POOL.submit(() -> {
                        for (long p : part) {
                            if (stop()) return;
                            Col c = generate(src, px(p), pz(p));
                            cols.put(p, c);
                            CACHE.put(new Key(src.key(), p), c);
                            done.incrementAndGet();
                        }
                    }));
                }
                for (Future<?> f : fs) {
                    try { f.get(); } catch (ExecutionException e) { throw new RuntimeException(e.getCause()); }
                }
            }
            long genMs = (System.nanoTime() - tg) / 1_000_000;
            if (stop()) return;
            JsonObject m = new JsonObject();
            m.addProperty("pass", pi + 1);
            m.addProperty("n", n);
            m.addProperty("step", pass.step());
            m.addProperty("points", pts.length);
            m.addProperty("reused", reused);
            m.addProperty("loaded", fromLoaded);
            m.addProperty("cacheHits", hits);
            m.addProperty("generated", generated);
            m.addProperty("loadedMs", loadedMs);
            m.addProperty("generatorMs", genMs);
            m.addProperty("msPerGeneratedColumn", generated == 0 ? 0 : Math.round(genMs * 1000.0 / generated) / 1000.0);
            m.addProperty("passMs", (System.nanoTime() - t0) / 1_000_000);
            m.addProperty("threads", THREADS);
            metrics.add(m);
            latest = toJson(pts, n, pass.step(), pi + 1);
            passDone = pi + 1;
        }

        private JsonObject toJson(long[] pts, int n, int step, int pass) {
            int[] h = new int[pts.length], w = new int[pts.length], b = new int[pts.length], s = new int[pts.length];
            Map<String, Integer> bp = new LinkedHashMap<>(), sp = new LinkedHashMap<>();
            int loadedCount = 0;
            for (int k = 0; k < pts.length; k++) {
                Col c = cols.get(pts[k]);
                h[k] = c.height(); w[k] = c.water() ? 1 : 0;
                b[k] = bp.computeIfAbsent(c.biome(), x -> bp.size());
                s[k] = sp.computeIfAbsent(c.surface(), x -> sp.size());
                if (c.source() == 'l') loadedCount++;
            }
            JsonObject o = new JsonObject();
            o.addProperty("source", "native");
            o.addProperty("dimension", src.dimension());
            o.addProperty("originX", plan.originX());
            o.addProperty("originZ", plan.originZ());
            o.addProperty("step", step);
            o.addProperty("width", n);
            o.addProperty("depth", n);
            o.addProperty("seaLevel", src.seaLevel());
            o.add("heights", arr(h));
            o.add("water", arr(w));
            o.add("biomePalette", keys(bp));
            o.add("biomes", arr(b));
            o.add("surfacePalette", keys(sp));
            o.add("surface", arr(s));
            o.addProperty("surfaceSource", loadedCount == 0 ? "base" : loadedCount == pts.length ? "loaded" : "mixed:" + loadedCount);
            o.addProperty("pass", pass);
            o.addProperty("passes", plan.passes().size());
            o.addProperty("partial", pass < plan.passes().size());
            return o;
        }

        JsonObject status(int havePass) {
            JsonObject o = new JsonObject();
            o.addProperty("id", id);
            o.addProperty("state", state);
            o.addProperty("mode", mode.name().toLowerCase(Locale.ROOT));
            o.addProperty("progress", Math.min(1.0, done.get() / (double) total));
            o.addProperty("pass", passDone);
            o.addProperty("passes", plan.passes().size());
            o.addProperty("elapsedMs", elapsedMs());
            o.addProperty("threads", THREADS);
            if (error != null) o.addProperty("error", error);
            if (cancelReason != null) o.addProperty("cancelReason", cancelReason);
            o.add("metrics", metrics);
            if (latest != null && passDone > havePass) o.add("sample", latest);
            return o;
        }
    }

    /** Uma coluna pelo gerador: altura do terreno base (sem fluidos/features), água = terreno abaixo do nível do mar. */
    static Col generate(GenSource s, int x, int z) {
        int top = s.gen().getBaseHeight(x, z, Heightmap.Types.OCEAN_FLOOR_WG, s.height(), s.rs()) - 1;
        boolean water = top < s.seaLevel() - 1;
        var biome = s.gen().getBiomeSource().getNoiseBiome(QuartPos.fromBlock(x), QuartPos.fromBlock(Math.max(top, s.seaLevel())), QuartPos.fromBlock(z), s.rs().sampler());
        return new Col(top, water, s.baseBlock(), biome.unwrapKey().map(k -> k.location().toString()).orElse("?"), 'g');
    }

    static JsonArray arr(int[] a) { JsonArray j = new JsonArray(a.length); for (int v : a) j.add(v); return j; }
    static JsonArray keys(Map<String, Integer> m) { JsonArray j = new JsonArray(); m.keySet().forEach(j::add); return j; }
}
