// The development server can host both routes in one Vite instance. Snapshot
// the path for this document so switching tabs never changes its data source.
export const localPlayground =
  import.meta.env.DEV &&
  import.meta.env.VITE_DEMO_MODE !== "true" &&
  typeof window !== "undefined" &&
  /^\/playground(?:\/|$)/.test(window.location.pathname);

export const appBase = localPlayground ? "/playground/" : import.meta.env.BASE_URL;
