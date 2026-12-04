package studio.worldforge;

import com.google.gson.Gson;
import dev.calamidade_awakening.api.v1.*;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Objects;
import net.minecraft.commands.Commands;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.arguments.EntityArgument;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.entity.LivingEntity;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.common.NeoForge;
import net.neoforged.neoforge.event.RegisterCommandsEvent;

/** One immutable manifest per exported mod. Both logical sides register identical definitions. */
@Mod("worldforge_scenes")
public final class WorldForgeScenes {
    record Manifest(String namespace, Scene[] scenes) {}
    record Scene(String id, String dimension, int color, int skyTop, int horizon, int stars,
                 int duration, int radius, int crater, boolean sky, boolean light, boolean fog,
                 boolean worldEvent, boolean boss, String geometry, String texture, String modelMode) {
        void register(String namespace) {
            var effect = key(namespace);
            int tint = 0xff000000 | color;
            Effects.register(effect, new Effects.Definition(duration, radius, tint, Effects.Shape.RINGS,
                Effects.Material.NONE, null, null));
            Effects.timeline(effect, Timeline.builder(duration).marker("impact", duration / 2).build());
            if (light) Effects.lights(effect, Light.point(Point.center(0, 1, 0)).color(tint).radius(radius).build());
            if (fog) Effects.atmosphere(effect, Atmosphere.builder().fog(tint, .45f, 12, 96).build());
            if (crater > 0) Effects.terrain(effect, TerrainEdit.carve(TerrainShape.crater(crater,
                Math.max(1, crater / 2))).commitAt("impact").build());
            if (sky) {
                var state = SkyProfile.State.builder().backdrop(Backdrop.gradient(0xff000000 | skyTop,
                    0xff000000 | horizon, 0xff000000 | skyTop).build());
                if (stars > 0) state.stars(StarField.random(effect.hashCode(), stars).build());
                SkyProfiles.define(ResourceLocation.parse(dimension),
                    SkyProfile.builder().state("default", state.build()).initial("default").build());
            }
            if (!geometry.isEmpty()) {
                var model = Model.of(geometry).texture(texture).build();
                if ("cinematic".equals(modelMode))
                    Effects.cinematic(effect, CinematicScene.builder().object(CinematicObject.model("body", model)
                        .position(0, 8, 16).size(4).build()).build());
                else Effects.models(effect, SkyModel.of(model).direction(25, 35).size(16).build());
            }
            if (boss) Bosses.define(Boss.builder(effect).phase("active").phase("rage", p -> p.enter(effect))
                .transition("active", "rage", Boss.Trigger.healthBelow(.5f)).build());
        }
        ResourceLocation key(String ns) { return ResourceLocation.fromNamespaceAndPath(ns, "wf_scene/" + id); }
    }

    private final Manifest manifest;

    public WorldForgeScenes() throws Exception {
        try (var reader = new InputStreamReader(Objects.requireNonNull(WorldForgeScenes.class
                .getResourceAsStream("/worldforge-scenes.json")), StandardCharsets.UTF_8)) {
            manifest = new Gson().fromJson(reader, Manifest.class);
        }
        Addons.resources(manifest.namespace(), WorldForgeScenes.class);
        for (Scene scene : manifest.scenes()) scene.register(manifest.namespace());
        NeoForge.EVENT_BUS.addListener(this::commands);
    }

    private boolean inDimension(CommandSourceStack source, ResourceLocation dim) {
        if (source.getLevel().dimension().location().equals(dim)) return true;
        source.sendFailure(Component.literal("Use esta cena na dimensão " + dim));
        return false;
    }

    private void commands(RegisterCommandsEvent event) {
        var root = Commands.literal("wfscene").requires(source -> source.hasPermission(2));
        for (Scene scene : manifest.scenes()) {
            var key = scene.key(manifest.namespace());
            var dim = ResourceLocation.parse(scene.dimension());
            var node = Commands.literal(scene.id());
            node.then(Commands.literal("play").executes(ctx -> {
                var s = ctx.getSource();
                if (!inDimension(s, dim)) return 0;
                boolean started = Effects.start(key, s.getLevel(), s.getPosition()).isPresent();
                if (!started) s.sendFailure(Component.literal("O motor recusou o efeito " + key));
                return started ? 1 : 0;
            }));
            if (scene.worldEvent()) node.then(Commands.literal("event").executes(ctx -> {
                var s = ctx.getSource();
                if (!inDimension(s, dim)) return 0;
                return WorldEvents.start(key, WorldEvents.Scope.DIMENSION, s.getLevel(),
                    WorldEvents.Options.defaults().at(s.getPosition())).isPresent() ? 1 : 0;
            }));
            if (scene.boss()) node.then(Commands.literal("boss").then(Commands.argument("target", EntityArgument.entity())
                .executes(ctx -> inDimension(ctx.getSource(), dim) && EntityArgument.getEntity(ctx, "target") instanceof LivingEntity entity
                    && entity.level() == ctx.getSource().getLevel() && Bosses.attach(entity, key).isPresent() ? 1 : 0)));
            root.then(node);
        }
        event.getDispatcher().register(root);
    }
}
