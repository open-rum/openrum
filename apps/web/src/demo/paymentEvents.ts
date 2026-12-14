type Payment = Record<"platform" | "psp" | "method" | "plan", string> & {
  timestamp: number;
  slot: number;
  user: number;
  cents: number;
  status: "purchase" | "begin_checkout" | "payment_failed";
};

// One checkout per attempt. A successful payment, failure or abandonment is
// mutually exclusive. All amounts use USD cents, including failed attempts.
const channels = [
  ["H5", "Airwallex", "Apple Pay", 24, 95],
  ["Web", "Stripe", "Card", 18, 91],
  ["H5", "Adyen", "Google Pay", 12, 92],
  ["Web", "PayPal", "PayPal", 11, 89],
  ["H5", "Airwallex", "Google Pay", 10, 94],
  ["Web", "Adyen", "Card", 9, 87],
  ["H5", "Stripe", "Card", 7, 82],
  ["Web", "Stripe", "Apple Pay", 6, 93],
  ["H5", "PayPal", "PayPal", 5, 85],
  ["Web", "Airwallex", "Card", 4, 90],
  ["H5", "Adyen", "Apple Pay", 3, 96],
  ["Web", "Adyen", "Google Pay", 2, 91],
] as const;
const plans = [
  ["Monthly", 999],
  ["Annual", 7999],
  ["Credits", 499],
] as const;
const weight = channels.reduce((total, row) => total + row[3], 0);
const hour = 3600000;
export function generatePayments(end: number, start = end - 720 * hour) {
  const events: Payment[] = [];
  // Always seed whole UTC hours, then trim both partial hours to [start, end).
  for (let timestamp = Math.floor(start / hour) * hour; timestamp < end; timestamp += hour) {
    let seed = Math.imul(timestamp / hour, 2654435761) >>> 0;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const h = new Date(timestamp).getUTCHours();
    const count = Math.round(
      (68 + 32 * Math.cos(((h - 11) * Math.PI) / 12)) *
        (0.74 + random() * 0.56) *
        (1 + 0.16 * Math.sin(timestamp / hour / 34)),
    );
    for (let i = 0; i < count; i++) {
      let pick = random() * weight;
      const [platform, psp, method, , rate] = channels.find((row) => (pick -= row[3]) < 0)!;
      const [plan, cents] = plans[random() < 0.55 ? 0 : random() < 0.4 ? 1 : 2];
      const status =
        random() < 0.1 ? "begin_checkout" : random() * 100 < rate ? "purchase" : "payment_failed";
      const user = Math.floor(random() * 28000);
      const at = timestamp + Math.floor((i * hour) / count);
      if (at < start || at >= end) continue;
      events.push({
        timestamp: at,
        // At most 151 attempts per hour. Keep cohorts stable as the window rolls.
        slot: (timestamp / hour) * 200 + i,
        user,
        platform,
        psp,
        method,
        plan,
        cents,
        status,
      });
    }
  }
  return events;
}
