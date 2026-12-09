/** The Browser SDK's own values, used when a project sets no override. */
export const sdkErrorLimitDefaults = { errorDedupeWindowMs: 10_000, maxErrorsPerMinute: 30 };

export const errorLimitBounds = {
  errorDedupeWindowMs: { min: 0, max: 60_000 },
  maxErrorsPerMinute: { min: 1, max: 10_000 },
};

export type ErrorLimitField = keyof typeof errorLimitBounds;

/**
 * Reads one field of the form. An empty field means "use the SDK default" and is
 * sent as null, which clears a stored override.
 */
export function parseErrorLimit(
  field: ErrorLimitField,
  text: string,
): { value: number | null; error?: string } {
  const trimmed = text.trim();
  if (trimmed === "") return { value: null };
  const { min, max } = errorLimitBounds[field];
  const value = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || value < min || value > max) {
    return {
      value: null,
      error: `请输入 ${min.toLocaleString("zh-CN")}–${max.toLocaleString("zh-CN")} 之间的整数，或留空使用默认值。`,
    };
  }
  return { value };
}
