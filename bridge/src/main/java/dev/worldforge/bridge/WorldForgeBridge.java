package dev.worldforge.bridge;

import com.mojang.logging.LogUtils;
import net.minecraft.server.MinecraftServer;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.ModContainer;
import net.neoforged.fml.common.Mod;
import net.neoforged.fml.loading.FMLPaths;
import net.neoforged.neoforge.common.NeoForge;
import net.neoforged.neoforge.event.server.ServerStartedEvent;
import net.neoforged.neoforge.event.server.ServerStoppingEvent;
import org.slf4j.Logger;

/** Mod de desenvolvimento: expõe uma API HTTP local (127.0.0.1) para o WorldForge Studio. */
@Mod(WorldForgeBridge.MOD_ID)
public final class WorldForgeBridge {
    public static final String MOD_ID = "worldforge_bridge";
    public static final Logger LOG = LogUtils.getLogger();
    private static volatile MinecraftServer server;

    public WorldForgeBridge(IEventBus modBus, ModContainer container) {
        BridgeConfig config = BridgeConfig.load(FMLPaths.GAMEDIR.get());
        BridgeServer.start(config, container.getModInfo().getVersion().toString());
        NeoForge.EVENT_BUS.addListener((ServerStartedEvent e) -> {
            server = e.getServer();
            // Revalida com o mundo aberto (cenário em que o editor costuma conectar).
            BridgeServer.selfCheckAsync("mundo aberto", true);
        });
        NeoForge.EVENT_BUS.addListener((ServerStoppingEvent e) -> { server = null; Sampler.clearCache(); });
    }

    static MinecraftServer server() { return server; }
}
