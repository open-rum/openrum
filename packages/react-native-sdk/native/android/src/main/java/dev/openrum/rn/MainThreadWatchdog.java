package dev.openrum.rn;

// Called by the main looper and the scheduled observer. Use uptime, which
// excludes deep sleep. A recovered main thread arms just one more report.
final class MainThreadWatchdog {
  private long lastTick;
  private boolean blocked;

  synchronized boolean tick(long uptimeMs) {
    lastTick = uptimeMs;
    boolean recovered = blocked;
    blocked = false;
    return recovered;
  }

  synchronized boolean check(long uptimeMs) {
    if (blocked || uptimeMs - lastTick < 5000) return false;
    blocked = true;
    return true;
  }

  synchronized boolean blocked() {
    return blocked;
  }
}
