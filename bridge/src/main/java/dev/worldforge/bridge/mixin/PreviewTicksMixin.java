package dev.worldforge.bridge.mixin;

import dev.worldforge.bridge.NativePreview;
import net.minecraft.core.BlockPos;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.material.Fluid;
import net.minecraft.world.ticks.LevelTicks;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.Redirect;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;
import java.util.function.BiConsumer;

@Mixin(ServerLevel.class)
abstract class PreviewTicksMixin {
    @Shadow
    private boolean isPositionTickingWithEntitiesLoaded(long chunk) { throw new AssertionError(); }

    @Redirect(method="tick",at=@At(value="INVOKE",target="Lnet/minecraft/world/ticks/LevelTicks;tick(JILjava/util/function/BiConsumer;)V",ordinal=0))
    private void worldforge$blockTicks(LevelTicks<Block> queue,long time,int limit,BiConsumer<BlockPos,Block> action) {
        NativePreview.tickScheduled((ServerLevel)(Object)this,queue,time,limit,action);
    }

    @Redirect(method="tick",at=@At(value="INVOKE",target="Lnet/minecraft/world/ticks/LevelTicks;tick(JILjava/util/function/BiConsumer;)V",ordinal=1))
    private void worldforge$fluidTicks(LevelTicks<Fluid> queue,long time,int limit,BiConsumer<BlockPos,Fluid> action) {
        NativePreview.tickScheduledFluids((ServerLevel)(Object)this,queue,time,limit,action,this::isPositionTickingWithEntitiesLoaded);
    }

    @Inject(method="isPositionTickingWithEntitiesLoaded",at=@At("RETURN"),cancellable=true)
    private void worldforge$neighborhood(long chunk,CallbackInfoReturnable<Boolean> ci) {
        if (ci.getReturnValue() && !NativePreview.tickHaloReady((ServerLevel)(Object)this,chunk)) ci.setReturnValue(false);
    }
}
