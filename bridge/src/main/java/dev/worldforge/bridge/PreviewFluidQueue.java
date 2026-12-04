package dev.worldforge.bridge;

import java.util.LinkedHashSet;
import java.util.function.Consumer;
import java.util.function.Predicate;

/** Server-thread queue for preview-only fluid updates. Entries never enter the saved tick queue here. */
final class PreviewFluidQueue<T> {
    private static final int MAX_PENDING = 2048;
    private static final int MAX_CHECKS = 32;
    private final LinkedHashSet<T> pending = new LinkedHashSet<>();

    void offer(T update) {
        if (pending.size() < MAX_PENDING) pending.add(update);
    }

    int drain(int limit, Predicate<T> ready, Consumer<T> update) {
        int checks = Math.min(pending.size(), MAX_CHECKS);
        int processed = 0;
        while (processed < limit && checks-- > 0 && !pending.isEmpty()) {
            T next = pending.removeFirst();
            if (ready.test(next)) {
                update.accept(next);
                processed++;
            } else {
                pending.add(next);
            }
        }
        return processed;
    }

    void clear() {
        pending.clear();
    }
}
