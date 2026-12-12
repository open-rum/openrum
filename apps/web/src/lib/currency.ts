import { tr, formatLocale } from "@/i18n";
// The currencies a Project can label revenue with. The label is display only: amounts are
// stored as reported and never converted. Keep the codes in step with `revenueCurrencies`
// in `services/api/internal/handlers/projects.go`.
export const REVENUE_CURRENCIES = [
  { code: "CNY", name: tr("人民币") },
  { code: "USD", name: tr("美元") },
  { code: "EUR", name: tr("欧元") },
  { code: "GBP", name: tr("英镑") },
  { code: "JPY", name: tr("日元") },
  { code: "KRW", name: tr("韩元") },
  { code: "HKD", name: tr("港元") },
  { code: "TWD", name: tr("新台币") },
  { code: "SGD", name: tr("新加坡元") },
  { code: "AUD", name: tr("澳大利亚元") },
  { code: "CAD", name: tr("加拿大元") },
  { code: "INR", name: tr("印度卢比") },
  { code: "BRL", name: tr("巴西雷亚尔") },
  { code: "IDR", name: tr("印度尼西亚盾") },
  { code: "THB", name: tr("泰铢") },
  { code: "VND", name: tr("越南盾") },
] as const;

const symbols = new Map<string, string>();

/**
 * The symbol written before an amount, such as ¥ or US$, or an empty string when the
 * Project has not chosen a currency. Codes without a symbol (SGD, THB) end with a space.
 */
export function currencyPrefix(code: string | undefined) {
  if (!code) return "";
  const cached = symbols.get(code);
  if (cached !== undefined) return cached;
  let symbol = code;
  try {
    symbol =
      new Intl.NumberFormat(formatLocale, { style: "currency", currency: code })
        .formatToParts(1)
        .find((part) => part.type === "currency")?.value ?? code;
  } catch {
    // An unknown code still reads as itself.
  }
  const prefix = /^[A-Za-z]+$/.test(symbol) ? `${symbol} ` : symbol;
  symbols.set(code, prefix);
  return prefix;
}
