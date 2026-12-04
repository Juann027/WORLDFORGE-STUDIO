package dev.worldforge.bridge;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Test Worlds Manager (0.9.1) — lógica de disco pura (sem Minecraft), testável com pastas temporárias.
 * Regras de segurança (todas obrigatórias para excluir):
 *  - nome simples (sem separadores, ".", ".."), resolvido DIRETAMENTE dentro de saves/ (sem traversal);
 *  - a pasta do mundo NÃO é link simbólico (nem junction) e é diretório real;
 *  - `worldforge-disposable.json` é arquivo regular (não link), JSON válido com createdBy = worldforge_bridge;
 *  - não está protegido no marcador, não é o mundo aberto e não tem session.lock em uso por outro processo;
 *  - exclusão: renomeia para saves/.wf-trash-* (atômico) e apaga sem seguir links (links internos são removidos, alvos intactos).
 * Mundos sem marcador (saves reais) nunca são listados como excluíveis.
 */
final class DisposableWorlds {
    static final String MARKER = ClientWorlds.MARKER;
    static final String TRASH = ".wf-trash-";
    private static final Pattern NAME = Pattern.compile("^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$");

    private DisposableWorlds() { }

    /** Marcador válido ou null (ausente, link, ilegível, JSON inválido ou de outra origem). */
    static JsonObject marker(Path dir) {
        try {
            if (Files.isSymbolicLink(dir) || !Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return null;
            Path m = dir.resolve(MARKER);
            if (Files.isSymbolicLink(m) || !Files.isRegularFile(m, LinkOption.NOFOLLOW_LINKS) || Files.size(m) > 64 * 1024) return null;
            JsonElement e = JsonParser.parseString(Files.readString(m, StandardCharsets.UTF_8));
            if (!e.isJsonObject()) return null;
            JsonObject o = e.getAsJsonObject();
            return o.has("createdBy") && "worldforge_bridge".equals(o.get("createdBy").getAsString()) ? o : null;
        } catch (IOException | RuntimeException e) { return null; }
    }

    /** Resolve um nome DENTRO de saves/ ou lança 400 (traversal, separadores, nomes reservados, lixeira). */
    static Path resolve(Path saves, String name) {
        if (name == null || !NAME.matcher(name).matches() || name.startsWith(TRASH) || name.contains("..")) throw new BridgeException(400, "nome de mundo inválido: " + name);
        Path base = saves.toAbsolutePath().normalize();
        Path dir = base.resolve(name).normalize();
        if (!base.equals(dir.getParent())) throw new BridgeException(400, "caminho fora de saves/: " + name);
        return dir;
    }

    static boolean isProtected(JsonObject marker) { return marker != null && marker.has("protected") && marker.get("protected").getAsBoolean(); }

    /** Lista os mundos descartáveis (com marcador válido); `realSaves` = quantidade de outros saves (só contagem, nunca expostos). */
    static JsonObject list(Path saves, java.util.Set<String> busy, String prefix) {
        JsonArray arr = new JsonArray();
        int real = 0;
        if (Files.isDirectory(saves)) {
            try (DirectoryStream<Path> ds = Files.newDirectoryStream(saves)) {
                for (Path dir : ds) {
                    String name = dir.getFileName().toString();
                    if (name.startsWith(TRASH)) continue;
                    if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS) && !Files.isSymbolicLink(dir)) continue;
                    JsonObject m = marker(dir);
                    if (m == null) {
                        if (name.startsWith(prefix)) arr.add(entry(name, null, "unmarked", -1, 0, null));
                        else real++;
                        continue;
                    }
                    boolean open = busy.contains(name);
                    String state = open ? "open" : isProtected(m) ? "protected" : "disposable";
                    arr.add(entry(name, m, state, size(dir), lastModified(dir), m));
                }
            } catch (IOException e) { throw new BridgeException(500, "não foi possível listar saves/: " + e.getMessage()); }
        }
        JsonObject o = new JsonObject();
        o.add("worlds", arr);
        o.addProperty("realSaves", real);
        return o;
    }

    private static JsonObject entry(String name, JsonObject m, String state, long size, long modified, JsonObject marker) {
        JsonObject o = new JsonObject();
        o.addProperty("name", name);
        o.addProperty("state", state);
        o.addProperty("deletable", state.equals("disposable"));
        if (size >= 0) o.addProperty("sizeBytes", size);
        if (modified > 0) o.addProperty("modified", modified);
        if (marker != null) for (String k : new String[] { "namespace", "dimension", "seed", "datapackSha256", "createdAt" }) if (marker.has(k)) o.add(k, marker.get(k));
        return o;
    }

    /** Tamanho em bytes sem seguir links. */
    static long size(Path dir) {
        long[] n = { 0 };
        try {
            Files.walkFileTree(dir, new SimpleFileVisitor<>() {
                @Override public FileVisitResult visitFile(Path f, BasicFileAttributes a) { if (a.isRegularFile()) n[0] += a.size(); return FileVisitResult.CONTINUE; }
                @Override public FileVisitResult visitFileFailed(Path f, IOException e) { return FileVisitResult.CONTINUE; }
            });
        } catch (IOException e) { return -1; }
        return n[0];
    }

    private static long lastModified(Path dir) {
        try {
            Path ld = dir.resolve("level.dat");
            return Files.getLastModifiedTime(Files.isRegularFile(ld, LinkOption.NOFOLLOW_LINKS) ? ld : dir, LinkOption.NOFOLLOW_LINKS).toMillis();
        } catch (IOException e) { return 0; }
    }

    static void setProtected(Path saves, String name, boolean value) {
        Path dir = resolve(saves, name);
        JsonObject m = marker(dir);
        if (m == null) throw new BridgeException(409, "mundo sem marcador válido do WorldForge: " + name);
        m.addProperty("protected", value);
        try {
            Path tmp = dir.resolve(MARKER + ".tmp");
            Files.writeString(tmp, new Gson().toJson(m), StandardCharsets.UTF_8);
            Files.move(tmp, dir.resolve(MARKER), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException e) { throw new BridgeException(500, "não foi possível gravar o marcador: " + e.getMessage()); }
    }

    /** Por que este mundo NÃO pode ser excluído (null = pode). */
    static String refusal(Path saves, String name, java.util.Set<String> busy) {
        Path dir;
        try { dir = resolve(saves, name); } catch (BridgeException e) { return e.getMessage(); }
        if (!Files.exists(dir, LinkOption.NOFOLLOW_LINKS)) return "não existe";
        if (Files.isSymbolicLink(dir) || redirected(saves, dir)) return "link simbólico/junction (nunca seguido)";
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return "não é pasta";
        JsonObject m = marker(dir);
        if (m == null) return "sem marcador válido " + MARKER + " (save real?)";
        if (isProtected(m)) return "protegido";
        if (busy.contains(name)) return "mundo aberto";
        if (locked(dir)) return "em uso (session.lock)";
        return null;
    }

    /** session.lock bloqueado por outro processo/instância. */
    private static boolean locked(Path dir) {
        Path lock = dir.resolve("session.lock");
        if (!Files.isRegularFile(lock, LinkOption.NOFOLLOW_LINKS)) return false;
        try (var ch = java.nio.channels.FileChannel.open(lock, java.nio.file.StandardOpenOption.WRITE)) {
            var l = ch.tryLock();
            if (l == null) return true;
            l.release();
            return false;
        } catch (java.nio.channels.OverlappingFileLockException e) { return true; }
        catch (IOException e) { return true; }
    }

    /** Exclui os mundos permitidos; os recusados voltam com o motivo (nada é alterado neles). */
    static JsonObject delete(Path saves, Collection<String> names, java.util.Set<String> busy) {
        JsonArray deleted = new JsonArray(), refused = new JsonArray();
        for (String name : names) {
            String why = refusal(saves, name, busy);
            if (why == null) {
                Path dir = resolve(saves, name);
                try {
                    Path trash = dir.resolveSibling(TRASH + name + "-" + System.nanoTime());
                    Files.move(dir, trash, StandardCopyOption.ATOMIC_MOVE);
                    deleteTree(trash);
                    deleted.add(name);
                    continue;
                } catch (IOException e) { why = "falha de disco: " + e.getMessage(); }
            }
            JsonObject r = new JsonObject(); r.addProperty("name", name); r.addProperty("reason", why); refused.add(r);
        }
        JsonObject o = new JsonObject();
        o.add("deleted", deleted);
        o.add("refused", refused);
        return o;
    }

    /** O caminho real difere do lógico (link/junction do Windows, que o Java não reporta como symlink). */
    static boolean redirected(Path parent, Path p) {
        try { return !p.toRealPath().equals(parent.toRealPath().resolve(p.getFileName())); } catch (IOException e) { return true; }
    }

    /** Apaga sem seguir links: walkFileTree não segue links; links e junctions são removidos como entradas, alvos intactos. */
    static void deleteTree(Path root) throws IOException {
        Files.walkFileTree(root, new SimpleFileVisitor<>() {
            @Override public FileVisitResult preVisitDirectory(Path d, BasicFileAttributes a) throws IOException {
                if (!d.equals(root) && (a.isOther() || redirected(d.getParent(), d))) { Files.delete(d); return FileVisitResult.SKIP_SUBTREE; }
                return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult visitFile(Path f, BasicFileAttributes a) throws IOException { Files.delete(f); return FileVisitResult.CONTINUE; }
            @Override public FileVisitResult postVisitDirectory(Path d, IOException e) throws IOException { if (e != null) throw e; Files.delete(d); return FileVisitResult.CONTINUE; }
        });
    }

    /** Retenção: mundos descartáveis não protegidos/abertos sem modificação há mais de `days` dias (0 = desligada). */
    static List<String> expired(Path saves, java.util.Set<String> busy, String prefix, int days) {
        List<String> out = new ArrayList<>();
        if (days <= 0) return out;
        long limit = Instant.now().minus(days, ChronoUnit.DAYS).toEpochMilli();
        for (JsonElement e : list(saves, busy, prefix).getAsJsonArray("worlds")) {
            JsonObject w = e.getAsJsonObject();
            if (w.get("deletable").getAsBoolean() && w.has("modified") && w.get("modified").getAsLong() < limit) out.add(w.get("name").getAsString());
        }
        return out;
    }

    /** Lixeiras de exclusões interrompidas (só pastas .wf-trash-* reais, nunca links). */
    static void cleanTrash(Path saves) {
        if (!Files.isDirectory(saves)) return;
        try (DirectoryStream<Path> ds = Files.newDirectoryStream(saves, TRASH + "*")) {
            for (Path p : ds) if (!Files.isSymbolicLink(p) && Files.isDirectory(p, LinkOption.NOFOLLOW_LINKS)) try { deleteTree(p); } catch (IOException ignored) { }
        } catch (IOException ignored) { }
    }
}
