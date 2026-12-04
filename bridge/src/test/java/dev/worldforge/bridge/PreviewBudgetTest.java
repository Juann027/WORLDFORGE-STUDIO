package dev.worldforge.bridge;

import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class PreviewBudgetTest {
    private static PreviewBudget profile(String json) {
        return PreviewBudget.read(JsonParser.parseString(json).getAsJsonObject());
    }

    @Test
    void profilesUseIndependentNativeDistancesAndSpawnPolicies() {
        var fast=profile("{\"profile\":\"fast\",\"spawns\":true}");
        assertEquals(3,fast.render());
        assertEquals(2,fast.simulation());
        assertFalse(fast.spawns());
        assertEquals(6,profile("{\"profile\":\"balanced\"}").render());
        assertTrue(profile("{\"profile\":\"balanced\",\"spawns\":true}").spawns());
        var full=profile("{\"profile\":\"full\",\"render\":14,\"simulation\":18,\"spawns\":false}");
        assertFalse(full.adaptive());
        assertEquals(14,full.render());
        assertEquals(14,full.simulation());
        assertTrue(full.spawns());
        assertThrows(BridgeException.class,()->profile("{\"profile\":\"fast\",\"render\":2.5}"));
    }

    @Test
    void waitsForDeliveredRingAndShrinksUnderBackpressure() {
        var balanced=profile("{\"profile\":\"balanced\"}");
        assertEquals(2,balanced.nextView(2,15,0,false));
        assertEquals(3,balanced.nextView(2,15,0,true));
        assertEquals(3,balanced.nextView(3,51,2,true));
        assertEquals(2,balanced.nextView(3,30,70,true));
        assertEquals(2,balanced.nextView(2,100,70,true));
        assertEquals(6,balanced.nextView(6,15,0,true));
    }

    @Test
    void isolatesProfilesAndFluidPoliciesInDifferentDisposableSaves() {
        assertEquals("-fast",profile("{\"profile\":\"fast\"}").saveSuffix());
        assertEquals("-balanced",profile("{\"profile\":\"balanced\"}").saveSuffix());
        assertEquals("-balanced",profile("{\"profile\":\"balanced\",\"render\":10,\"spawns\":true}").saveSuffix());
        assertEquals("-balanced-dry",profile("{\"profile\":\"balanced\",\"fluids\":false}").saveSuffix());
        assertEquals("-full",profile("{\"profile\":\"full\"}").saveSuffix());
    }

    @Test
    void keepsDeferredFluidUpdatesBoundedAndDropsPendingWork() {
        var queue = new PreviewFluidQueue<Integer>();
        var executed = new java.util.ArrayList<Integer>();
        for (int i = 0; i < 4_096; i++) {
            queue.offer(i);
            queue.offer(i);
        }
        assertEquals(4,queue.drain(4,i -> true,executed::add));
        assertEquals(java.util.List.of(0,1,2,3),executed);
        while (queue.drain(24,i -> true,executed::add) > 0) { }
        assertEquals(java.util.stream.IntStream.range(0,2_048).boxed().toList(),executed);
        queue.offer(3_000);
        assertEquals(0, queue.drain(4,i -> false,executed::add));
        assertEquals(1, queue.drain(4,i -> true,executed::add));
        queue.offer(3_001);
        queue.clear();
        assertEquals(0, queue.drain(4,i -> true,executed::add));
    }

    @Test
    void defersFluidAndBlockTicksUntilEntryThenBudgetsOverload() {
        var fast=profile("{\"profile\":\"fast\"}");
        assertEquals(0,fast.scheduledTicks(false,false,true));
        assertEquals(0,fast.scheduledTicks(true,false,true));
        var balanced=profile("{\"profile\":\"balanced\"}");
        assertEquals(24,balanced.scheduledTicks(true,false,true));
        assertEquals(6,balanced.scheduledTicks(true,true,true));
        assertEquals(0,profile("{\"profile\":\"balanced\",\"fluids\":false}").scheduledTicks(true,false,true));
        assertEquals(48,fast.scheduledTicks(true,false,false));
        assertEquals(65536,profile("{\"profile\":\"full\"}").scheduledTicks(false,true,true));
    }
}
