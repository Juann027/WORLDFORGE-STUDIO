package dev.worldforge.bridge;

import com.google.gson.JsonObject;

/** Limits for the integrated preview only. The vanilla chunk scheduler owns all generation. */
record PreviewBudget(String profile, int render, int simulation, boolean spawns, boolean fluids) {
    static PreviewBudget read(JsonObject obj) {
        String mode = obj.has("profile") ? obj.get("profile").getAsString() : "balanced";
        int view = switch (mode) { case "fast" -> 3; case "balanced" -> 6; case "full" -> 12; default -> throw new BridgeException(400, "perfil inválido"); };
        int sim = switch (mode) { case "fast" -> 2; case "balanced" -> 3; default -> 8; };
        view = distance(obj, "render", view);
        sim = distance(obj, "simulation", sim);
        return new PreviewBudget(mode, view, Math.min(view, sim), mode.equals("full") ||
            (mode.equals("balanced") && obj.has("spawns") && obj.get("spawns").getAsBoolean()),
            mode.equals("full") || (mode.equals("balanced") && (!obj.has("fluids") || obj.get("fluids").getAsBoolean())));
    }

    private static int distance(JsonObject obj, String name, int fallback) {
        if (!obj.has(name)) return fallback;
        try {
            int value = obj.getAsJsonPrimitive(name).getAsBigDecimal().intValueExact();
            if (value >= 2 && value <= 32) return value;
        } catch (RuntimeException ignored) { }
        throw new BridgeException(400, name + " deve ser um inteiro entre 2 e 32");
    }

    boolean adaptive() { return !profile.equals("full"); }
    String saveSuffix() {
        return profile.equals("balanced") && !fluids ? "-balanced-dry" : "-" + profile;
    }

    boolean overloaded(double mspt, int mainQueue) { return mspt > 50 || mainQueue >= 32; }
    boolean headroom(double mspt, int mainQueue) { return mspt < 40 && mainQueue < 8; }

    int nextView(int current, double mspt, int queue, boolean ringDelivered) {
        if (!adaptive()) return render;
        if (mspt > 70 || queue >= 64) return Math.max(2, current - 1);
        return headroom(mspt, queue) && ringDelivered ? Math.min(render, current + 1) : current;
    }

    int scheduledTicks(boolean entered, boolean congested, boolean fluidQueue) {
        if (!adaptive()) return 65536;
        if (!entered || (fluidQueue && !fluids)) return 0;
        int limit = profile.equals("fast") ? 48 : (fluidQueue ? 24 : 192);
        return congested ? limit / 4 : limit;
    }
}
