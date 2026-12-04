package com.example.mentraautocapture.pocket;

/** Pure policy shared by native service and JVM regression tests. */
public final class PocketPolicy {
  public enum Phase { OFF, PREPARING, BINDING, ARMED, CAPTURING, STOPPING, FAULTED }
  /** Safety cap on one continuous capture run, long enough that endurance tests end on their own (battery, heat, disconnect). */
  public static final long RUN_LIMIT_MS = 12L * 60 * 60_000;
  /** Pocket mode exits after this long enabled without capturing. Time spent capturing never counts. */
  public static final long IDLE_LIMIT_MS = 2L * 60 * 60_000;
  public static boolean runLimitReached(long began, long now) { return now - began >= RUN_LIMIT_MS; }
  public static boolean idleExpired(Phase phase, long idleSince, long now) {
    return (phase == Phase.BINDING || phase == Phase.ARMED) && now - idleSince > IDLE_LIMIT_MS;
  }
  public Phase phase = Phase.OFF;
  public String button = "";
  private long lastPress = -2000;
  private long lastTimestamp = Long.MIN_VALUE;
  public boolean press(String id, String kind, long timestamp, long elapsed) {
    if (!"short".equals(kind) || id == null || id.trim().isEmpty() || "unknown".equals(id)) return false;
    if (elapsed - lastPress < 1200 || (timestamp > 0 && timestamp == lastTimestamp)) return false;
    if (phase != Phase.BINDING && !id.equals(button)) return false;
    lastPress = elapsed; lastTimestamp = timestamp;
    if (phase == Phase.BINDING) { button = id; phase = Phase.ARMED; return false; }
    if (phase == Phase.ARMED) { phase = Phase.CAPTURING; return true; }
    if (phase == Phase.CAPTURING) { phase = Phase.STOPPING; return true; }
    return false;
  }
  public static boolean hasCapacity(int count, long bytes, long free) {
    return count < 2000 && bytes < 1024L * 1024 * 1024 && free >= 512L * 1024 * 1024;
  }
}
