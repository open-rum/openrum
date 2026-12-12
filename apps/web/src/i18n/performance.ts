import { translator } from "./index";

export const tr = await translator(() => import("./en/performance"));
