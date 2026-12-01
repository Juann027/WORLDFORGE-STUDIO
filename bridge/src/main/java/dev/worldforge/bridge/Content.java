package dev.worldforge.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Registry;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.tags.TagKey;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.level.EmptyBlockGetter;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.RenderShape;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.level.levelgen.feature.ConfiguredFeature;
import net.minecraft.world.level.levelgen.placement.PlacedFeature;
import net.minecraft.world.level.levelgen.structure.Structure;
import net.minecraft.world.level.levelgen.structure.StructureSet;
import net.minecraft.world.level.material.Fluid;
import net.neoforged.fml.ModList;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.BiConsumer;
import java.util.stream.Collectors;

/**
 * Conteúdo consultável (vanilla + mods): só leitura de registries congelados, com busca e paginação.
 * Detalhes são calculados apenas para a página pedida. Nunca devolve texturas/modelos (assets de terceiros).
 */
final class Content {
    static final List<String> KINDS = List.of("block", "item", "fluid", "entity", "dimension", "dimension_type", "biome", "tag", "structure", "structure_set", "template_pool", "processor_list", "configured_feature", "placed_feature", "density_function", "noise_settings", "noise", "configured_carver", "damage_type");
    static final int DEFAULT_LIMIT = 100, MAX_LIMIT = 500, TAG_VALUES = 64;

    private Content() { }

    record Query(String q, String ns, String mod, int offset, int limit) {
        static Query of(Map<String, String> m) {
            int off = Math.max(0, parse(m.get("offset"), 0));
            int lim = Math.max(1, Math.min(MAX_LIMIT, parse(m.get("limit"), DEFAULT_LIMIT)));
            return new Query(m.getOrDefault("q", "").trim().toLowerCase(Locale.ROOT), m.getOrDefault("ns", ""), m.getOrDefault("mod", ""), off, lim);
        }
        private static int parse(String s, int d) { try { return s == null ? d : Integer.parseInt(s); } catch (NumberFormatException e) { return d; } }
    }

    /** Mod dono de um namespace: o próprio id se houver mod carregado com ele; "datapack" caso contrário. */
    static String modOf(String ns) {
        if (ns.equals("minecraft")) return "minecraft";
        return ModList.get() != null && ModList.get().isLoaded(ns) ? ns : "datapack";
    }

    /** Filtra e pagina IDs já ordenados. Puro (testável sem mundo). */
    static JsonObject page(String kind, List<String> sortedIds, Query q, BiConsumer<String, JsonObject> details) {
        Map<String, Integer> facets = new TreeMap<>();
        List<String> hits = new ArrayList<>();
        for (String id : sortedIds) {
            String ns = id.substring(0, Math.max(0, id.indexOf(':')));
            facets.merge(ns, 1, Integer::sum);
            if (!q.ns().isEmpty() && !q.ns().equals(ns)) continue;
            if (!q.mod().isEmpty() && !q.mod().equals(modOf(ns))) continue;
            if (!q.q().isEmpty() && !id.contains(q.q())) continue;
            hits.add(id);
        }
        JsonArray items = new JsonArray();
        for (int i = q.offset(); i < Math.min(hits.size(), q.offset() + q.limit()); i++) {
            String id = hits.get(i), ns = id.substring(0, Math.max(0, id.indexOf(':')));
            JsonObject o = new JsonObject();
            o.addProperty("id", id);
            o.addProperty("ns", ns);
            o.addProperty("mod", modOf(ns));
            try { details.accept(id, o); } catch (RuntimeException e) { o.addProperty("detailError", e.getClass().getSimpleName()); }
            items.add(o);
        }
        JsonObject f = new JsonObject();
        facets.forEach((ns, n) -> { JsonObject j = new JsonObject(); j.addProperty("count", n); j.addProperty("mod", modOf(ns)); f.add(ns, j); });
        JsonObject out = new JsonObject();
        out.addProperty("kind", kind);
        out.addProperty("total", hits.size());
        out.addProperty("offset", q.offset());
        out.addProperty("limit", q.limit());
        out.add("namespaces", f);
        out.add("items", items);
        return out;
    }

    static JsonObject query(String kind, Map<String, String> params) {
        if (!KINDS.contains(kind)) throw new BridgeException(404, "tipo de conteúdo não exposto: " + kind + " (use " + String.join("|", KINDS) + ")");
        Query q = Query.of(params);
        return switch (kind) {
            case "block" -> of(kind, BuiltInRegistries.BLOCK, q, Content::block);
            case "item" -> of(kind, BuiltInRegistries.ITEM, q, (v, o) -> { o.addProperty("nameKey", v.getDescriptionId()); });
            case "dimension" -> dimensions(q);
            case "dimension_type" -> of(kind, dynamic(Registries.DIMENSION_TYPE), q, (v, o) -> { });
            case "template_pool" -> of(kind, dynamic(Registries.TEMPLATE_POOL), q, (v, o) -> { });
            case "processor_list" -> of(kind, dynamic(Registries.PROCESSOR_LIST), q, (v, o) -> { });
            case "noise_settings" -> of(kind, dynamic(Registries.NOISE_SETTINGS), q, (v, o) -> { });
            case "noise" -> of(kind, dynamic(Registries.NOISE), q, (v, o) -> { });
            case "configured_carver" -> of(kind, dynamic(Registries.CONFIGURED_CARVER), q, (v, o) -> { });
            case "damage_type" -> of(kind, dynamic(Registries.DAMAGE_TYPE), q, (v, o) -> { });
            case "fluid" -> of(kind, BuiltInRegistries.FLUID, q, Content::fluid);
            case "entity" -> of(kind, BuiltInRegistries.ENTITY_TYPE, q, Content::entity);
            case "biome" -> of(kind, dynamic(Registries.BIOME), q, Content::biome);
            case "structure" -> of(kind, dynamic(Registries.STRUCTURE), q, Content::structure);
            case "structure_set" -> of(kind, dynamic(Registries.STRUCTURE_SET), q, Content::structureSet);
            case "configured_feature" -> of(kind, dynamic(Registries.CONFIGURED_FEATURE), q, Content::configuredFeature);
            case "placed_feature" -> of(kind, dynamic(Registries.PLACED_FEATURE), q, Content::placedFeature);
            case "density_function" -> of(kind, dynamic(Registries.DENSITY_FUNCTION), q, (v, o) -> { });
            default -> tags(params.getOrDefault("registry", "block"), q, Math.max(1, Math.min(4096, Query.parse(params.get("valuesLimit"), TAG_VALUES))));
        };
    }

    private static JsonObject dimensions(Query q) {
        MinecraftServer server = WorldForgeBridge.server();
        if (server == null) throw new BridgeException(409, "No world open");
        List<String> ids = server.levelKeys().stream().map(k -> k.location().toString()).sorted().toList();
        return page("dimension", ids, q, (id, o) -> { });
    }

    private static <T> JsonObject of(String kind, Registry<T> reg, Query q, BiConsumer<T, JsonObject> extra) {
        List<String> ids = reg.keySet().stream().map(ResourceLocation::toString).sorted().collect(Collectors.toList());
        return page(kind, ids, q, (id, o) -> { T v = reg.get(ResourceLocation.parse(id)); if (v != null) extra.accept(v, o); });
    }

    private static <T> Registry<T> dynamic(ResourceKey<? extends Registry<T>> key) {
        MinecraftServer s = WorldForgeBridge.server();
        if (s == null) throw new BridgeException(409, "nenhum mundo aberto: " + key.location() + " é um registry de datapack; entre num mundo (ou use ▶ Preview in Minecraft)");
        return s.registryAccess().registryOrThrow(key);
    }

    private static final Map<String, String> TAG_ALIASES = Map.of("entity", "entity_type", "structure", "worldgen/structure", "biome", "worldgen/biome",
        "configured_feature", "worldgen/configured_feature", "placed_feature", "worldgen/placed_feature", "template_pool", "worldgen/template_pool");

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static JsonObject tags(String registry, Query q, int valuesLimit) {
        String name = TAG_ALIASES.getOrDefault(registry, registry);
        ResourceLocation rl = ResourceLocation.tryParse(name.contains(":") ? name : "minecraft:" + name);
        if (rl == null) throw new BridgeException(400, "registry inválido: " + registry);
        MinecraftServer s = WorldForgeBridge.server();
        Registry reg = s != null ? (Registry) s.registryAccess().registry((ResourceKey) ResourceKey.createRegistryKey(rl)).orElse(null) : (Registry) BuiltInRegistries.REGISTRY.get(rl);
        if (reg == null) throw new BridgeException(s == null ? 409 : 404, "registry " + rl + (s == null ? " não disponível sem mundo aberto" : " não existe"));
        Registry<Object> r = reg;
        List<String> ids = r.getTagNames().map(t -> t.location().toString()).sorted().collect(Collectors.toList());
        JsonObject out = page("tag", ids, q, (id, o) -> {
            o.addProperty("registry", rl.toString());
            r.getTag(TagKey.create(r.key(), ResourceLocation.parse(id))).ifPresent(set -> {
                o.addProperty("size", set.size());
                JsonArray vals = new JsonArray();
                set.stream().limit(valuesLimit).forEach(h -> h.unwrapKey().ifPresent(k -> vals.add(k.location().toString())));
                o.add("values", vals);
            });
        });
        out.addProperty("registry", rl.toString());
        return out;
    }

    // ---- detalhes por tipo (leves: dados, nunca assets) ----

    private static void block(Block b, JsonObject o) {
        o.addProperty("nameKey", b.getDescriptionId());
        BlockState def = b.defaultBlockState();
        JsonObject props = new JsonObject(), defaults = new JsonObject();
        for (Property<?> p : b.getStateDefinition().getProperties()) {
            JsonArray vals = new JsonArray();
            values(p).forEach(vals::add);
            props.add(p.getName(), vals);
            defaults.addProperty(p.getName(), valueName(p, def));
        }
        if (!props.isEmpty()) { o.add("properties", props); o.add("defaults", defaults); }
        // Representação leve (regra Lightweight Rendering): cor do mapa + forma simples/complexa.
        try { o.addProperty("color", String.format("#%06x", def.getMapColor(EmptyBlockGetter.INSTANCE, BlockPos.ZERO).col & 0xffffff)); } catch (RuntimeException ignored) { }
        boolean cube;
        try { cube = def.getRenderShape() == RenderShape.MODEL && def.isCollisionShapeFullBlock(EmptyBlockGetter.INSTANCE, BlockPos.ZERO); } catch (RuntimeException e) { cube = false; }
        o.addProperty("render", cube ? "cube" : "complex");
        if (!def.getFluidState().isEmpty()) o.addProperty("fluid", BuiltInRegistries.FLUID.getKey(def.getFluidState().getType()).toString());
    }

    private static <V extends Comparable<V>> List<String> values(Property<V> p) { return p.getPossibleValues().stream().map(p::getName).toList(); }
    private static <V extends Comparable<V>> String valueName(Property<V> p, BlockState s) { return p.getName(s.getValue(p)); }

    private static void fluid(Fluid f, JsonObject o) {
        o.addProperty("source", f.isSource(f.defaultFluidState()));
        Block b = f.defaultFluidState().createLegacyBlock().getBlock();
        o.addProperty("block", BuiltInRegistries.BLOCK.getKey(b).toString());
    }

    private static void entity(EntityType<?> t, JsonObject o) {
        o.addProperty("nameKey", t.getDescriptionId());
        o.addProperty("category", t.getCategory().getName());
        o.addProperty("width", t.getWidth());
        o.addProperty("height", t.getHeight());
    }

    private static void biome(Biome b, JsonObject o) {
        o.addProperty("temperature", b.getBaseTemperature());
        o.addProperty("precipitation", b.hasPrecipitation());
    }

    private static void structure(Structure s, JsonObject o) {
        o.addProperty("type", String.valueOf(BuiltInRegistries.STRUCTURE_TYPE.getKey(s.type())));
        o.addProperty("step", s.step().getSerializedName());
    }

    private static void structureSet(StructureSet s, JsonObject o) {
        JsonArray arr = new JsonArray();
        s.structures().forEach(e -> e.structure().unwrapKey().ifPresent(k -> arr.add(k.location().toString())));
        o.add("structures", arr);
        o.addProperty("placement", String.valueOf(BuiltInRegistries.STRUCTURE_PLACEMENT.getKey(s.placement().type())));
    }

    private static void configuredFeature(ConfiguredFeature<?, ?> f, JsonObject o) {
        o.addProperty("feature", String.valueOf(BuiltInRegistries.FEATURE.getKey(f.feature())));
    }

    private static void placedFeature(PlacedFeature f, JsonObject o) {
        f.feature().unwrapKey().ifPresent(k -> o.addProperty("configuredFeature", k.location().toString()));
    }
}
