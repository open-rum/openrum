// Client behavior for the homepage benchmark floor. All figures arrive precomputed from
// BenchmarkSection.astro (data-state); this only draws the chart and animates tier switches.

type Resource = [cpuMean: number, cpuPeak: number, memMean: number, memPeak: number];
interface Tier {
  eps: number;
  day: string;
  dayUnit: string;
  gb: string;
  pv: string;
  chip: string;
  ok: boolean;
  lost: string;
  ip: number;
  qp: number;
  cu: string;
  R: Record<"ch" | "kf" | "or", Resource>;
}
interface State {
  tiers: Tier[];
  ramMiB: number;
  cpuMax: number;
  zeroCap: number;
  selected: number;
  zone: string;
  catchupAxis: string;
}

const NS = "http://www.w3.org/2000/svg";
const YMAX = 200;
const KEYS = ["ch", "kf", "or"] as const;

function svgEl(
  tag: string,
  attrs: Record<string, string | number>,
  parent: Element,
  text?: string | number,
) {
  const node = document.createElementNS(NS, tag) as SVGGraphicsElement;
  for (const key in attrs) node.setAttribute(key, String(attrs[key]));
  if (text != null) node.textContent = String(text);
  parent.appendChild(node);
  return node;
}

// Monotone cubic (Fritsch–Carlson): smooth, but never overshoots a measured point.
function monotonePath(pts: [number, number][]) {
  const n = pts.length;
  const dx: number[] = [];
  const m: number[] = [];
  const tg: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0];
    m[i] = (pts[i + 1][1] - pts[i][1]) / dx[i];
  }
  for (let i = 0; i < n; i++)
    tg[i] =
      i === 0 ? m[0] : i === n - 1 ? m[n - 2] : m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (!m[i]) {
      tg[i] = tg[i + 1] = 0;
      continue;
    }
    const a = tg[i] / m[i];
    const b = tg[i + 1] / m[i];
    const h = a * a + b * b;
    if (h > 9) {
      const k = 3 / Math.sqrt(h);
      tg[i] = k * a * m[i];
      tg[i + 1] = k * b * m[i];
    }
  }
  const f = (v: number) => v.toFixed(1);
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${f(pts[i][0] + h)} ${f(pts[i][1] + tg[i] * h)} ${f(pts[i + 1][0] - h)} ${f(pts[i + 1][1] - tg[i + 1] * h)} ${f(pts[i + 1][0])} ${f(pts[i + 1][1])}`;
  }
  return d;
}

/* Digit reels, after NumberFlow: one 0-9 column per digit, keyed by place value so 8,000 → 10,000
   or 0.07 → 13.1 only rolls the digits that change and grows/shrinks the rest in place. */
function reel(host: HTMLElement) {
  interface Slot {
    el: HTMLElement;
    col: HTMLElement | null;
    timer: number;
    out: boolean;
    ch: string;
  }
  const sr = document.createElement("span");
  const vis = document.createElement("span");
  sr.className = "lp-sr";
  vis.className = "lp-reel";
  vis.setAttribute("aria-hidden", "true");
  const slots = new Map<string, Slot>();
  // Sort key: integer place p → -2p, its group comma → -2p+1, decimal point → 0.5, fraction k → 1+k.
  const parse = (str: string) => {
    const [int, frac = ""] = str.split(".");
    const out: [string, string, number][] = [];
    let p = 0;
    for (let i = int.length - 1; i >= 0; i--) {
      const ch = int[i];
      if (/\d/.test(ch)) out.push([`i${p}`, ch, -2 * p++]);
      else out.push([`c${p}`, ch, -2 * p + 1]);
    }
    if (str.includes(".")) out.push(["dot", ".", 0.5]);
    [...frac].forEach((ch, k) => out.push([`f${k + 1}`, ch, 2 + k]));
    return out;
  };
  const make = (ch: string, order: number): Slot => {
    const el = document.createElement("span");
    el.className = "lp-reel-slot";
    el.dataset.o = String(order);
    const inner = document.createElement("span");
    let col: HTMLElement | null = null;
    if (/\d/.test(ch)) {
      inner.className = "lp-reel-d";
      inner.innerHTML = `<i>0</i><b>${"0123456789".replace(/./g, "<span>$&</span>")}</b>`;
      col = inner.lastChild as HTMLElement;
    } else inner.textContent = ch;
    el.appendChild(inner);
    return { el, col, timer: 0, out: false, ch };
  };
  const set = (str: string, animate: boolean) => {
    sr.textContent = str;
    const want = parse(str);
    const keys = new Set(want.map((w) => w[0]));
    for (const [key, slot] of slots) {
      if (keys.has(key) || slot.out) continue;
      slot.out = true;
      if (!animate) {
        slot.el.remove();
        slots.delete(key);
        continue;
      }
      slot.el.classList.add("is-out");
      slot.timer = window.setTimeout(() => {
        slot.el.remove();
        slots.delete(key);
      }, 600);
    }
    const fresh: Slot[] = [];
    for (const [key, ch, order] of want) {
      let slot = slots.get(key);
      if (slot) {
        if (slot.out) {
          clearTimeout(slot.timer);
          slot.out = false;
          slot.el.classList.remove("is-out");
        }
        if (!slot.col) slot.el.firstChild!.textContent = ch;
      } else {
        slot = make(ch, order);
        slots.set(key, slot);
        // Insert before the first slot further right; existing nodes never move, so their transitions survive.
        const next = [...vis.children].find((n) => +(n as HTMLElement).dataset.o! > order);
        vis.insertBefore(slot.el, next ?? null);
        if (animate) {
          slot.el.classList.add("is-out");
          fresh.push(slot);
        }
      }
      slot.col?.style.setProperty("--v", animate && fresh.includes(slot) ? "0" : ch);
      slot.ch = ch;
    }
    if (fresh.length) {
      void vis.offsetWidth; // commit the collapsed state before growing in
      for (const slot of fresh) {
        slot.el.classList.remove("is-out");
        slot.col?.style.setProperty("--v", slot.ch);
      }
    }
  };
  const init = host.textContent?.trim() ?? "";
  host.textContent = "";
  host.classList.add("lp-reel-host");
  host.append(sr, vis);
  set(init, false);
  return set;
}

export function initBenchmark(root: HTMLElement) {
  const S = JSON.parse(root.dataset.state!) as State;
  const T = S.tiers;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const q = <E extends Element = HTMLElement>(key: string) =>
    root.querySelector(`[data-bench="${key}"]`) as E;
  const card = root.querySelector<HTMLElement>(".lp-bento-card")!;
  const svg = q<SVGSVGElement>("svg");
  const tabs = [...root.querySelectorAll<HTMLButtonElement>(".lp-tabs button")];
  const indicator = root.querySelector<HTMLElement>(".lp-tabs-indicator")!;
  let sel = S.selected;
  let drawn = false;

  interface Pill {
    g: SVGGElement;
    r: SVGRectElement;
    t: SVGTextElement;
  }
  interface Chart {
    x: (eps: number) => number;
    W: number;
    left: number;
    right: number;
    col: Element;
    hair: Element;
    halos: [number, Element][];
    pts: [number, Element][];
    xl: Element[];
    cu: Element[];
    PI: Pill;
    PQ: Pill;
    I: { pts: [number, number][]; paths: SVGPathElement[] };
    Q: { pts: [number, number][]; paths: SVGPathElement[] };
  }
  let C: Chart | null = null;

  /* Chart. The viewBox matches the rendered box, so text and strokes stay at true pixel size. */
  function build() {
    const W = Math.round(svg.clientWidth);
    const H = Math.round(svg.clientHeight);
    if (!W || !H) return;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.textContent = "";
    const narrow = W < 520;
    // The left gutter grows to fit the catch-up axis label in longer languages.
    const probe = svgEl("text", { class: "yu" }, svg, S.catchupAxis);
    const P = narrow ? { l: 44, r: 20, t: 40, b: 64 } : { l: 56, r: 28, t: 44, b: 70 };
    P.l = Math.max(P.l, Math.ceil(probe.getBBox().width) + 18);
    probe.remove();
    const inset = narrow ? 26 : 44;
    const plotW = W - P.l - P.r;
    const Y0 = H - P.b;
    const plotH = Y0 - P.t;
    const lo = T[0].eps;
    const span = T[T.length - 1].eps - lo;
    const x = (eps: number) => P.l + inset + ((eps - lo) / span) * (plotW - inset * 2);
    const y = (ms: number) => Y0 - (ms / YMAX) * plotH;

    // Gradients take their colour from CSS, so palette switches repaint them.
    const defs = svgEl("defs", {}, svg);
    const grad = (id: string, color: string, a: number) => {
      const g = svgEl("linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
      for (const [offset, alpha] of [
        [0, a],
        [0.55, a * 0.32],
        [1, 0],
      ])
        svgEl("stop", { offset, style: `stop-color: var(${color}); stop-opacity: ${alpha}` }, g);
    };
    const blur = svgEl(
      "filter",
      { id: "lp-bench-blur", x: "-10%", y: "-50%", width: "120%", height: "200%" },
      defs,
    );
    svgEl("feGaussianBlur", { stdDeviation: 3.2 }, blur);
    grad("lp-bench-q", "--lp-accent-2", 0.2);
    grad("lp-bench-i", "--lp-accent", 0.16);
    grad("lp-bench-col", "--lp-fg", 0.06);

    // Zero-backlog band: from the first tier up to the highest tier with no first backlog.
    const zone = svgEl("g", { class: "zone" }, svg);
    const zx = x(lo) - 22;
    const zw = x(S.zeroCap) - x(lo) + 44;
    svgEl("rect", { x: zx, y: P.t - 22, width: zw, height: plotH + 22, rx: 6 }, zone);
    svgEl("line", { x1: zx + zw, x2: zx + zw, y1: P.t - 22, y2: Y0 }, zone);
    svgEl("text", { x: zx + 10, y: P.t - 7 }, zone, S.zone);

    // Grid: hairlines every 50 ms, a faint dot lattice between them.
    const grid = svgEl("g", { class: "grid" }, svg);
    for (let v = 0; v <= YMAX; v += 50) {
      svgEl(
        "line",
        { x1: P.l, x2: W - P.r, y1: y(v) + 0.5, y2: y(v) + 0.5, class: v === 0 ? "base" : "" },
        grid,
      );
      svgEl("text", { x: P.l - 12, y: y(v) + 4, "text-anchor": "end", class: "yl" }, grid, v);
    }
    svgEl("text", { x: P.l - 12, y: P.t - 26, "text-anchor": "end", class: "yu" }, grid, "MS");
    const dots = svgEl("g", { class: "dots" }, grid);
    const step = narrow ? 22 : 24;
    for (let v = 25; v < YMAX; v += 50)
      for (let px = P.l + step / 2; px < W - P.r; px += step)
        svgEl("circle", { cx: px, cy: y(v), r: 0.8 }, dots);
    for (const t of T) {
      const gx = Math.round(x(t.eps)) + 0.5;
      svgEl("line", { class: "guide", x1: gx, x2: gx, y1: P.t, y2: Y0 }, grid);
    }

    // Selected column + crosshair; both slide with the selection.
    const col = svgEl(
      "rect",
      { class: "col mv", x: -22, y: P.t - 22, width: 44, height: plotH + 22, rx: 8 },
      svg,
    );
    const hair = svgEl("line", { class: "hair mv", x1: 0.5, x2: 0.5, y1: P.t - 22, y2: Y0 }, svg);

    const series = (key: "ip" | "qp", cls: string) => {
      const pts = T.map((t) => [x(t.eps), y(t[key])] as [number, number]);
      const d = monotonePath(pts);
      const n = pts.length - 1;
      svgEl(
        "path",
        {
          class: `area ${cls}`,
          d: `${d} L${pts[n][0].toFixed(1)} ${Y0} L${pts[0][0].toFixed(1)} ${Y0} Z`,
        },
        svg,
      );
      const glow = svgEl(
        "path",
        { class: `ln glow ${cls}`, d, filter: "url(#lp-bench-blur)" },
        svg,
      );
      const line = svgEl("path", { class: `ln ${cls}`, d }, svg);
      return { pts, paths: [line, glow] as SVGPathElement[] };
    };
    const I = series("ip", "i");
    const Q = series("qp", "q");
    const halos: [number, Element][] = [];
    const pts: [number, Element][] = [];
    for (const [s, cls] of [
      [I, "i"],
      [Q, "q"],
    ] as const) {
      s.pts.forEach(([cx, cy], i) => {
        halos.push([i, svgEl("circle", { class: `pulse ${cls}`, cx, cy, r: 6 }, svg)]);
        halos.push([i, svgEl("circle", { class: `halo ${cls}`, cx, cy, r: 10 }, svg)]);
        pts.push([i, svgEl("circle", { class: `pt ${cls}`, cx, cy, r: 3.5 }, svg)]);
      });
    }

    const pill = (cls: string): Pill => {
      const g = svgEl("g", { class: `pill mv ${cls}` }, svg) as SVGGElement;
      const r = svgEl("rect", { y: -11, height: 22, rx: 11 }, g) as SVGRectElement;
      const t = svgEl("text", { y: 4, "text-anchor": "middle" }, g) as SVGTextElement;
      return { g, r, t };
    };
    const PI = pill("i");
    const PQ = pill("q");

    // X axis: tier labels, then catch-up time per tier.
    const xl: Element[] = [];
    const cu: Element[] = [];
    for (const t of T) {
      const tx = x(t.eps);
      svgEl("line", { class: "tick", x1: tx, x2: tx, y1: Y0, y2: Y0 + 5 }, svg);
      xl.push(
        svgEl(
          "text",
          { class: "xl", x: tx, y: Y0 + 24, "text-anchor": "middle" },
          svg,
          `${t.eps / 1000}k/s`,
        ),
      );
      cu.push(
        svgEl("text", { class: "cu", x: tx, y: Y0 + 46, "text-anchor": "middle" }, svg, `${t.cu}s`),
      );
    }
    svgEl(
      "text",
      { class: "yu", x: P.l - 12, y: Y0 + 46, "text-anchor": "end" },
      svg,
      S.catchupAxis,
    );

    // Hit columns: hover (mouse) or tap snaps to the nearest tier.
    T.forEach((t, i) => {
      const a = i ? (x(T[i - 1].eps) + x(t.eps)) / 2 : 0;
      const b = i < T.length - 1 ? (x(T[i + 1].eps) + x(t.eps)) / 2 : W;
      const hit = svgEl("rect", { class: "hit", x: a, y: 0, width: b - a, height: H }, svg);
      hit.addEventListener("pointerenter", (e) => {
        if ((e as PointerEvent).pointerType === "mouse") select(i);
      });
      hit.addEventListener("click", () => select(i));
    });

    C = { x, W, left: P.l, right: P.r, col, hair, halos, pts, xl, cu, PI, PQ, I, Q };
  }

  function placePill(pill: Pill, px: number, py: number, value: number, above: boolean) {
    if (!C) return;
    pill.t.textContent = value.toFixed(1);
    const unit = document.createElementNS(NS, "tspan");
    unit.textContent = " ms";
    pill.t.appendChild(unit);
    const w = Math.ceil(pill.t.getComputedTextLength()) + 20;
    pill.r.setAttribute("x", String(-w / 2));
    pill.r.setAttribute("width", String(w));
    const cx = Math.min(Math.max(px, C.left + w / 2 + 2), C.W - C.right - w / 2);
    pill.g.style.transform = `translate(${cx}px, ${py + (above ? -22 : 22)}px)`;
  }

  function paintChart() {
    if (!C) return;
    const t = T[sel];
    const cx = C.x(t.eps);
    (C.col as SVGElement).style.transform = `translateX(${cx}px)`;
    (C.hair as SVGElement).style.transform = `translateX(${Math.round(cx)}px)`;
    C.halos.forEach(([i, n]) => n.classList.toggle("on", i === sel));
    C.pts.forEach(([i, n]) => {
      n.classList.toggle("on", i === sel);
      n.setAttribute("r", i === sel ? "5" : "3.5");
    });
    C.xl.forEach((n, i) => n.classList.toggle("on", i === sel));
    C.cu.forEach((n, i) => n.classList.toggle("on", i === sel));
    placePill(C.PQ, cx, C.Q.pts[sel][1], t.qp, true);
    placePill(C.PI, cx, C.I.pts[sel][1], t.ip, false);
  }

  function drawIn() {
    if (drawn || reduce || !C) return;
    drawn = true;
    for (const p of [...C.I.paths, ...C.Q.paths]) {
      const len = Math.ceil(p.getTotalLength());
      p.style.strokeDasharray = String(len);
      p.style.strokeDashoffset = String(len);
      p.getBoundingClientRect();
      p.style.transition = "stroke-dashoffset 1400ms cubic-bezier(0.22, 1, 0.36, 1) 250ms";
      p.style.strokeDashoffset = "0";
    }
  }

  const reelKeys = ["eps", "day", "gb", "pv", "loss", "cu", "qp"] as const;
  const reels = Object.fromEntries(reelKeys.map((k) => [k, reel(q(k))])) as Record<
    (typeof reelKeys)[number],
    ReturnType<typeof reel>
  >;
  function roll(t: Tier) {
    const v = {
      eps: t.eps.toLocaleString("en-US"),
      day: t.day,
      gb: t.gb,
      pv: t.pv,
      loss: t.lost,
      cu: t.cu,
      qp: t.qp.toFixed(1),
    };
    for (const k of reelKeys) reels[k](v[k], !reduce);
    q("dayUnit").textContent = t.dayUnit;
  }

  /* Resource readouts keep a plain tween so the ring, the bars and their numbers land together.
     The stack total is the sum of the three container peaks. */
  const gib = (mib: number) => (mib / 1024).toFixed(2);
  const one = (v: number) => v.toFixed(1);
  const whole = (v: number) => Math.round(v).toString();
  const fmt: Record<string, (v: number) => string> = {
    tot: gib,
    share: one,
    chm: gib,
    chmm: gib,
    kfm: whole,
    kfmm: whole,
    orm: one,
    ormm: one,
    orc: one,
    orcp: one,
    chc: one,
    chcp: one,
    kfc: one,
    kfcp: one,
  };
  const pick = ({ R }: Tier): Record<string, number> => {
    const tot = R.ch[3] + R.kf[3] + R.or[3];
    const out: Record<string, number> = { tot, share: (tot / S.ramMiB) * 100 };
    for (const k of KEYS) {
      out[`${k}m`] = R[k][3];
      out[`${k}mm`] = R[k][2];
      out[`${k}c`] = R[k][0];
      out[`${k}cp`] = R[k][1];
    }
    return out;
  };
  const out = Object.fromEntries(Object.keys(fmt).map((k) => [k, q(k)]));
  const cur = pick(T[sel]);
  let raf = 0;
  function tween(to: Record<string, number>) {
    cancelAnimationFrame(raf);
    const from = { ...cur };
    const D = reduce ? 0 : 620;
    let t0 = 0;
    // Anchor on the first frame's timestamp: it can be earlier than performance.now() here.
    const frame = (now: number) => {
      if (!t0) t0 = now;
      const p = D ? Math.min(1, Math.max(0, (now - t0) / D)) : 1;
      const e = 1 - Math.pow(1 - p, 4);
      for (const k in to) {
        cur[k] = from[k] + (to[k] - from[k]) * e;
        out[k].textContent = fmt[k](cur[k]);
      }
      if (p < 1) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  }

  /* Term tooltips: hover (mouse), keyboard focus or tap. Placed above the term, clamped inside the readout. */
  const readout = root.querySelector<HTMLElement>(".lp-bench-readout")!;
  let openTip: { btn: HTMLElement; tip: HTMLElement } | null = null;
  const hideTip = () => {
    if (!openTip) return;
    openTip.tip.classList.remove("is-on");
    openTip.btn.setAttribute("aria-expanded", "false");
    openTip = null;
  };
  const showTip = (btn: HTMLElement, tip: HTMLElement) => {
    if (openTip && openTip.btn !== btn) hideTip();
    const R = readout.getBoundingClientRect();
    const b = btn.getBoundingClientRect();
    const pad = 12;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const center = b.left + b.width / 2 - R.left;
    const left = Math.min(Math.max(center - w / 2, pad), R.width - w - pad);
    tip.style.left = `${left}px`;
    tip.style.top = `${b.top - R.top - h - 10}px`;
    tip.style.setProperty("--ax", `${Math.min(Math.max(center - left, 14), w - 14)}px`);
    tip.classList.add("is-on");
    btn.setAttribute("aria-expanded", "true");
    openTip = { btn, tip };
  };
  for (const btn of readout.querySelectorAll<HTMLElement>(".lp-bench-term")) {
    const tip = document.getElementById(btn.getAttribute("aria-describedby")!)!;
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") showTip(btn, tip);
    });
    btn.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse" && document.activeElement !== btn) hideTip();
    });
    btn.addEventListener("focus", () => showTip(btn, tip));
    btn.addEventListener("blur", hideTip);
    btn.addEventListener("click", () => showTip(btn, tip));
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideTip();
  });
  document.addEventListener("pointerdown", (e) => {
    if (openTip && !openTip.btn.contains(e.target as Node)) hideTip();
  });
  addEventListener("scroll", hideTip, { passive: true });

  /* Ring: three arcs laid end to end on one shared-memory circle, a 1.5px gap after each.
     Bars: translucent peak under a solid mean, both on the all-vCPU scale. */
  const RING = 2 * Math.PI * 60;
  const zero: Resource = [0, 0, 0, 0];
  function meters(R: Tier["R"]) {
    let off = 0;
    for (const k of KEYS) {
      const len = (R[k][3] / S.ramMiB) * RING;
      const arc = q<SVGElement>(`a-${k}`);
      arc.style.strokeDasharray = `${Math.max(len - 1.5, 0).toFixed(2)} ${RING.toFixed(2)}`;
      arc.style.strokeDashoffset = (-off).toFixed(2);
      off += len;
      q(`m-${k}`).style.width = `${(R[k][0] / S.cpuMax) * 100}%`;
      q(`p-${k}`).style.width = `${(R[k][1] / S.cpuMax) * 100}%`;
    }
  }

  function moveIndicator() {
    const b = tabs[sel];
    indicator.style.width = `${b.offsetWidth}px`;
    indicator.style.transform = `translateX(${b.offsetLeft}px)`;
  }

  let seen = false;
  function select(i: number, force = false) {
    if (i === sel && !force) return;
    sel = i;
    const t = T[i];
    tabs.forEach((b, j) => {
      b.setAttribute("aria-selected", String(j === i));
      b.tabIndex = j === i ? 0 : -1;
    });
    card.setAttribute("aria-labelledby", tabs[i].id);
    moveIndicator();
    q("chipText").textContent = t.chip;
    q("chip").dataset.tone = t.ok ? "ok" : "";
    paintChart();
    roll(t);
    tween(pick(t));
    if (seen) meters(t.R);
  }

  tabs.forEach((b, i) => {
    b.addEventListener("click", () => select(i));
    b.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      const n =
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? T.length - 1
            : d
              ? (sel + d + T.length) % T.length
              : -1;
      if (n < 0) return;
      e.preventDefault();
      select(n);
      tabs[n].focus();
    });
  });

  /* Spotlight border and per-segment glow, as the homepage bento does. */
  if (matchMedia("(hover: hover)").matches) {
    const cells = [...card.querySelectorAll<HTMLElement>(".lp-bench-cell")];
    let lx = 0;
    let ly = 0;
    let frame = 0;
    const paint = () => {
      frame = 0;
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${lx - r.left}px`);
      card.style.setProperty("--my", `${ly - r.top}px`);
      for (const c of cells) {
        const cr = c.getBoundingClientRect();
        c.style.setProperty("--cx", `${lx - cr.left}px`);
        c.style.setProperty("--cy", `${ly - cr.top}px`);
      }
    };
    card.addEventListener("pointermove", (e) => {
      lx = e.clientX;
      ly = e.clientY;
      if (!frame) frame = requestAnimationFrame(paint);
    });
    card.addEventListener("pointerenter", () => card.style.setProperty("--card-hover", "1"));
    card.addEventListener("pointerleave", () => card.style.setProperty("--card-hover", "0"));
  }

  let lastW = 0;
  new ResizeObserver(() => {
    const w = Math.round(svg.clientWidth);
    if (w === lastW) return;
    lastW = w;
    build();
    paintChart();
    moveIndicator();
  }).observe(svg);

  // Initial paint shows the zero-backlog ceiling; the bars grow and the lines draw once the card is seen.
  build();
  select(sel, true);
  meters({ ch: zero, kf: zero, or: zero });
  requestAnimationFrame(() => indicator.classList.add("is-ready"));
  void document.fonts?.ready.then(() => {
    moveIndicator();
    paintChart();
  });

  const start = () => {
    seen = true;
    card.classList.add("is-visible");
    drawIn();
    meters(T[sel].R);
  };
  if (reduce || !("IntersectionObserver" in window)) start();
  else {
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          start();
        }
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    io.observe(card);
  }
}
