package dev.worldforge.bridge;

import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/** 0.9.1: Test Worlds Manager — nada além de mundos descartáveis válidos, fechados e desprotegidos pode ser excluído. */
class DisposableWorldsTest {
    static final String OK = "{\"createdBy\":\"worldforge_bridge\",\"namespace\":\"wf_t\"}";

    static Path world(Path saves, String name, String marker) throws Exception {
        Path d = Files.createDirectories(saves.resolve(name));
        Files.writeString(d.resolve("level.dat"), "x".repeat(100));
        if (marker != null) Files.writeString(d.resolve(DisposableWorlds.MARKER), marker);
        return d;
    }

    @Test
    void onlyValidClosedUnprotectedDisposableWorldsAreDeleted(@TempDir Path tmp) throws Exception {
        Path saves = Files.createDirectories(tmp.resolve("saves")), outside = Files.createDirectories(tmp.resolve("outside"));
        Files.writeString(outside.resolve("precious.txt"), "não apague");
        world(saves, "Meu Mundo Real", null);
        world(saves, "wf-unmarked", null);
        world(saves, "wf-badjson", "{nope");
        world(saves, "wf-other", "{\"createdBy\":\"someone\"}");
        Path good = world(saves, "wf-good", OK);
        Files.createSymbolicLink(good.resolve("link-out"), outside);
        world(saves, "wf-prot", OK);
        DisposableWorlds.setProtected(saves, "wf-prot", true);
        world(saves, "wf-open", OK);
        Path linkTarget = world(outside, "wf-target", OK);
        Files.createSymbolicLink(saves.resolve("wf-link"), linkTarget);
        Path ml = world(saves, "wf-markerlink", null);
        Files.writeString(outside.resolve("m.json"), OK);
        Files.createSymbolicLink(ml.resolve(DisposableWorlds.MARKER), outside.resolve("m.json"));

        JsonObject list = DisposableWorlds.list(saves, Set.of("wf-open"), "wf-");
        assertEquals(1, list.get("realSaves").getAsInt());
        List<String> deletable = new ArrayList<>();
        list.getAsJsonArray("worlds").forEach((e) -> { if (e.getAsJsonObject().get("deletable").getAsBoolean()) deletable.add(e.getAsJsonObject().get("name").getAsString()); });
        assertEquals(List.of("wf-good"), deletable);
        assertTrue(list.toString().contains("\"sizeBytes\""));

        List<String> all = List.of("Meu Mundo Real", "wf-unmarked", "wf-badjson", "wf-other", "wf-good", "wf-prot", "wf-open", "wf-link", "wf-markerlink",
            "../outside", "..", ".", "a/b", "a\\b", ".wf-trash-x", "wf-missing");
        JsonObject r = DisposableWorlds.delete(saves, all, Set.of("wf-open"));
        System.out.println("[WorldForge] exclusão: " + r);
        assertEquals("[\"wf-good\"]", r.getAsJsonArray("deleted").toString());
        assertEquals(all.size() - 1, r.getAsJsonArray("refused").size());
        assertFalse(Files.exists(good));
        for (String n : new String[] { "Meu Mundo Real", "wf-unmarked", "wf-badjson", "wf-other", "wf-prot", "wf-open", "wf-markerlink" }) assertTrue(Files.exists(saves.resolve(n).resolve("level.dat")), n);
        assertTrue(Files.exists(outside.resolve("precious.txt")), "alvo de link interno foi apagado");
        assertTrue(Files.exists(linkTarget.resolve("level.dat")), "mundo-link seguiu o link");
        assertTrue(Files.exists(outside.resolve("m.json")));
        assertThrows(BridgeException.class, () -> DisposableWorlds.setProtected(saves, "Meu Mundo Real", true));
        assertThrows(BridgeException.class, () -> DisposableWorlds.resolve(saves, "../saves2"));
        try (var s = Files.list(saves)) { assertTrue(s.noneMatch((p) -> p.getFileName().toString().startsWith(DisposableWorlds.TRASH))); }
    }

    @Test
    void retentionOnlyExpiresOldDeletableWorlds(@TempDir Path tmp) throws Exception {
        Path saves = Files.createDirectories(tmp.resolve("saves"));
        FileTime old = FileTime.fromMillis(System.currentTimeMillis() - 40L * 86400000);
        for (String n : new String[] { "wf-old", "wf-oldprot", "wf-new" }) world(saves, n, OK);
        Path real = world(saves, "wf-oldreal", null);
        DisposableWorlds.setProtected(saves, "wf-oldprot", true);
        for (String n : new String[] { "wf-old", "wf-oldprot", "wf-oldreal" }) Files.setLastModifiedTime(saves.resolve(n).resolve("level.dat"), old);
        assertEquals(List.of(), DisposableWorlds.expired(saves, Set.of(), "wf-", 0), "retenção deve vir desligada");
        assertEquals(List.of("wf-old"), DisposableWorlds.expired(saves, Set.of(), "wf-", 30));
        assertTrue(Files.exists(real));
    }
}
