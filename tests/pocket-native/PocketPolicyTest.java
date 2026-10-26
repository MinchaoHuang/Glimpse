import com.example.mentraautocapture.pocket.PocketPolicy;

public class PocketPolicyTest {
  static int assertions;
  static void check(boolean condition) { assertions++; if (!condition) throw new AssertionError("Check " + assertions); }
  public static void main(String[] args) {
    PocketPolicy p = new PocketPolicy();
    check(!p.press("camera", "short", 1, 2000));
    p.phase = PocketPolicy.Phase.BINDING;
    check(!p.press("unknown", "short", 2, 4000));
    check(!p.press("camera", "long", 3, 6000));
    check(!p.press("camera", "short", 4, 8000));
    check(p.phase == PocketPolicy.Phase.ARMED && p.button.equals("camera"));
    check(!p.press("camera", "short", 4, 10000)); // repeated delivery
    check(!p.press("camera", "short", 5, 8500)); // bounce
    check(!p.press("power", "short", 6, 12000));
    check(p.press("camera", "short", 7, 14000));
    check(p.phase == PocketPolicy.Phase.CAPTURING);
    check(!p.press("camera", "long", 8, 16000));
    check(p.press("camera", "short", 9, 18000));
    check(p.phase == PocketPolicy.Phase.STOPPING);
    check(!p.press("camera", "short", 10, 20000)); // cannot overlap drain
    check(p.phase == PocketPolicy.Phase.STOPPING);
    p.phase = PocketPolicy.Phase.ARMED;
    check(p.press("camera", "short", 11, 22000));
    p.phase = PocketPolicy.Phase.FAULTED;
    check(!p.press("camera", "short", 12, 24000));
    check(p.phase == PocketPolicy.Phase.FAULTED);
    check(PocketPolicy.hasCapacity(1999, 1024L*1024*1024-1, 512L*1024*1024));
    check(!PocketPolicy.hasCapacity(2000, 1, 1024L*1024*1024));
    check(!PocketPolicy.hasCapacity(1, 1024L*1024*1024, 1024L*1024*1024));
    check(!PocketPolicy.hasCapacity(1, 1, 512L*1024*1024-1));
    System.out.println("PocketPolicy: " + assertions + " assertions passed");
  }
}
