package dev.worldforge.bridge;

final class BridgeException extends RuntimeException {
    final int status;
    BridgeException(int status, String message) { super(message, null, false, false); this.status = status; }
}
