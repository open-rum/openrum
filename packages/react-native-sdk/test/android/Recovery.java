package dev.openrum.rn;

import dev.openrum.android.storage.FileEnvelopeStore;
import java.io.File;
import org.json.JSONObject;

// Run with -ea on a host JVM. The first process deliberately dies after writing.
public final class Recovery {
  public static void main(String[] args) throws Exception {
    FileEnvelopeStore store = new FileEnvelopeStore(new File(args[0]), 32, 1048576);
    if (args[1].equals("crash")) {
      JSONObject snapshot = new JSONObject().put("session_id", "previous");
      Thread.setDefaultUncaughtExceptionHandler(
          (thread, error) ->
              ReportWriter.save(
                  store,
                  snapshot,
                  "crash",
                  error.getClass().getName(),
                  error.getStackTrace(),
                  null,
                  System.currentTimeMillis()));
      throw new IllegalStateException("do not retain secret");
    }
    assert store.size() == 1;
    var entry = store.peek(1).get(0);
    var report = new JSONObject(entry.getPayloadJson());
    assert report.getJSONObject("snapshot").getString("session_id").equals("previous");
    assert report.getString("kind").equals("android.crash");
    assert report.getString("stack").contains("Recovery.main");
    assert !entry.getPayloadJson().contains("secret");
    assert store.peek(1).get(0).getId().equals(entry.getId());
    store.delete(entry.getId());
    assert store.size() == 0;
    var watchdog = new MainThreadWatchdog();
    assert !watchdog.tick(1);
    assert !watchdog.check(5000);
    assert watchdog.check(5001);
    assert !watchdog.check(12000);
    assert watchdog.tick(13000);
    assert watchdog.check(18000);
    System.out.println("Passed JVM recovery and watchdog checks");
  }
}
