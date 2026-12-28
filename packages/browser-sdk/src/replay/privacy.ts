import type { EffectiveReplayConfig, ReplayRecorderOptions } from "./types.ts";

const BUILTIN_MASK_SELECTORS = ["[data-openrum-mask]", ".openrum-mask"];
const BUILTIN_BLOCK_SELECTORS = ["[data-openrum-block]", ".openrum-block"];
const MEDIA_BLOCK_SELECTORS = ["img", "svg", "video", "audio", "canvas", "iframe", "object"];

function maskString(text: string): string {
  return text.replace(/\S/g, "*");
}

function safeMatches(element: HTMLElement | null, selector: string): boolean {
  if (!element || typeof element.closest !== "function") return false;
  try {
    return element.closest(selector) !== null;
  } catch {
    return false;
  }
}

function validSelectorList(selectors: readonly string[]): string[] {
  const result: string[] = [];
  for (const raw of selectors) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (typeof document !== "undefined" && typeof document.createDocumentFragment === "function") {
      try {
        document.createDocumentFragment().querySelector(trimmed);
      } catch {
        continue;
      }
    }
    result.push(trimmed);
  }
  return result;
}

/**
 * Builds rrweb recorder privacy options from OpenRUM's balanced or strict
 * privacy preset and custom project/local selectors.
 *
 * - balanced (default): masks all form inputs (and always passwords), keeps
 *   ordinary page text readable unless matched by data-openrum-mask / maskSelectors.
 * - strict: masks all text, masks all inputs, and blocks media elements unless
 *   explicitly unmasked via data-openrum-unmask / unmaskSelectors (passwords stay masked).
 */
export function buildPrivacyRecorderOptions(
  config: Pick<
    EffectiveReplayConfig,
    "privacyMode" | "maskSelectors" | "unmaskSelectors" | "blockSelectors" | "blockMedia"
  >,
): Omit<ReplayRecorderOptions, "emit" | "checkoutEveryNms"> {
  const isStrict = config.privacyMode === "strict";
  const maskSelectors = validSelectorList([...BUILTIN_MASK_SELECTORS, ...config.maskSelectors]);
  const unmaskSelectors = validSelectorList(["[data-openrum-unmask]", ...config.unmaskSelectors]);
  const blockSelectors = validSelectorList([
    ...BUILTIN_BLOCK_SELECTORS,
    ...config.blockSelectors,
    ...(config.blockMedia || isStrict ? MEDIA_BLOCK_SELECTORS : []),
  ]);

  const unmaskJoined = unmaskSelectors.join(", ");
  const maskJoined = maskSelectors.join(", ");

  const maskTextFn = (text: string, element: HTMLElement | null): string => {
    if (!text.trim()) return text;
    if (unmaskJoined && safeMatches(element, unmaskJoined)) {
      return text;
    }
    if (isStrict) {
      return maskString(text);
    }
    if (maskJoined && safeMatches(element, maskJoined)) {
      return maskString(text);
    }
    return text;
  };

  return {
    maskAllInputs: true,
    maskInputOptions: {
      password: true,
      text: true,
      email: true,
      tel: true,
      number: true,
      search: true,
      url: true,
      textarea: true,
      select: true,
      color: false,
      date: true,
      "datetime-local": true,
      month: true,
      range: false,
      time: true,
      week: true,
    },
    maskTextClass: "openrum-mask",
    maskTextSelector: isStrict ? "*" : maskJoined || undefined,
    maskTextFn,
    blockClass: "openrum-block",
    blockSelector: blockSelectors.join(", ") || undefined,
    recordCanvas: false,
  };
}
