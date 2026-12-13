const idleDelay = 180_000;
const duration = { teleport: 400, wake: 540 };
const activityEvents = ["pointermove", "pointerdown", "keydown", "touchstart", "wheel"] as const;
const svgNamespace = "http://www.w3.org/2000/svg";

type Motion = keyof typeof duration | "sleep";

export function sameBrandPage(from: string, to: string) {
  return from.replace(/\/+$/, "") === to.replace(/\/+$/, "");
}

function svgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string>,
) {
  const element = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

function makeSlices(body: SVGGElement) {
  const mask = body.getAttribute("mask");
  if (!mask) return;
  const layer = svgElement("g", { class: "nav-mark__slices", fill: "currentColor" });
  const bands = [1, 4, 7, 10, 13, 17, 21];
  const offsets = [-6, 5, -7, 7, -5, 6];
  for (const [index, offset] of offsets.entries()) {
    const clipId = mask.slice(5, -1) + "-band-" + index;
    const clip = svgElement("clipPath", { id: clipId });
    clip.append(
      svgElement("rect", {
        x: "2",
        y: String(bands[index]),
        width: "20",
        height: String(bands[index + 1] - bands[index]),
      }),
    );
    const slice = svgElement("g", { "clip-path": `url(#${clipId})` });
    const copy = body.cloneNode(true) as SVGGElement;
    copy.removeAttribute("class");
    slice.append(copy);
    const band = svgElement("g", { class: "nav-mark__band" });
    band.style.setProperty("--band", String(index));
    band.style.setProperty("--offset", offset + "px");
    band.append(slice);
    layer.append(clip, band);
  }
  layer.append(
    svgElement("path", {
      class: "nav-mark__pixels",
      d: "M2 8h1v1H2zM6 5h1v1H6zM9 12h2v1H9zM6 17h1v1H6zM9 20h1v1H9z",
    }),
    svgElement("path", {
      class: "nav-mark__pixels nav-mark__pixels--right",
      d: "M17 19h2v1h-2zM20 15h1v1h-1zM19 8h2v1h-2zM16 5h1v1h-1zM20 4h1v1h-1z",
    }),
  );
  return layer;
}

export function mountBrandMotion(mark: SVGSVGElement) {
  const preferences = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  if (!preferences?.addEventListener) return { navigate() {}, dispose() {} };
  const body = mark.querySelector<SVGGElement>(".signal-scout__body");
  // The sleepy eyes are part of the existing mask. The floating pixels are decorative.
  const sleepyEyes = svgElement("path", {
    class: "nav-mark__sleepy-eyes",
    d: "M8.5 10.5h2v.55h-2zM13.5 10.5h2v.55h-2z",
    fill: "black",
  });
  mark.querySelector("mask")?.append(sleepyEyes);
  const details = svgElement("g", { class: "nav-mark__details", fill: "currentColor" });
  details.append(
    svgElement("path", { class: "nav-mark__zzz", d: "M16 5h3v.6l-2 1.8h2V8h-3v-.6l2-1.8h-2z" }),
    svgElement("path", {
      class: "nav-mark__zzz",
      d: "M20 2h2.5v.5L21 4h1.5v.5H20V4l1.5-1.5H20z",
    }),
    svgElement("path", {
      class: "nav-mark__spark",
      d: "M5 3h1v3H5zM5 7h1v1H5zM2 5h1v1H2zM8 5h1v1H8z",
    }),
  );
  mark.append(details);

  let state: Motion | undefined;
  let layer: SVGGElement | undefined;
  let motionTimer = 0;
  let idleTimer = 0;
  let remaining = idleDelay;
  let deadline = 0;
  let running = false;
  let pageActive = true;
  let pointer: PointerEvent | undefined;
  let bounds: DOMRect | undefined;
  let direction: string | undefined;

  function clearGaze() {
    if (direction === undefined) return;
    direction = undefined;
    delete mark.dataset.markGaze;
    mark.style.removeProperty("--eye-x");
    mark.style.removeProperty("--eye-y");
  }

  function clearPointer() {
    pointer = undefined;
    bounds = undefined;
    clearGaze();
  }

  function showGaze() {
    if (!running || state || !pointer) return;
    // Reuse the box until the header moves, resizes or the pointer leaves it.
    bounds ??= mark.getBoundingClientRect();
    const x = pointer.clientX - (bounds.left + bounds.width / 2);
    const y = pointer.clientY - (bounds.top + bounds.height / 2);
    const reach = 14;
    if (
      !bounds.width ||
      Math.hypot(
        Math.max(0, Math.abs(x) - bounds.width / 2),
        Math.max(0, Math.abs(y) - bounds.height / 2),
      ) > reach
    ) {
      clearGaze();
      return;
    }
    const eyeX = Math.abs(x) > 5 ? Math.sign(x) : 0;
    const eyeY = Math.abs(y) > 5 ? Math.sign(y) : 0;
    const next = `${eyeX},${eyeY}`;
    if (direction === next) return;
    direction = next;
    const step = eyeX && eyeY ? 0.7 : 1;
    mark.style.setProperty("--eye-x", `${eyeX * step}px`);
    mark.style.setProperty("--eye-y", `${eyeY * step}px`);
    mark.dataset.markGaze = "";
  }

  function mouseMoved(event: PointerEvent) {
    if (!running || !event.isTrusted || event.pointerType !== "mouse") return;
    pointer = event;
    showGaze();
  }

  function clearMotion() {
    window.clearTimeout(motionTimer);
    layer?.remove();
    layer = undefined;
    state = undefined;
    delete mark.dataset.markMotion;
  }

  function play(next: Motion) {
    if (!running) return;
    clearMotion();
    clearGaze();
    if (next === "teleport" && body) {
      layer = makeSlices(body);
      if (layer) mark.append(layer);
    }
    state = next;
    mark.dataset.markMotion = next;
    if (next !== "sleep") {
      motionTimer = window.setTimeout(() => {
        clearMotion();
        showGaze();
      }, duration[next]);
    }
  }

  function checkIdle() {
    idleTimer = 0;
    const delay = deadline - performance.now();
    if (delay > 0) {
      idleTimer = window.setTimeout(checkIdle, delay);
    } else {
      play("sleep");
    }
  }

  function activity(event: Event) {
    if (!running || !event.isTrusted) return;
    if (event.type === "touchstart") clearPointer();
    deadline = performance.now() + idleDelay;
    if (state === "sleep") play("wake");
    // Pointer input only moves the deadline. A wake-up schedules the next idle check.
    if (!idleTimer) idleTimer = window.setTimeout(checkIdle, idleDelay);
  }

  function reconcile() {
    const visible = pageActive && !document.hidden && !preferences.matches;
    if (visible === running) return;
    running = visible;
    if (running) {
      delete mark.dataset.markPaused;
      deadline = performance.now() + remaining;
      if (state !== "sleep") checkIdle();
    } else {
      clearPointer();
      remaining = Math.max(0, deadline - performance.now());
      window.clearTimeout(idleTimer);
      idleTimer = 0;
      if (state === "sleep" && !preferences.matches) mark.dataset.markPaused = "";
      else clearMotion();
    }
  }

  function pageHide() {
    pageActive = false;
    reconcile();
  }

  function pageShow() {
    pageActive = true;
    reconcile();
  }

  function preferenceChanged() {
    if (preferences.matches) {
      clearMotion();
      delete mark.dataset.markPaused;
    } else {
      remaining = idleDelay;
    }
    reconcile();
  }

  const listeners = new AbortController();
  const { signal } = listeners;
  const region = mark.closest<HTMLElement>("header, aside");
  const resize =
    typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(clearPointer);
  resize?.observe(mark);
  if (region) resize?.observe(region);
  region?.addEventListener("pointermove", mouseMoved, { passive: true, signal });
  region?.addEventListener("pointerleave", clearPointer, { signal });
  document.documentElement.addEventListener("pointerleave", clearPointer, { signal });
  window.addEventListener("blur", clearPointer, { signal });
  window.addEventListener("resize", clearPointer, { passive: true, signal });
  window.addEventListener("scroll", clearPointer, { capture: true, passive: true, signal });
  for (const event of activityEvents) {
    window.addEventListener(event, activity, { capture: true, passive: true, signal });
  }
  document.addEventListener("visibilitychange", reconcile, { signal });
  window.addEventListener("pagehide", pageHide, { signal });
  window.addEventListener("pageshow", pageShow, { signal });
  preferences.addEventListener("change", preferenceChanged, { signal });
  reconcile();

  return {
    navigate: () => {
      if (!running) return;
      // Committed navigation also counts as activity (including browser back/forward).
      deadline = performance.now() + idleDelay;
      if (!idleTimer) idleTimer = window.setTimeout(checkIdle, idleDelay);
      play("teleport");
    },
    dispose: () => {
      listeners.abort();
      resize?.disconnect();
      window.clearTimeout(idleTimer);
      clearMotion();
      clearPointer();
      delete mark.dataset.markPaused;
      sleepyEyes.remove();
      details.remove();
    },
  };
}
