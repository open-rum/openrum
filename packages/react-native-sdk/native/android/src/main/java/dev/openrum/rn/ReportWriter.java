package dev.openrum.rn;

import dev.openrum.android.storage.FileEnvelopeStore;
import dev.openrum.core.protocol.EventPriority;
import dev.openrum.core.transport.StoredEnvelope;
import java.util.UUID;
import org.json.JSONObject;

final class ReportWriter {
  // Keep exception class and frames only. Throwable messages can include user data.
  static void save(
      FileEnvelopeStore store,
      JSONObject state,
      String kind,
      String name,
      StackTraceElement[] stack,
      JSONObject measurements,
      long time) {
    try {
      String id = UUID.randomUUID().toString();
      JSONObject report =
          new JSONObject()
              .put("snapshot", state)
              .put("id", id)
              .put("kind", "android." + kind)
              .put("at", time)
              .put("name", name)
              .put("measurements", measurements);
      if (stack != null) {
        StringBuilder lines = new StringBuilder();
        for (int i = 0; i < Math.min(stack.length, 64); i++)
          lines.append("\tat ").append(stack[i]).append('\n');
        report.put("stack", lines.toString());
      }
      EventPriority priority =
          stack != null || kind.equals("native_crash")
              ? EventPriority.CRITICAL
              : kind.equals("monitored") ? EventPriority.HIGH : EventPriority.LOW;
      store.write(new StoredEnvelope(id, report.toString(), priority, time));
    } catch (Exception ignored) {
    }
  }
}
