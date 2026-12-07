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

/**
 * Reads a dollar amount someone typed ("1250", "$1,250.50", " 7.5 ") as cents.
 * Returns null for anything else, including negatives and fractions of a cent.
 */
export function parseDollars(text: string): number | null {
  const cleaned = text
    .trim()
    .replace(/^\$\s*/, "")
    .replace(/,/g, "");
  const match = /^(\d*)(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!match || cleaned === "" || cleaned === ".") return null;
  const cents = Number(match[1] || "0") * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Cents as an editable dollar amount: "1250" or "7.50" (no "$" or commas). */
export function dollarsInput(cents: number): string {
  return (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
}
