package dev.worldforge.bridge.mixin;

import dev.worldforge.bridge.NativePreview;
import net.minecraft.world.level.GameRules;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(GameRules.class)
abstract class PreviewGameRulesMixin {
    @Inject(method="getInt",at=@At("HEAD"),cancellable=true)
    private void worldforge$spawnRegion(GameRules.Key<GameRules.IntegerValue> key,CallbackInfoReturnable<Integer> ci) {
        if (key==GameRules.RULE_SPAWN_CHUNK_RADIUS && NativePreview.skipSpawnRegion((GameRules)(Object)this)) ci.setReturnValue(0);
    }

    @Inject(method="getBoolean",at=@At("HEAD"),cancellable=true)
    private void worldforge$naturalSpawns(GameRules.Key<GameRules.BooleanValue> key,CallbackInfoReturnable<Boolean> ci) {
        if (key==GameRules.RULE_DOMOBSPAWNING && NativePreview.suppressSpawns((GameRules)(Object)this)) ci.setReturnValue(false);
    }
}
