// All money is integer cents. Dollars only appear at the edges (display and data entry).

export interface MoneyFields {
  buyInCents: number;
  colorUpCents: number;
}

/** A session's win (+) or loss (−) in cents. */
export function netCents(session: MoneyFields): number {
  return session.colorUpCents - session.buyInCents;
}

export type Outcome = "win" | "loss" | "even";

/** Break-even is its own outcome so charts, tables and totals always agree. */
export function outcomeOf(cents: number): Outcome {
  if (cents > 0) return "win";
  if (cents < 0) return "loss";
  return "even";
}

const formatters = new Map<string, Intl.NumberFormat>();

function formatter(withCents: boolean, signed: boolean): Intl.NumberFormat {
  const key = `${withCents}:${signed}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: withCents ? 2 : 0,
      maximumFractionDigits: withCents ? 2 : 0,
      signDisplay: signed ? "exceptZero" : "auto",
    });
    formatters.set(key, f);
  }
  return f;
}

/**
 * Formats cents as US dollars. Whole-dollar amounts drop the cents ("$1,250"),
 * otherwise two decimals are shown ("$7.50"). `signed` adds "+" to gains.
 */
export function formatMoney(cents: number, { signed = false }: { signed?: boolean } = {}): string {
  return formatter(cents % 100 !== 0, signed).format(cents / 100);
}
