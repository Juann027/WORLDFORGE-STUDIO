package dev.worldforge.bridge;

import java.io.IOException;
import java.io.Reader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.Properties;

/** Configuração: worldforge-bridge/config.properties no diretório do jogo, sobrescrita por -Dworldforge.bridge.*. */
record BridgeConfig(Path dir, int port, String token, boolean allowAnyWorld, String disposablePrefix) {
    static BridgeConfig load(Path gameDir) {
        Path dir = gameDir.resolve("worldforge-bridge");
        Properties p = new Properties();
        Path file = dir.resolve("config.properties");
        if (Files.isRegularFile(file)) {
            try (Reader r = Files.newBufferedReader(file)) { p.load(r); }
            catch (IOException e) { WorldForgeBridge.LOG.warn("[WorldForge] config.properties ilegível: {}", e.toString()); }
        }
        int port = Integer.parseInt(get(p, "port", "47821"));
        String token = get(p, "token", "");
        if (token.isBlank()) {
            byte[] b = new byte[24];
            new SecureRandom().nextBytes(b);
            token = HexFormat.of().formatHex(b);
        }
        return new BridgeConfig(dir, port, token, Boolean.parseBoolean(get(p, "allowAnyWorld", "false")), get(p, "disposablePrefix", "wf-"));
    }

    private static String get(Properties p, String key, String def) {
        return System.getProperty("worldforge.bridge." + key, p.getProperty(key, def)).trim();
    }
}
