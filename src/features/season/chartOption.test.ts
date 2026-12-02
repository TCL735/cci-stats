import { describe, expect, it } from "vitest";
import { groupTrips } from "../../../shared/stats";
import { defined, session } from "../../test/fixtures";
import { colors } from "../../theme";
import {
  DRAW_MS_PER_TRIP,
  endLabelText,
  escapeHtml,
  MAX_DRAW_MS,
  seasonChartOption,
  tooltipHtml,
} from "./chartOption";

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

  describe("draw-in animation", () => {
    type EndLabel = { valueAnimation?: boolean; formatter: (p: { value: unknown }) => string };
    const endLabel = (option: ReturnType<typeof seasonChartOption>) =>
      (option.series as { endLabel: EndLabel }[])[0]?.endLabel;

    it("draws the line trip by trip at the original pace", () => {
      const option = seasonChartOption(trips);
      expect(option.animation).toBe(true);
      expect(option.animationDuration).toBe(3 * DRAW_MS_PER_TRIP);
    });

    it("caps the draw time for a long season", () => {
      const many = groupTrips(
        Array.from({ length: 200 }, (_, i) =>
          session({ date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10) }),
        ),
      );
      expect(seasonChartOption(many).animationDuration).toBe(MAX_DRAW_MS);
    });

    it("doesn't animate when the viewer prefers reduced motion", () => {
      expect(seasonChartOption(trips, { animate: false }).animation).toBe(false);
    });

    it("counts the end label through the running total as the line draws", () => {
      const label = defined(endLabel(seasonChartOption(trips)), "end label");
      expect(label.valueAnimation).toBe(true);
      // ECharts passes the in-between [time, dollars] point while drawing...
      expect(label.formatter({ value: [0, 1.25] })).toBe("+$1.25");
      // ...and the last point once it's done.
      expect(label.formatter({ value: [0, 2.5] })).toBe("+$2.50");
    });
  });
});

describe("end label text", () => {
  it("shows signed whole dollars, or cents when there are any", () => {
    expect(endLabelText([0, 5020])).toBe("+$5,020");
    expect(endLabelText([0, -11299])).toBe("-$11,299");
    expect(endLabelText([0, 0.07])).toBe("+$0.07"); // 0.07 * 100 isn't exactly 7 in floating point
    expect(endLabelText(0)).toBe("$0");
  });

  it("never shows NaN", () => {
    expect(endLabelText(undefined)).toBe("$0");
    expect(endLabelText([0, "oops"])).toBe("$0");
  });
});
