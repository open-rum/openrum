// The IIFE entry behind the global `OpenRUM`. When the loader snippet ran
// first, the bundle takes over its queue as it loads.
import { init } from "./index.ts";
import { drainLoader } from "./loader/replay.ts";

export * from "./index.ts";

drainLoader(init);
