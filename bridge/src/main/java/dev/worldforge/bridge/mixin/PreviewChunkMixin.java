package dev.worldforge.bridge.mixin;

import dev.worldforge.bridge.NativePreview;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.material.FluidState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

@Mixin(LevelChunk.class)
abstract class PreviewChunkMixin {
    @Redirect(method="postProcessGeneration",at=@At(value="INVOKE",target="Lnet/minecraft/world/level/material/FluidState;tick(Lnet/minecraft/world/level/Level;Lnet/minecraft/core/BlockPos;)V"))
    private void worldforge$deferFluid(FluidState fluid,Level level,BlockPos position) {
        NativePreview.postProcessFluid(fluid,level,position);
    }
}
