// MCP floor: replays one agent turn at a time. The question is typed, the tool chips run, the
// editor opens the file the data points at, scrolls to the line, opens the production lens above
// it and, for some turns, applies the fix. Turns rotate; the question chips jump to one.

const HOLD = 5500;

export function initMcp(root: HTMLElement) {
  const card = root.querySelector<HTMLElement>("[data-mcp-card]")!;
  const scenes = [...root.querySelectorAll<HTMLElement>("[data-scene]")];
  const asks = [...root.querySelectorAll<HTMLButtonElement>("[data-go]")];
  const files = new Map(
    [...root.querySelectorAll<HTMLElement>("[data-file]")].map((f) => [f.dataset.file!, f]),
  );
  const tree = [...root.querySelectorAll<HTMLElement>("[data-tree]")];
  const tab = root.querySelector<HTMLElement>("[data-mcp-tab]")!;
  const crumb = root.querySelector<HTMLElement>("[data-mcp-crumb]")!;
  const view = root.querySelector<HTMLElement>(".lp-ide-view")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  let run = 0;
  let current = 0;
  let autoplay = true;
  let visible = false;
  let hovered = false;
  let holdTimer: number | undefined;

  // Each run gets a token; a newer selection makes the older run's sleeps reject and stop.
  const sleep = (ms: number, token: number) =>
    new Promise<void>((resolve, reject) =>
      setTimeout(() => (token === run ? resolve() : reject(new Error("stale"))), ms),
    );

  const lineHeight = () => parseFloat(getComputedStyle(view).getPropertyValue("--ln")) || 22;

  const openFile = (key: string) => {
    const file = files.get(key)!;
    for (const f of files.values()) f.classList.toggle("is-active", f === file);
    const path = file.dataset.path!;
    for (const t of tree) t.classList.toggle("is-active", t.dataset.tree === path);
    tab.textContent = path.split("/").pop()!;
    crumb.textContent = path.replaceAll("/", " › ");
  };

  // Centre the hit line, counting the lens row that opens above it.
  const scrollToHit = (file: HTMLElement) => {
    const hit = file.querySelector<HTMLElement>(".is-hit-line")!;
    const top = hit.offsetTop + (file.classList.contains("is-noted") ? 0 : lineHeight());
    const offset = Math.min(0, -(top - view.clientHeight / 2 + lineHeight() / 2));
    file.style.setProperty("--scroll", `${offset}px`);
  };

  const resetFiles = () => {
    for (const f of files.values()) {
      f.classList.remove("is-hit", "is-noted", "is-fixed");
      f.style.setProperty("--scroll", "0px");
    }
    openFile("home");
  };

  const setScene = (scene: HTMLElement, done: boolean) => {
    const live = scene.querySelector<HTMLElement>(".t")!;
    scene.dataset.phase = done ? "done" : "idle";
    live.textContent = done ? live.dataset.text! : "";
    scene
      .querySelectorAll<HTMLElement>(".lp-ide-chip")
      .forEach((c) => (c.dataset.state = done ? "done" : "pending"));
    scene.querySelectorAll(".lp-ide-msg").forEach((m) => m.classList.toggle("is-shown", done));
  };

  const finalEditor = (scene: HTMLElement) => {
    const file = files.get(scene.dataset.fileKey!)!;
    openFile(scene.dataset.fileKey!);
    file.classList.add("is-hit", "is-noted");
    if (file.querySelector(".is-new-line")) file.classList.add("is-fixed");
    scrollToHit(file);
  };

  const play = async (scene: HTMLElement, token: number) => {
    const live = scene.querySelector<HTMLElement>(".t")!;
    const text = [...live.dataset.text!];
    const file = files.get(scene.dataset.fileKey!)!;
    await sleep(400, token);
    scene.dataset.phase = "typing";
    for (let i = 1; i <= text.length; i++) {
      live.textContent = text.slice(0, i).join("");
      await sleep(i === text.length ? 0 : 42, token);
    }
    scene.dataset.phase = "tools";
    await sleep(360, token);
    for (const chip of scene.querySelectorAll<HTMLElement>(".lp-ide-chip")) {
      chip.dataset.state = "running";
      await sleep(720, token);
      chip.dataset.state = "done";
      await sleep(150, token);
    }
    openFile(scene.dataset.fileKey!);
    await sleep(240, token);
    scrollToHit(file);
    await sleep(760, token);
    file.classList.add("is-hit");
    await sleep(300, token);
    file.classList.add("is-noted");
    scene.querySelector('[data-msg="found"]')!.classList.add("is-shown");
    await sleep(1500, token);
    if (file.querySelector(".is-new-line")) {
      file.classList.add("is-fixed");
      await sleep(600, token);
    }
    scene.querySelector('[data-msg="done"]')!.classList.add("is-shown");
    scene.dataset.phase = "done";
  };

  const scheduleNext = () => {
    clearTimeout(holdTimer);
    if (!autoplay || reduced.matches) return;
    holdTimer = window.setTimeout(() => {
      if (!visible || hovered || document.hidden) return scheduleNext();
      select((current + 1) % scenes.length);
    }, HOLD);
  };

  const select = (index: number) => {
    current = index;
    const token = ++run;
    clearTimeout(holdTimer);
    scenes.forEach((s, i) => (s.dataset.active = i === index ? "true" : "false"));
    asks.forEach((a, i) => a.setAttribute("aria-pressed", i === index ? "true" : "false"));
    const scene = scenes[index];
    resetFiles();
    if (reduced.matches) {
      setScene(scene, true);
      finalEditor(scene);
      return;
    }
    setScene(scene, false);
    play(scene, token).then(scheduleNext, () => {});
  };

  asks.forEach((ask, i) =>
    ask.addEventListener("click", () => {
      autoplay = false;
      select(i);
    }),
  );

  // The edge light follows the pointer, as on the other cards; it never moves on its own.
  card.addEventListener("pointerenter", () => (hovered = true));
  card.addEventListener("pointerleave", () => (hovered = false));
  if (matchMedia("(hover: hover) and (pointer: fine)").matches && !reduced.matches) {
    card.addEventListener("pointermove", (event) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${event.clientX - rect.left}px`);
      card.style.setProperty("--my", `${event.clientY - rect.top}px`);
      card.style.setProperty("--card-hover", "1");
    });
    card.addEventListener("pointerleave", () => card.style.setProperty("--card-hover", "0"));
  }

  const copyButton = root.querySelector<HTMLButtonElement>("[data-mcp-copy]");
  copyButton?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(copyButton.dataset.command!);
      copyButton.classList.add("is-copied");
      setTimeout(() => copyButton.classList.remove("is-copied"), 1600);
    } catch {
      // Clipboard access can be refused; the command stays selectable in the terminal.
    }
  });

  // Until the floor is on screen: the editor on the page file, the first question not yet asked.
  resetFiles();
  scenes.forEach((s, i) => setScene(s, i !== 0));
  let started = false;
  new IntersectionObserver(
    (entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible && !started) {
        started = true;
        select(0);
      }
    },
    { threshold: 0.35 },
  ).observe(card);
}
