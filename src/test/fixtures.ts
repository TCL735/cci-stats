import type { PersonaSummary, SeasonResponse, Session } from "../../shared/schema";

let nextId = 1;

export function session(overrides: Partial<Session> = {}): Session {
  return {
    id: nextId++,
    date: "2025-01-17",
    venue: "Aria",
    rewardsProgram: "MGM",
    game: "$25 Crapless",
    featureBet: null,
    buyInCents: 300_000,
    colorUpCents: 1_402_500,
    durationMinutes: null,
    crew: null,
    dealerGrade: null,
    floorGrade: null,
    bonus: null,
    notes: null,
    ...overrides,
  };
}

export const tenTon: PersonaSummary = {
  slug: "ten-ton",
  displayName: "Ten Ton is Number 1",
  bio: "Co-host of the Casino Tears podcast.",
  winColor: "#00ff00",
  lossColor: "#ff00ff",
  seasons: [
    { year: 2025, sessions: 2, trips: 2, netCents: 852_500 },
    { year: 2024, sessions: 51, trips: 39, netCents: 502_000 },
  ],
};

export const season2025: SeasonResponse = {
  persona: tenTon,
  year: 2025,
  sessions: [
    session({ date: "2025-01-17", notes: "capitalized on RR big roll" }),
    session({
      date: "2025-01-19",
      venue: "Planet Hollywood",
      rewardsProgram: "CET",
      buyInCents: 250_000,
      colorUpCents: 0,
      notes: "<b>lukewarm</b> table",
    }),
  ],
};

/** Narrows away null/undefined in tests, failing loudly instead of using `!`. */
export function defined<T>(value: T | null | undefined, what = "value"): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what} to exist`);
  return value;
}
