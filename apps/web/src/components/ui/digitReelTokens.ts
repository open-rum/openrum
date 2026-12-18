/**
 * Key digits by place value so 99 -> 100 or US$1,234 -> US$1,240 only rolls the
 * digits that actually changed while currency prefixes and separators stay stable.
 */
export function parseReelTokens(formatted: string): [string, string, number][] {
  const firstDigit = formatted.search(/\d/);
  const prefix = firstDigit > 0 ? formatted.slice(0, firstDigit) : "";
  const numeric = firstDigit > 0 ? formatted.slice(firstDigit) : formatted;

  const [intPart, fracPart = ""] = numeric.split(".");
  const out: [string, string, number][] = [];

  for (let i = 0; i < prefix.length; i++) {
    out.push([`p${i}`, prefix[i], -1000 + i]);
  }

  let place = 0;
  for (let i = intPart.length - 1; i >= 0; i--) {
    const ch = intPart[i];
    if (/\d/.test(ch)) {
      out.push([`i${place}`, ch, -2 * place]);
      place++;
    } else {
      out.push([`c${place}_${i}`, ch, -2 * place + 1]);
    }
  }
  if (numeric.includes(".")) {
    out.push(["dot", ".", 0.5]);
  }
  for (let k = 0; k < fracPart.length; k++) {
    out.push([`f${k + 1}`, fracPart[k], 2 + k]);
  }
  return out;
}
