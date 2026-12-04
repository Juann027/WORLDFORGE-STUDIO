package dev.worldforge.bridge.mixin;

import dev.worldforge.bridge.NativePreview;
import net.minecraft.client.OptionInstance;
import net.minecraft.client.server.IntegratedServer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

@Mixin(IntegratedServer.class)
abstract class IntegratedPreviewMixin {
    @Redirect(method="tickServer",at=@At(value="INVOKE",target="Lnet/minecraft/client/OptionInstance;get()Ljava/lang/Object;",ordinal=0))
    private Object worldforge$view(OptionInstance<Integer> option) {
        return NativePreview.view((IntegratedServer)(Object)this,option.get());
    }

    @Redirect(method="tickServer",at=@At(value="INVOKE",target="Lnet/minecraft/client/OptionInstance;get()Ljava/lang/Object;",ordinal=1))
    private Object worldforge$simulation(OptionInstance<Integer> option) {
        return NativePreview.simulation((IntegratedServer)(Object)this,option.get());
    }
}
