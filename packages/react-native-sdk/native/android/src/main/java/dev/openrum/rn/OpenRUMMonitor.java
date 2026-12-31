package dev.openrum.rn;

import android.app.*;
import android.content.*;
import android.content.res.Configuration;
import android.os.*;
import android.os.Process;
import android.util.AtomicFile;
import android.view.*;
import com.facebook.react.bridge.*;
import dev.openrum.android.storage.FileEnvelopeStore;
import dev.openrum.core.transport.StoredEnvelope;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

public final class OpenRUMMonitor extends ReactContextBaseJavaModule
    implements LifecycleEventListener, ComponentCallbacks2 {
  private final ReactApplicationContext app;
  private final Handler main = new Handler(Looper.getMainLooper());
  private volatile Session active;
  private static boolean measured;

  OpenRUMMonitor(ReactApplicationContext context) {
    super(context);
    app = context;
  }

  @Override
  public String getName() {
    return "OpenRUMMonitor";
  }

  private File directory(String scope) throws Exception {
    byte[] bytes =
        MessageDigest.getInstance("SHA-256").digest(scope.getBytes(StandardCharsets.UTF_8));
    return new File(
        app.getNoBackupFilesDir(), "openrum-rn/" + android.util.Base64.encodeToString(bytes, 11));
  }

  @ReactMethod
  public synchronized void start(String owner, String scope, String json) {
    if (active != null) stop(active.owner);
    try {
      Session s = new Session(owner, directory(scope));
      active = s;
      s.recover();
      app.registerComponentCallbacks(this);
      app.addLifecycleEventListener(this);
      s.install();
      s.update(json);
      if (!measured) {
        measured = true;
        s.record(
            "startup",
            new JSONObject()
                .put(
                    "process_to_bridge_ms",
                    SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime()));
      }
      main.post(
          () -> {
            if (active == s
                && app.getCurrentActivity() != null
                && app.getLifecycleState() == com.facebook.react.common.LifecycleState.RESUMED)
              s.resume();
          });
    } catch (Exception e) {
      stop(owner);
    }
  }

  @ReactMethod
  public synchronized void update(String owner, String json) {
    if (active != null && owner.equals(active.owner))
      try {
        active.update(json);
      } catch (Exception ignored) {
      }
  }

  @ReactMethod
  public synchronized void pending(String owner, Promise promise) {
    JSONArray records = new JSONArray();
    if (active != null && owner.equals(active.owner)) {
      for (StoredEnvelope item : active.store.peek(32)) {
        try {
          records.put(new JSONObject(item.getPayloadJson()));
        } catch (JSONException ignored) {
          active.store.delete(item.getId());
        }
      }
    }
    promise.resolve(records.toString());
  }

  @ReactMethod
  public synchronized void acknowledge(String scope, String id) {
    try {
      File dir = directory(scope);
      FileEnvelopeStore store =
          active != null && active.dir.equals(dir)
              ? active.store
              : new FileEnvelopeStore(dir, 32, 1048576);
      for (StoredEnvelope item : store.peek(32))
        if (item.getId().endsWith("_" + id + ".json")) store.delete(item.getId());
    } catch (Exception ignored) {
    }
  }

  @ReactMethod
  public synchronized void stop(String owner) {
    Session s = active;
    if (s == null || !s.owner.equals(owner)) return;
    active = null;
    app.removeLifecycleEventListener(this);
    app.unregisterComponentCallbacks(this);
    s.dispose();
  }

  @ReactMethod
  public synchronized void purge(String scope, Promise promise) {
    try {
      File dir = directory(scope);
      new AtomicFile(new File(dir, "process")).delete();
      FileEnvelopeStore store = new FileEnvelopeStore(dir, 32, 1048576);
      for (StoredEnvelope item : store.peek(32)) store.delete(item.getId());
      promise.resolve(null);
    } catch (Exception error) {
      promise.reject("purge", error);
    }
  }

  @Override
  public synchronized void invalidate() {
    if (active != null) stop(active.owner);
    super.invalidate();
  }

  @Override
  public void onHostResume() {
    Session s = active;
    if (s != null) s.resume();
  }

  @Override
  public void onHostPause() {
    Session s = active;
    if (s != null) s.pause();
  }

  @Override
  public void onHostDestroy() {
    onHostPause();
  }

  @Override
  public void onConfigurationChanged(Configuration config) {}

  @Override
  public void onLowMemory() {
    onTrimMemory(TRIM_MEMORY_COMPLETE);
  }

  @Override
  public void onTrimMemory(int level) {
    Session s = active;
    if (s == null || s.snapshot == null || level == TRIM_MEMORY_UI_HIDDEN) return;
    try {
      s.record(
          "memory_warning",
          new JSONObject()
              .put("level", level)
              .put(
                  "heap_bytes",
                  Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory()));
    } catch (JSONException ignored) {
    }
  }

  private final class Session implements Window.OnFrameMetricsAvailableListener {
    final String owner;
    final File dir;
    final FileEnvelopeStore store;
    final AtomicFile marker;
    final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    volatile JSONObject snapshot;
    String covered;
    Thread.UncaughtExceptionHandler previous, handler;
    Window window;
    long frames, totalNs, maxNs;
    volatile boolean foreground;
    final MainThreadWatchdog watchdog = new MainThreadWatchdog();
    final Runnable pulse =
        () -> {
          if (watchdog.tick(SystemClock.uptimeMillis()) && !worker.isShutdown()) {
            try {
              worker.execute(this::checkpointBlock);
            } catch (RejectedExecutionException ignored) {
            }
          }
        };

    synchronized void checkpointBlock() {
      try {
        if (active == this && snapshot != null) update(snapshot.toString());
      } catch (Exception ignored) {
      }
    }

    Session(String owner, File dir) {
      this.owner = owner;
      this.dir = dir;
      store = new FileEnvelopeStore(dir, 32, 1048576);
      marker = new AtomicFile(new File(dir, "process"));
    }

    synchronized void update(String json) throws Exception {
      JSONObject next = new JSONObject(json);
      JSONObject context = next.getJSONObject("context");
      String session = context.getString("session_id");
      JSONObject device = context.optJSONObject("device");
      if (device == null) device = new JSONObject();
      device.put("os_name", "Android");
      if (!device.has("model"))
        device.put("model", Build.MODEL.substring(0, Math.min(Build.MODEL.length(), 64)));
      context.put("device", device);
      snapshot = next.optBoolean("sampled") ? next : null;
      if (snapshot != null && !session.equals(covered)) {
        covered = session;
        record("monitored", null);
      }
      if (Build.VERSION.SDK_INT >= 30) {
        if (snapshot == null) {
          marker.delete();
          return;
        }
        // Only pair OS exits with a snapshot from this exact process and project.
        byte[] data =
            new JSONObject()
                .put("owner", owner)
                .put("snapshot", snapshot)
                .put("anr", watchdog.blocked())
                .toString()
                .getBytes(StandardCharsets.UTF_8);
        FileOutputStream out = marker.startWrite();
        try {
          out.write(data);
          marker.finishWrite(out);
        } catch (IOException e) {
          marker.failWrite(out);
        }
      }
    }

    void recover() {
      if (Build.VERSION.SDK_INT < 30) return;
      ActivityManager am = app.getSystemService(ActivityManager.class);
      try {
        JSONObject saved = new JSONObject(new String(marker.readFully(), StandardCharsets.UTF_8));
        byte[] token = saved.getString("owner").getBytes(StandardCharsets.UTF_8);
        for (ApplicationExitInfo exit :
            am.getHistoricalProcessExitReasons(app.getPackageName(), 0, 16)) {
          if (!Arrays.equals(token, exit.getProcessStateSummary())) continue;
          String kind;
          switch (exit.getReason()) {
            case ApplicationExitInfo.REASON_ANR:
              if (saved.optBoolean("anr")) return;
              kind = "anr";
              break;
            case ApplicationExitInfo.REASON_CRASH_NATIVE:
              kind = "native_crash";
              break;
            case ApplicationExitInfo.REASON_LOW_MEMORY:
              kind = "system_kill";
              break;
            case ApplicationExitInfo.REASON_UNKNOWN:
              kind = "unknown_exit";
              break;
            default:
              return; // Java exceptions already have their own handler.
          }
          write(saved.getJSONObject("snapshot"), kind, null, null, null, exit.getTimestamp());
          break;
        }
      } catch (Exception ignored) {
      } finally {
        marker.delete();
        try {
          am.setProcessStateSummary(owner.getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
      }
    }

    void install() {
      previous = Thread.getDefaultUncaughtExceptionHandler();
      handler =
          (thread, ex) -> {
            try {
              if (active == this && !(ex instanceof com.facebook.react.common.JavascriptException))
                write(
                    snapshot,
                    ex instanceof OutOfMemoryError ? "oom" : "crash",
                    ex.getClass().getName(),
                    ex.getStackTrace(),
                    null,
                    System.currentTimeMillis());
            } catch (Throwable ignored) {
            } finally {
              if (previous != null) previous.uncaughtException(thread, ex);
            }
          };
      Thread.setDefaultUncaughtExceptionHandler(handler);
      worker.scheduleWithFixedDelay(
          () -> {
            if (!foreground || active != this || snapshot == null || Debug.isDebuggerConnected()) {
              pulse.run();
              return;
            }
            if (watchdog.check(SystemClock.uptimeMillis())) {
              write(
                  snapshot,
                  "anr",
                  null,
                  Looper.getMainLooper().getThread().getStackTrace(),
                  null,
                  System.currentTimeMillis());
              checkpointBlock();
            }
            main.removeCallbacks(pulse);
            main.post(pulse);
          },
          1,
          1,
          TimeUnit.SECONDS);
    }

    void record(String kind, JSONObject measurements) {
      write(snapshot, kind, null, null, measurements, System.currentTimeMillis());
    }

    synchronized void write(
        JSONObject state,
        String kind,
        String name,
        StackTraceElement[] stack,
        JSONObject measurements,
        long time) {
      if (state == null || active != this) return;
      ReportWriter.save(store, state, kind, name, stack, measurements, time);
    }

    void resume() {
      if (active != this || foreground) return;
      pulse.run();
      foreground = true;
      Activity activity = app.getCurrentActivity();
      if (activity == null) return;
      window = activity.getWindow();
      try {
        window.addOnFrameMetricsAvailableListener(this, main);
      } catch (RuntimeException ignored) {
        window = null;
      }
    }

    void pause() {
      foreground = false;
      if (window != null)
        try {
          window.removeOnFrameMetricsAvailableListener(this);
        } catch (RuntimeException ignored) {
        }
      window = null;
      reportFrames();
    }

    @Override
    public void onFrameMetricsAvailable(Window w, FrameMetrics metrics, int dropped) {
      if (!foreground || active != this || snapshot == null) return;
      long duration = metrics.getMetric(FrameMetrics.TOTAL_DURATION);
      if (duration < 0) return;
      frames++;
      totalNs += duration;
      maxNs = Math.max(maxNs, duration);
      if (frames >= 600) reportFrames();
    }

    void reportFrames() {
      if (frames == 0) return;
      try {
        JSONObject values =
            new JSONObject()
                .put("frames", frames)
                .put("mean_ms", totalNs / 1e6 / frames)
                .put("max_ms", maxNs / 1e6);
        JSONObject state = snapshot;
        if (!worker.isShutdown())
          worker.execute(
              () -> write(state, "frames", null, null, values, System.currentTimeMillis()));
      } catch (JSONException | RejectedExecutionException ignored) {
      }
      frames = totalNs = maxNs = 0;
    }

    synchronized void dispose() {
      snapshot = null;
      if (handler != null && Thread.getDefaultUncaughtExceptionHandler() == handler)
        Thread.setDefaultUncaughtExceptionHandler(previous);
      worker.shutdownNow();
      main.removeCallbacks(pulse);
      main.post(this::pause);
      marker.delete();
    }
  }
}
