package com.example.mentraautocapture.pocket;

/** Pure policy shared by native service and JVM regression tests. */
public final class PocketPolicy {
  public enum Phase { OFF, PREPARING, BINDING, ARMED, CAPTURING, STOPPING, FAULTED }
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
