// Pure season math, shared by the frontend (chart, table, summary) and tests.
import { type MoneyFields, netCents } from "./money";

export interface DatedSession extends MoneyFields {
  date: string;
}

/** All of a persona's sessions on one calendar day. */
export interface Trip<S extends DatedSession = DatedSession> {
  date: string;
  sessions: S[];
  buyInCents: number;
  netCents: number;
}

/** Groups sessions into trips, oldest first. Session order within a day is preserved. */
export function groupTrips<S extends DatedSession>(sessions: readonly S[]): Trip<S>[] {
  const byDate = new Map<string, Trip<S>>();
  for (const session of sessions) {
    let trip = byDate.get(session.date);
    if (!trip) {
      trip = { date: session.date, sessions: [], buyInCents: 0, netCents: 0 };
      byDate.set(session.date, trip);
    }
    trip.sessions.push(session);
    trip.buyInCents += session.buyInCents;
    trip.netCents += netCents(session);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** One point per trip on the running season-to-date line. */
export interface SeasonPoint<S extends DatedSession = DatedSession> {
  trip: Trip<S>;
  cumulativeCents: number;
}

export function cumulativeSeries<S extends DatedSession>(
  trips: readonly Trip<S>[],
): SeasonPoint<S>[] {
  let running = 0;
  return trips.map((trip) => {
    running += trip.netCents;
    return { trip, cumulativeCents: running };
  });
}

/** One session's result, for the season's best and worst. */
export interface SessionResult {
  date: string;
  netCents: number;
}

export interface SeasonStats {
  netCents: number;
  buyInCents: number;
  sessions: number;
  winningSessions: number;
  losingSessions: number;
  /** The single session that won the most, and the one that lost the most (the earlier on a tie). */
  bestSession: SessionResult | null;
  worstSession: SessionResult | null;
}

export function seasonStats(sessions: readonly DatedSession[]): SeasonStats {
  const results = [...sessions]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((s) => ({ date: s.date, netCents: netCents(s) }));
  let best: SessionResult | null = null;
  let worst: SessionResult | null = null;
  for (const result of results) {
    if (!best || result.netCents > best.netCents) best = result;
    if (!worst || result.netCents < worst.netCents) worst = result;
  }
  const nets = results.map((r) => r.netCents);
  return {
    netCents: nets.reduce((sum, n) => sum + n, 0),
    buyInCents: sessions.reduce((sum, s) => sum + s.buyInCents, 0),
    sessions: sessions.length,
    winningSessions: nets.filter((n) => n > 0).length,
    losingSessions: nets.filter((n) => n < 0).length,
    bestSession: best,
    worstSession: worst,
  };
}
