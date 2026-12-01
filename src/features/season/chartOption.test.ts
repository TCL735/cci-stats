import { describe, expect, it } from "vitest";
import { groupTrips } from "../../../shared/stats";
import { defined, session } from "../../test/fixtures";
import { colors } from "../../theme";
import { escapeHtml, seasonChartOption, tooltipHtml } from "./chartOption";

describe("season chart", () => {
  const trips = groupTrips([
    session({ date: "2025-01-04", buyInCents: 100, colorUpCents: 50 }),
    session({ date: "2025-01-05", buyInCents: 100, colorUpCents: 400 }),
    session({ date: "2025-01-06", buyInCents: 100, colorUpCents: 100 }),
  ]);

  it("plots the running total in dollars, one point per trip", () => {
    const option = seasonChartOption(trips);
    const series = (option.series as { data: [number, number][] }[])[0];
    expect(series?.data.map(([, dollars]) => dollars)).toEqual([-0.5, 2.5, 2.5]);
  });

  it("colors each segment by the trip it leads into (loss, win, break-even)", () => {
    const option = seasonChartOption(trips);
    const pieces = (option.visualMap as { pieces: { color: string }[] }).pieces;
    expect(pieces.map((p) => p.color)).toEqual([colors.loss, colors.win, colors.muted]);
  });

  it("escapes user-entered text in the tooltip", () => {
    const [trip] = groupTrips([session({ venue: `<img src=x onerror="alert(1)">` })]);
    const html = tooltipHtml(defined(trip), 0);
    expect(html).not.toContain("<img");
    expect(html).toContain(escapeHtml(`<img src=x onerror="alert(1)">`));
  });
});
