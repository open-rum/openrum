/**
 * Writes text to the clipboard. `navigator.clipboard` only exists in Secure Contexts, so a
 * Console opened over plain HTTP (for example a LAN address) falls back to a hidden textarea
 * and `document.execCommand("copy")`. Rejects when neither path copies the text, so callers
 * keep their own success and failure feedback.
 */
export async function writeClipboardText(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
    await navigator.clipboard.writeText(text);
    return;
  }
  if (!copyWithExecCommand(text)) throw new Error("Clipboard is unavailable");
}

function copyWithExecCommand(text: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
  const active = document.activeElement;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (active instanceof HTMLElement) active.focus();
  }
}
