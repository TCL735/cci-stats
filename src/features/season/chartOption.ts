// Builds the ECharts configuration for a season's running win/loss lines: one line per
// persona, all drawn on one date axis. Pure, so it's easy to test. Each segment of a line
// is colored by the trip it leads into, using that line's palette (by default neon green
// for a winning trip, neon pink for a losing one). All lines draw in together, in step by
// date, like a race.
import type { LineSeriesOption } from "echarts/charts";
import type {
  GridComponentOption,
  TooltipComponentOption,
  VisualMapComponentOption,
} from "echarts/components";
import type { ComposeOption } from "echarts/core";
import { formatDate } from "../../../shared/dates";
import { formatMoney, netCents, outcomeOf } from "../../../shared/money";
import type { Session } from "../../../shared/schema";
import { cumulativeSeries, type SeasonPoint, type Trip } from "../../../shared/stats";
import { colors, defaultLinePalette, type LinePalette, outcomeText } from "../../theme";

export type ChartOption = ComposeOption<
  LineSeriesOption | GridComponentOption | TooltipComponentOption | VisualMapComponentOption
>;

const DAY = 24 * 60 * 60 * 1000;

/** One persona's season on the chart. */
export interface ChartLine {
  /** Shown in the tooltip when the chart has more than one line. */
  name: string;
  trips: Trip<Session>[];
  /** Colors for winning and losing trips. Defaults to neon green and neon pink. */
  palette?: LinePalette;
}

/**
 * The lines draw themselves left to right at the original site's pace: this long for each
 * day anyone played (one persona's trip, or several personas' trips on the same day)...
 */
export const DRAW_MS_PER_TRIP = 200;
/** ...but never for longer than this, so a long season doesn't keep anyone waiting. */
export const MAX_DRAW_MS = 12_000;

/** The end label's text. While the line draws, ECharts passes in-between running totals. */
export function endLabelText(value: unknown): string {
  const dollars = Number(Array.isArray(value) ? value[1] : value);
  return formatMoney(Math.round((Number.isFinite(dollars) ? dollars : 0) * 100), { signed: true });
}

/** Midnight in the viewer's zone. ECharts' time axis labels use the viewer's zone too. */
function toTime(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1).getTime();
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function money(cents: number): string {
  return `<span class="${outcomeText[outcomeOf(cents)]}">${formatMoney(cents, { signed: true })}</span>`;
}

const axisDates = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/**
 * A date axis label in capitals, like the rest of the site: 'JAN 4'. The axis is drawn on a
 * canvas, which CSS can't capitalize. `time` is local midnight, as toTime makes it.
 */
export function axisDateLabel(time: number): string {
  return axisDates.format(time).toUpperCase();
}

/**
 * Tooltip HTML for one day's play. `name` labels whose it is when the chart has several
 * lines. The result is "Session" for a day with one session and "Day" for a day with
 * several, which are then listed one by one. User-entered data is escaped before it's inserted.
 */
export function tooltipHtml(trip: Trip<Session>, cumulativeCents: number, name?: string): string {
  const venues = trip.sessions
    .map((s) => `<li>${escapeHtml(s.venue)} ${money(netCents(s))}</li>`)
    .join("");
  return [
    `<div class="space-y-1 text-sm text-muted">`,
    name ? `<div class="font-bold text-white">${escapeHtml(name)}</div>` : "",
    `<div class="font-bold text-gold">${formatDate(trip.date, "long")}</div>`,
    `<div>${trip.sessions.length > 1 ? "Day" : "Session"}: ${money(trip.netCents)}</div>`,
    `<div>Season: ${money(cumulativeCents)}</div>`,
    `<ul>${venues}</ul>`,
    `</div>`,
  ].join("");
}

/**
 * Colors each segment of one line by the trip it leads into. Targets that line only.
 * Every piece is closed on both ends: ECharts turns an open-ended piece into an "outer"
 * color instead of a gradient stop, and a line whose only piece is open-ended (a season
 * with a single trip) then has no stops at all and crashes while drawing.
 */
function segmentColors(
  seriesIndex: number,
  points: SeasonPoint<Session>[],
  times: number[],
  palette: LinePalette,
): VisualMapComponentOption {
  const color = { ...palette, even: colors.muted };
  return {
    type: "piecewise",
    show: false,
    seriesIndex,
    dimension: 0,
    pieces: points.map((p, i) => ({
      gt: i > 0 ? times[i - 1] : (times[0] ?? 0) - DAY,
      lte: times[i],
      color: color[outcomeOf(p.trip.netCents)],
    })),
  };
}

export function seasonChartOption(
  lines: readonly ChartLine[],
  { animate = true }: { animate?: boolean } = {},
): ChartOption {
  const plotted = lines
    .filter((line) => line.trips.length > 0)
    .map((line) => {
      const points = cumulativeSeries(line.trips);
      return { ...line, points, times: points.map((p) => toTime(p.trip.date)) };
    });
  const allTimes = plotted.flatMap((line) => line.times);
  const first = allTimes.length ? Math.min(...allTimes) : Date.now();
  const last = allTimes.length ? Math.max(...allTimes) : first;
  const tripDays = new Set(allTimes).size;
  const named = plotted.length > 1;

  return {
    animation: animate,
    // One duration for the whole chart: every line sweeps across the same date axis at the
    // same speed, so at any moment all lines are drawn up to the same date.
    animationDuration: Math.min(tripDays * DRAW_MS_PER_TRIP, MAX_DRAW_MS),
    grid: { left: 8, right: 84, top: 24, bottom: 8, containLabel: true }, // right: room for the end labels
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line", lineStyle: { color: colors.gold } },
      backgroundColor: colors.panel,
      borderColor: colors.gold,
      // ECharts passes one entry per line that has a trip on the hovered date.
      formatter: (params) =>
        (Array.isArray(params) ? params : [params])
          .map(({ seriesIndex = 0, dataIndex }) => {
            const line = plotted[seriesIndex];
            const point = line?.points[dataIndex];
            return point
              ? tooltipHtml(point.trip, point.cumulativeCents, named ? line.name : undefined)
              : "";
          })
          .join(`<div class="h-3"></div>`),
    },
    xAxis: {
      type: "time",
      min: first - DAY,
      max: last + DAY,
      minInterval: DAY, // no half-day ticks (a repeated "Dec 6") on a season's first days
      axisLabel: { color: colors.gold, hideOverlap: true, formatter: axisDateLabel },
      axisLine: { lineStyle: { color: colors.line } },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      axisLabel: { color: colors.gold, formatter: (dollars: number) => formatMoney(dollars * 100) },
      splitLine: { lineStyle: { color: colors.line } },
    },
    visualMap: plotted.map((line, i) =>
      segmentColors(i, line.points, line.times, line.palette ?? defaultLinePalette),
    ),
    series: plotted.map(
      (line): LineSeriesOption => ({
        type: "line",
        name: line.name,
        showSymbol: line.points.length < 2,
        symbolSize: 6,
        lineStyle: { width: 3 },
        data: line.points.map((p, i) => [line.times[i], p.cumulativeCents / 100]),
        endLabel: {
          show: true,
          color: colors.gold,
          // Rides the tip of the line and counts through the running total as it draws.
          valueAnimation: true,
          formatter: ({ value }) => endLabelText(value),
        },
        // Lines that finish close together would stack their end labels; nudge them apart.
        labelLayout: { moveOverlap: "shiftY" },
      }),
    ),
  };
}
