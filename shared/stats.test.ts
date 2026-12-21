import { describe, expect, it } from "vitest";
import { formatDate, yearOf, yearRange } from "./dates";
import { formatMoney, netCents, outcomeOf } from "./money";
import { cumulativeSeries, groupTrips, seasonStats } from "./stats";

const s = (date: string, buyIn: number, colorUp: number) => ({
  date,
  buyInCents: buyIn * 100,
  colorUpCents: colorUp * 100,
});

describe("money", () => {
  it("computes win/loss and treats break-even as its own outcome", () => {
    expect(netCents(s("2025-01-01", 1000, 1500))).toBe(50_000);
    expect(outcomeOf(1)).toBe("win");
    expect(outcomeOf(-1)).toBe("loss");
    expect(outcomeOf(0)).toBe("even");
  });

  it("formats whole dollars without cents, and signs gains when asked", () => {
    expect(formatMoney(125_000)).toBe("$1,250");
    expect(formatMoney(750)).toBe("$7.50");
    expect(formatMoney(125_000, { signed: true })).toBe("+$1,250");
    expect(formatMoney(-1_129_900, { signed: true })).toBe("-$11,299");
    expect(formatMoney(0, { signed: true })).toBe("$0");
  });
});

describe("dates", () => {
  it("never shifts a calendar day, whatever the viewer's time zone", () => {
    expect(formatDate("2025-01-04")).toBe("Jan 4, 2025");
    expect(formatDate("2025-01-04", "long")).toBe("Sat, January 4, 2025");
    expect(formatDate("2025-12-31", "short")).toBe("Dec 31");
  });

  it("derives years and SQL-friendly year ranges", () => {
    expect(yearOf("2024-07-13")).toBe(2024);
    expect(yearRange(2025)).toEqual({ from: "2025-01-01", to: "2026-01-01" });
  });
});

describe("season math", () => {
  const sessions = [
    s("2025-02-01", 10_000, 55), // two sessions on one day = one trip
    s("2025-01-17", 3_000, 14_025),
    s("2025-02-01", 5_000, 23),
    s("2025-01-19", 2_500, 2_500),
  ];

  it("groups sessions into trips, oldest first, keeping same-day order", () => {
    const trips = groupTrips(sessions);
    expect(trips.map((t) => t.date)).toEqual(["2025-01-17", "2025-01-19", "2025-02-01"]);
    expect(trips[2]?.sessions.map((x) => x.buyInCents)).toEqual([1_000_000, 500_000]);
    expect(trips[2]?.netCents).toBe((55 - 10_000 + 23 - 5_000) * 100);
  });

  it("builds the running season-to-date line", () => {
    const series = cumulativeSeries(groupTrips(sessions)).map((p) => p.cumulativeCents / 100);
    expect(series).toEqual([11_025, 11_025, 11_025 - 14_922]);
  });

  it("summarizes a season", () => {
    expect(seasonStats(sessions)).toEqual({
      netCents: (11_025 - 14_922) * 100,
      buyInCents: 20_500 * 100,
      sessions: 4,
      winningSessions: 1,
      losingSessions: 2,
      bestSession: { date: "2025-01-17", netCents: 1_102_500 },
      // The worst single session, not the worst day (that day had two losing sessions).
      worstSession: { date: "2025-02-01", netCents: -994_500 },
    });
  });

  it("handles an empty season", () => {
    expect(seasonStats([])).toMatchObject({
      netCents: 0,
      bestSession: null,
      worstSession: null,
    });
  });
});
