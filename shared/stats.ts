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

export interface SeasonStats {
  netCents: number;
  buyInCents: number;
  trips: number;
  sessions: number;
  winningSessions: number;
  losingSessions: number;
  bestTrip: { date: string; netCents: number } | null;
  worstTrip: { date: string; netCents: number } | null;
}

export function seasonStats(sessions: readonly DatedSession[]): SeasonStats {
  const trips = groupTrips(sessions);
  let best: Trip | null = null;
  let worst: Trip | null = null;
  for (const trip of trips) {
    if (!best || trip.netCents > best.netCents) best = trip;
    if (!worst || trip.netCents < worst.netCents) worst = trip;
  }
  const nets = sessions.map(netCents);
  return {
    netCents: nets.reduce((sum, n) => sum + n, 0),
    buyInCents: sessions.reduce((sum, s) => sum + s.buyInCents, 0),
    trips: trips.length,
    sessions: sessions.length,
    winningSessions: nets.filter((n) => n > 0).length,
    losingSessions: nets.filter((n) => n < 0).length,
    bestTrip: best && { date: best.date, netCents: best.netCents },
    worstTrip: worst && { date: worst.date, netCents: worst.netCents },
  };
}
