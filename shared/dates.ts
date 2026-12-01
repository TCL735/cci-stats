// Session dates are calendar days stored as 'YYYY-MM-DD' strings. They are never converted
// to the viewer's time zone, so a session on Jan 4 shows as Jan 4 everywhere.

export function yearOf(isoDate: string): number {
  return Number(isoDate.slice(0, 4));
}

/** Half-open range [from, to) covering a whole calendar year, for SQL range filters. */
export function yearRange(year: number): { from: string; to: string } {
  return { from: `${year}-01-01`, to: `${year + 1}-01-01` };
}

const styles = {
  short: { month: "short", day: "numeric" },
  medium: { month: "short", day: "numeric", year: "numeric" },
  long: { weekday: "short", month: "long", day: "numeric", year: "numeric" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

const formatters = new Map<keyof typeof styles, Intl.DateTimeFormat>();

/** 'Jan 4' (short), 'Jan 4, 2025' (medium) or 'Sat, January 4, 2025' (long). */
export function formatDate(isoDate: string, style: keyof typeof styles = "medium"): string {
  let f = formatters.get(style);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { ...styles[style], timeZone: "UTC" });
    formatters.set(style, f);
  }
  const [y, m, d] = isoDate.split("-").map(Number);
  return f.format(new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)));
}
