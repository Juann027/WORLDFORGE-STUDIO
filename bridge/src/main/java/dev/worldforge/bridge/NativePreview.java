package dev.worldforge.bridge;

import com.google.gson.JsonObject;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.FullChunkStatus;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.level.TicketType;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.GameRules;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.material.Fluid;
import net.minecraft.world.level.material.FluidState;
import net.minecraft.world.level.storage.LevelResource;
import net.minecraft.world.phys.Vec3;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;
import java.util.function.LongPredicate;
import net.minecraft.world.ticks.LevelTicks;

/** Server-thread owned ticket and arrival state. HTTP and client threads only publish intent/read snapshots. */
public final class NativePreview {
    private static final TicketType<Long> ARRIVAL = TicketType.create("worldforge_preview", Comparator.<Long>naturalOrder(), 2400);
    private static final ConcurrentLinkedQueue<Session> RETIRED = new ConcurrentLinkedQueue<>();
    private static volatile Session active;

    private record FluidUpdate(ServerLevel level, BlockPos pos, Fluid type) {}

    static final class Session {
        final String world;
        final ResourceKey<Level> destination;
        final PreviewBudget budget;
        final long started = System.nanoTime();
        final long id = started;
        final List<ChunkPos> candidates = new ArrayList<>();
        final PreviewFluidQueue<FluidUpdate> fluidUpdates = new PreviewFluidQueue<>();
        final int x, z;
        volatile MinecraftServer server;
        volatile GameRules rules;
        volatile String phase = "preparing";
        volatile String error;
        volatile BlockPos landing;
        volatile boolean received, stopping;
        volatile int render, clientLoaded;
        volatile long lastTick;
        volatile int generated, generatedAtEntry;
        volatile JsonObject metrics = new JsonObject();
        private ServerLevel level;
        private ServerPlayer player;
        private ChunkPos ticket;
        private int requested, completed, next, ticks;
        private boolean oldGravity, holding;
        private long readyMs;
        private int initialLoaded;
        private double mspt;
        private int queue;
        private int fluidBudgetTick = -1;
        private int fluidUpdatesProcessed;

        Session(String world, ResourceLocation dimension, int x, int z, PreviewBudget budget) {
            this.world = world;
            this.destination = ResourceKey.create(Registries.DIMENSION, dimension);
            this.x=x; this.z=z; this.budget=budget;
            this.render=budget.adaptive()?2:budget.render();
            int cx=x>>4, cz=z>>4;
            for (int dz=-1;dz<=1;dz++) for(int dx=-1;dx<=1;dx++) candidates.add(new ChunkPos(cx+dx,cz+dz));
            candidates.sort(Comparator.comparingInt(p->Math.abs(p.x-cx)+Math.abs(p.z-cz)));
        }

        long elapsed() { return TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-started); }

        void releaseTicket() {
            if (ticket != null && level != null) level.getChunkSource().removeRegionTicket(ARRIVAL,ticket,0,id);
            ticket=null;
        }

        void release() {
            releaseTicket();
            if (holding && player != null) player.setNoGravity(oldGravity);
            holding=false;
        }

        void discardWork() {
            fluidUpdates.clear();
            release();
        }

        boolean wasNoGravity() { return oldGravity; }

        void fail(String text) {
            error=text;
            phase="failed";
            discardWork();
        }

        void publish() {
            JsonObject json=new JsonObject();
            json.addProperty("profile",budget.profile());
            json.addProperty("fluids",budget.fluids());
            json.addProperty("requested",requested);
            json.addProperty("completed",completed);
            json.addProperty("pending",ticket==null||landing!=null?0:1);
            json.addProperty("mainQueue",queue);
            json.addProperty("mspt",Math.round(mspt*10)/10.0);
            double target=server.tickRateManager().tickrate();
            json.addProperty("tps",Math.round(Math.min(target, 1000/Math.max(1,mspt))*10)/10.0);
            json.addProperty("render",render);
            json.addProperty("simulation",simulation(this));
            json.addProperty("clientChunks",clientLoaded);
            json.addProperty("elapsedMs",readyMs==0?elapsed():readyMs);
            json.addProperty("initialLoaded",initialLoaded);
            json.addProperty("generated",generated);
            json.addProperty("generatedAtEntry",generatedAtEntry);
            json.addProperty("overloaded",budget.overloaded(mspt,queue));
            if (landing!=null) {
                json.addProperty("x",landing.getX()); json.addProperty("y",landing.getY()); json.addProperty("z",landing.getZ());
            }
            metrics=json;
        }

        void tick() {
            lastTick=System.nanoTime();
            try {
                if (stopping) { discardWork(); return; }
                if (phase.equals("failed")) return;
                if (!phase.equals("ready") && elapsed()>120_000) { fail("Tempo limite preparando o terreno. A sessão pode ser encerrada."); return; }
                if (level==null) level=server.getLevel(destination);
                if (level==null) { fail("A dimensão solicitada não está registrada no mundo de preview."); return; }
                var chunks=level.getChunkSource();
                mspt=server.getAverageTickTimeNanos()/1_000_000.0;
                queue=chunks.getPendingTasksCount();
                if (phase.equals("preparing")) {
                    if (server.getPlayerList().getPlayers().isEmpty()) return;
                    if (ticket==null) {
                        if (next>=candidates.size()) { fail("Nenhuma superfície segura nos nove chunks do destino. Escolha outro X/Z."); return; }
                        if (requested>0 && budget.adaptive() && budget.overloaded(mspt,queue)) return;
                        ticket=candidates.get(next++);
                        chunks.addRegionTicket(ARRIVAL,ticket,0,id);
                        requested++;
                    } else {
                        LevelChunk chunk=chunks.getChunkNow(ticket.x,ticket.z);
                        if (chunk!=null && chunk.getFullStatus().isOrAfter(FullChunkStatus.FULL)) {
                            completed++;
                            BlockPos pos=safeLanding(chunk,level,x,z);
                            if (pos==null) releaseTicket();
                            else {
                                player=server.getPlayerList().getPlayers().getFirst();
                                oldGravity=player.isNoGravity();
                                holding=true;
                                initialLoaded=chunks.getLoadedChunksCount();
                                phase="arriving";
                                player.teleportTo(level,pos.getX()+0.5,pos.getY(),pos.getZ()+0.5,player.getYRot(),player.getXRot());
                                player.setNoGravity(true);
                                player.setDeltaMovement(Vec3.ZERO);
                                landing=pos;
                            }
                        }
                    }
                } else if (phase.equals("arriving")) {
                    if (received) {
                        var pos=landing;
                        if(player!=null && pos!=null && Math.abs(player.getY()-pos.getY())>0.5)
                            player.teleportTo(level,pos.getX()+0.5,pos.getY(),pos.getZ()+0.5,player.getYRot(),player.getXRot());
                        release();
                        phase="ready";
                        readyMs=elapsed();
                        generatedAtEntry=generated;
                    } else if (player!=null) player.setDeltaMovement(Vec3.ZERO);
                } else if (phase.equals("ready") && ++ticks%20==0) {
                    int minimumRing=(2*render-1)*(2*render-1);
                    render=budget.nextView(render,mspt,queue,clientLoaded>=minimumRing);
                }
            } catch (RuntimeException e) {
                fail("Preparação do preview falhou: "+e);
                WorldForgeBridge.LOG.error("[WorldForge] Entrada no preview falhou",e);
            } finally {
                publish();
            }
        }
    }

    private static BlockPos safeLanding(LevelChunk chunk, ServerLevel level, int x, int z) {
        var columns=new ArrayList<BlockPos>(256);
        for(int dz=0;dz<16;dz++) for(int dx=0;dx<16;dx++) columns.add(chunk.getPos().getBlockAt(dx,0,dz));
        columns.sort(Comparator.comparingInt(p->Math.abs(p.getX()-x)+Math.abs(p.getZ()-z)));
        BlockPos waterLanding=null;
        for (BlockPos column:columns) {
            int cx=column.getX(), cz=column.getZ();
            int y=Math.min(level.getMaxBuildHeight()-2,chunk.getHeight(Heightmap.Types.MOTION_BLOCKING_NO_LEAVES,cx&15,cz&15)+1);
            BlockPos feet=new BlockPos(cx,y,cz);
            if(y<=level.getMinBuildHeight() || !level.getWorldBorder().isWithinBounds(feet)) continue;
            BlockPos floor=feet.below();
            var base=chunk.getBlockState(floor);
            if (!chunk.getBlockState(feet).isAir() || !chunk.getBlockState(feet.above()).isAir()) continue;
            if (waterLanding==null && base.getFluidState().is(net.minecraft.tags.FluidTags.WATER)) waterLanding=feet;
            if (base.getFluidState().isEmpty() && !base.is(Blocks.MAGMA_BLOCK) && !base.is(Blocks.CACTUS) &&
                !base.is(Blocks.CAMPFIRE) && !base.is(Blocks.SOUL_CAMPFIRE) && base.isFaceSturdy(chunk,floor,Direction.UP)) return feet;
        }
        return waterLanding;
    }

    static void activate(Session next, MinecraftServer server) {
        Session previous=active;
        if (previous!=null && previous!=next) {
            previous.stopping=true;
            if(previous.server!=null && previous.server.getRunningThread().isAlive()) RETIRED.add(previous);
        }
        active=next;
        if(server!=null) bind(server);
    }

    static void bind(MinecraftServer server) {
        Session s=active;
        if (s!=null && !server.isDedicatedServer() && s.world.equals(server.getWorldPath(LevelResource.ROOT).normalize().getFileName().toString())) {
            s.server=server;
            s.rules=server.getWorldData().getGameRules();
        }
    }

    static void stop(MinecraftServer server) {
        Session s=forServer(server);
        if(s!=null) { s.stopping=true; s.discardWork(); }
        RETIRED.removeIf(old->{if(old.server!=server)return false;old.discardWork();return true;});
    }

    static void chunkLoaded(ServerLevel level, boolean generated) {
        Session s=forServer(level.getServer());
        if(generated && s!=null && level.dimension().equals(s.destination)) s.generated++;
    }

    static void tick(MinecraftServer server) {
        RETIRED.removeIf(s->{if(s.server!=server && s.server!=null)return false;s.discardWork();return true;});
        Session s=forServer(server);
        if(s!=null) s.tick();
    }

    static void prepareDistances(MinecraftServer server) {
        Session s=forServer(server);
        if (s==null) return;
        var players=server.getPlayerList();
        int render=view(server,players.getViewDistance());
        if(players.getViewDistance()!=render) players.setViewDistance(render);
        if(players.getSimulationDistance()!=simulation(s)) players.setSimulationDistance(simulation(s));
    }

    static Session forServer(MinecraftServer server) {
        Session s=active;
        return s!=null&&s.server==server?s:null;
    }

    public static int view(MinecraftServer server, int fallback) {
        Session s=forServer(server); return s==null?fallback:s.stopping?2:s.render;
    }

    private static int simulation(Session s) {
        return s.stopping || (s.budget.adaptive() && !s.phase.equals("ready")) ? 2 : Math.min(s.render,s.budget.simulation());
    }

    public static int simulation(MinecraftServer server,int fallback) {
        Session s=forServer(server); return s==null?fallback:simulation(s);
    }

    public static boolean suppressSpawns(GameRules rules) {
        Session s=active;return s!=null && s.rules==rules && !s.budget.spawns();
    }

    public static boolean skipSpawnRegion(GameRules rules) {
        Session s=active;return s!=null && s.rules==rules && s.budget.adaptive();
    }

    public static void postProcessFluid(FluidState fluid,Level level,BlockPos pos) {
        Session s=level instanceof ServerLevel serverLevel?forServer(serverLevel.getServer()):null;
        if(s==null || !s.budget.adaptive()) {
            fluid.tick(level,pos);
            return;
        }
        if (!s.stopping && !s.phase.equals("failed") && s.budget.fluids()) {
            s.fluidUpdates.offer(new FluidUpdate((ServerLevel)level,pos.immutable(),fluid.getType()));
        }
    }

    private static int scheduledLimit(Session s, int cap, boolean fluids) {
        if (s == null) return cap;
        if (s.stopping) return 0;
        boolean ringReady = s.phase.equals("ready") && s.elapsed()-s.readyMs>=3000 &&
            s.clientLoaded >= (2*s.render-1)*(2*s.render-1);
        return s.budget.scheduledTicks(ringReady,s.budget.overloaded(s.mspt,s.queue),fluids);
    }

    public static <T> void tickScheduled(ServerLevel level,LevelTicks<T> ticks,long time,int cap,BiConsumer<BlockPos,T> action) {
        int limit = scheduledLimit(forServer(level.getServer()),cap,false);
        if (limit > 0) ticks.tick(time,limit,action);
    }

    public static void tickScheduledFluids(ServerLevel level, LevelTicks<Fluid> ticks, long time, int cap,
                                           BiConsumer<BlockPos,Fluid> action, LongPredicate isTicking) {
        Session s = forServer(level.getServer());
        int limit = scheduledLimit(s,cap,true);
        if (limit == 0) return;
        if (s != null && s.budget.adaptive()) {
            int tick = level.getServer().getTickCount();
            if (s.fluidBudgetTick != tick) {
                s.fluidBudgetTick = tick;
                s.fluidUpdatesProcessed = 0;
            }
            // Share this budget across dimensions and leave the rest to the native queue.
            int allowance = Math.max(0, limit / 6 - s.fluidUpdatesProcessed);
            int processed = s.fluidUpdates.drain(allowance,
                update -> !s.stopping && update.level() == level && isTicking.test(ChunkPos.asLong(update.pos())),
                update -> action.accept(update.pos(), update.type()));
            s.fluidUpdatesProcessed += processed;
            limit -= processed;
        }
        if (s == null || !s.stopping) ticks.tick(time,limit,action);
    }

    public static boolean tickHaloReady(ServerLevel level,long packedChunk) {
        Session s=forServer(level.getServer());
        if(s==null || !s.budget.adaptive()) return true;
        int x=ChunkPos.getX(packedChunk), z=ChunkPos.getZ(packedChunk);
        int radius=s.budget.fluids()?2:1;
        for(int dz=-radius;dz<=radius;dz++) for(int dx=-radius;dx<=radius;dx++) {
            LevelChunk neighbor=level.getChunkSource().getChunkNow(x+dx,z+dz);
            if(neighbor==null || !neighbor.getFullStatus().isOrAfter(FullChunkStatus.FULL)) return false;
        }
        return true;
    }
}
