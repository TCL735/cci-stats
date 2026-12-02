// Builds the ECharts configuration for a season's running win/loss line. Pure, so it's
// easy to test. Each segment of the line is colored by the trip it leads into: neon green
// for a winning trip, neon pink for a losing one.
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
import { cumulativeSeries, type Trip } from "../../../shared/stats";
import { colors, outcomeColor, outcomeText } from "../../theme";

export type ChartOption = ComposeOption<
  LineSeriesOption | GridComponentOption | TooltipComponentOption | VisualMapComponentOption
>;

const DAY = 24 * 60 * 60 * 1000;

/** The line draws itself left to right, trip by trip, at the original site's pace... */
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

/** Tooltip HTML. Every piece of user-entered data is escaped before it's inserted. */
export function tooltipHtml(trip: Trip<Session>, cumulativeCents: number): string {
  const venues = trip.sessions
    .map((s) => `<li>${escapeHtml(s.venue)} ${money(netCents(s))}</li>`)
    .join("");
  return [
    `<div class="space-y-1 text-sm text-muted">`,
    `<div class="font-bold text-gold">${formatDate(trip.date, "long")}</div>`,
    `<div>Trip: ${money(trip.netCents)}</div>`,
    `<div>Season: ${money(cumulativeCents)}</div>`,
    `<ul>${venues}</ul>`,
    `</div>`,
  ].join("");
}

export function seasonChartOption(
  trips: Trip<Session>[],
  { animate = true }: { animate?: boolean } = {},
): ChartOption {
  const points = cumulativeSeries(trips);
  const times = points.map((p) => toTime(p.trip.date));
  const first = times[0] ?? Date.now();
  const last = times[times.length - 1] ?? first;

  return {
    animation: animate,
    animationDuration: Math.min(points.length * DRAW_MS_PER_TRIP, MAX_DRAW_MS),
    grid: { left: 8, right: 84, top: 24, bottom: 8, containLabel: true }, // right: room for the end label
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line", lineStyle: { color: colors.gold } },
      backgroundColor: colors.panel,
      borderColor: colors.gold,
      formatter: (params) => {
        const index = (Array.isArray(params) ? params[0] : params)?.dataIndex ?? 0;
        const point = points[index];
        return point ? tooltipHtml(point.trip, point.cumulativeCents) : "";
      },
    },
    xAxis: {
      type: "time",
      min: first - DAY,
      max: last + DAY,
      axisLabel: { color: colors.gold, hideOverlap: true, formatter: "{MMM} {d}" },
      axisLine: { lineStyle: { color: colors.line } },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      axisLabel: { color: colors.gold, formatter: (dollars: number) => formatMoney(dollars * 100) },
      splitLine: { lineStyle: { color: colors.line } },
    },
    visualMap: {
      type: "piecewise",
      show: false,
      dimension: 0,
      pieces: points.map((p, i) => ({
        ...(i > 0 ? { gt: times[i - 1] } : {}),
        lte: times[i],
        color: outcomeColor[outcomeOf(p.trip.netCents)],
      })),
    },
    series: [
      {
        type: "line",
        showSymbol: points.length < 2,
        symbolSize: 6,
        lineStyle: { width: 3 },
        data: points.map((p, i) => [times[i], p.cumulativeCents / 100]),
        endLabel: {
          show: true,
          color: colors.gold,
          // Rides the tip of the line and counts through the running total as it draws.
          valueAnimation: true,
          formatter: ({ value }) => endLabelText(value),
        },
      },
    ],
  };
}
