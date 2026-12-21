import { describe, expect, it } from "vitest";
import { groupTrips } from "../../../shared/stats";
import { defined, session } from "../../test/fixtures";
import { colors } from "../../theme";
import {
  axisDateLabel,
  type ChartLine,
  DRAW_MS_PER_TRIP,
  endLabelText,
  escapeHtml,
  MAX_DRAW_MS,
  seasonChartOption,
  tooltipHtml,
} from "./chartOption";

type Option = ReturnType<typeof seasonChartOption>;
type EndLabel = { valueAnimation?: boolean; formatter: (p: { value: unknown }) => string };
type Series = { name: string; data: [number, number][]; endLabel: EndLabel };
type ColorMap = { seriesIndex: number; pieces: { color: string }[] };
type TooltipParam = { seriesIndex: number; dataIndex: number };

const seriesOf = (option: Option) => option.series as Series[];
const colorMapsOf = (option: Option) => option.visualMap as ColorMap[];
const tooltipFor = (option: Option, params: TooltipParam[]) =>
  (option.tooltip as { formatter: (p: TooltipParam[]) => string }).formatter(params);
const dollarsOf = (series: Series | undefined) => series?.data.map(([, dollars]) => dollars);

describe("season chart", () => {
  const trips = groupTrips([
    session({ date: "2025-01-04", buyInCents: 100, colorUpCents: 50 }),
    session({ date: "2025-01-05", buyInCents: 100, colorUpCents: 400 }),
    session({ date: "2025-01-06", buyInCents: 100, colorUpCents: 100 }),
  ]);
  const tenTon: ChartLine = { name: "Ten Ton", trips };

  it("plots the running total in dollars, one point per trip", () => {
    const [series] = seriesOf(seasonChartOption([tenTon]));
    expect(dollarsOf(series)).toEqual([-0.5, 2.5, 2.5]);
  });

  it("colors each segment by the trip it leads into (loss, win, break-even)", () => {
    const [colorMap] = colorMapsOf(seasonChartOption([tenTon]));
    expect(colorMap?.pieces.map((p) => p.color)).toEqual([colors.loss, colors.win, colors.muted]);
  });

  it("escapes user-entered text in the tooltip", () => {
    const [trip] = groupTrips([session({ venue: `<img src=x onerror="alert(1)">` })]);
    const html = tooltipHtml(defined(trip), 0, `<b>Name</b>`);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain(escapeHtml(`<img src=x onerror="alert(1)">`));
  });

  it("calls a day with one session a session, and a day with several a day", () => {
    const [one, two] = groupTrips([
      session({ date: "2025-01-04", buyInCents: 100, colorUpCents: 50 }),
      session({ date: "2025-01-05", buyInCents: 100, colorUpCents: 400 }),
      session({ date: "2025-01-05", buyInCents: 100, colorUpCents: 0 }),
    ]);
    expect(tooltipHtml(defined(one), -50)).toMatch(/<div>Session: <span[^>]*>-\$0\.50</);
    const day = tooltipHtml(defined(two), 150);
    expect(day).toMatch(/<div>Day: <span[^>]*>\+\$2</);
    expect(day).not.toMatch(/Trip|Session:/);
  });

  it("leaves the persona's name out of the tooltip when there's only one line", () => {
    const html = tooltipFor(seasonChartOption([tenTon]), [{ seriesIndex: 0, dataIndex: 1 }]);
    expect(html).not.toContain("Ten Ton");
    expect(html).toContain("+$2.50"); // season to date after the second trip
  });

  describe("several personas", () => {
    const rival: ChartLine = {
      name: "Rival",
      trips: groupTrips([
        session({ date: "2025-01-05", buyInCents: 100, colorUpCents: 0 }),
        session({ date: "2025-01-08", buyInCents: 100, colorUpCents: 300 }),
      ]),
      palette: { win: "#00ffff", loss: "#ffa500" },
    };
    const option = seasonChartOption([tenTon, rival]);

    it("draws one line per persona, each with its own running total", () => {
      const series = seriesOf(option);
      expect(series.map((s) => s.name)).toEqual(["Ten Ton", "Rival"]);
      expect(dollarsOf(series[1])).toEqual([-1, 1]);
    });

    it("closes every color piece on both ends (a one-trip season crashed ECharts otherwise)", () => {
      const oneTrip = seasonChartOption([{ name: "New", trips: trips.slice(0, 1) }]);
      const pieces = colorMapsOf(oneTrip)[0]?.pieces as { gt?: number; lte?: number }[];
      expect(pieces).toHaveLength(1);
      expect(pieces[0]?.gt).toBeLessThan(pieces[0]?.lte ?? 0);
      for (const map of colorMapsOf(option)) {
        for (const piece of map.pieces as { gt?: number; lte?: number }[]) {
          expect(Number.isFinite(piece.gt) && Number.isFinite(piece.lte)).toBe(true);
        }
      }
    });

    it("colors each line by its own trips, in its own palette", () => {
      const colorMaps = colorMapsOf(option);
      expect(colorMaps.map((m) => m.seriesIndex)).toEqual([0, 1]);
      expect(colorMaps[0]?.pieces.map((p) => p.color)).toEqual([
        colors.loss,
        colors.win,
        colors.muted,
      ]);
      expect(colorMaps[1]?.pieces.map((p) => p.color)).toEqual(["#ffa500", "#00ffff"]);
    });

    it("races the lines: one draw time for the whole chart, paced by the days anyone played", () => {
      // Jan 4, 5, 6 and 8; both personas played on Jan 5, which counts once.
      expect(option.animationDuration).toBe(4 * DRAW_MS_PER_TRIP);
      for (const series of seriesOf(option)) {
        expect(series).not.toHaveProperty("animationDuration");
        expect(series.endLabel.valueAnimation).toBe(true);
      }
    });

    it("spans every persona's dates", () => {
      const xAxis = option.xAxis as { min: number; max: number };
      const day = 24 * 60 * 60 * 1000;
      expect(xAxis.min).toBe(new Date(2025, 0, 4).getTime() - day);
      expect(xAxis.max).toBe(new Date(2025, 0, 8).getTime() + day);
      expect((option.xAxis as { minInterval: number }).minInterval).toBe(day);
    });

    it("shows each persona's trip, by name, when they played the same day", () => {
      const html = tooltipFor(option, [
        { seriesIndex: 0, dataIndex: 1 },
        { seriesIndex: 1, dataIndex: 0 },
      ]);
      expect(html).toContain("Ten Ton");
      expect(html).toContain("Rival");
      expect(html.indexOf("Ten Ton")).toBeLessThan(html.indexOf("Rival"));
    });

    it("skips personas with no trips", () => {
      const withEmpty = seasonChartOption([{ name: "Nobody", trips: [] }, rival]);
      expect(seriesOf(withEmpty).map((s) => s.name)).toEqual(["Rival"]);
      expect(colorMapsOf(withEmpty).map((m) => m.seriesIndex)).toEqual([0]);
    });
  });

  describe("draw-in animation", () => {
    it("draws the line trip by trip at the original pace", () => {
      const option = seasonChartOption([tenTon]);
      expect(option.animation).toBe(true);
      expect(option.animationDuration).toBe(3 * DRAW_MS_PER_TRIP);
    });

    it("caps the draw time for a long season", () => {
      const many = groupTrips(
        Array.from({ length: 200 }, (_, i) =>
          session({ date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10) }),
        ),
      );
      expect(seasonChartOption([{ name: "Busy", trips: many }]).animationDuration).toBe(
        MAX_DRAW_MS,
      );
    });

    it("doesn't animate when the viewer prefers reduced motion", () => {
      expect(seasonChartOption([tenTon], { animate: false }).animation).toBe(false);
    });

    it("counts the end label through the running total as the line draws", () => {
      const [series] = seriesOf(seasonChartOption([tenTon]));
      const label = defined(series?.endLabel, "end label");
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

describe("date axis labels", () => {
  it("are in capitals, like the rest of the site", () => {
    expect(axisDateLabel(new Date(2025, 0, 4).getTime())).toBe("JAN 4");
    expect(axisDateLabel(new Date(2024, 11, 31).getTime())).toBe("DEC 31");
  });

  it("label the chart's date axis", () => {
    const xAxis = seasonChartOption([]).xAxis as { axisLabel: { formatter: unknown } };
    expect(xAxis.axisLabel.formatter).toBe(axisDateLabel);
  });
});
