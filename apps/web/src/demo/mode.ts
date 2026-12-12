const mockKey = "openrum.devMockMode";

function readDevMockMode() {
  try {
    return localStorage.getItem(mockKey) === "true";
  } catch {
    return false;
  }
}

// Snapshot once per document. Another tab changing storage must never redirect
// an in-flight demo session's requests to the real backend.
export const devMockMode =
  import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE !== "true" && readDevMockMode();

export function switchDevMockMode() {
  if (!import.meta.env.DEV || import.meta.env.VITE_DEMO_MODE === "true") return;
  if (devMockMode) localStorage.removeItem(mockKey);
  else localStorage.setItem(mockKey, "true");
  // Discard the query client, session and project-specific URL together.
  window.location.replace(import.meta.env.BASE_URL);
}
