// The season chart: one running win/loss line per persona, racing on one date axis.
// Loaded lazily (see SeasonPage) so ECharts never delays first paint.
import { LineChart } from "echarts/charts";
import { GridComponent, TooltipComponent, VisualMapComponent } from "echarts/components";
import { init, use } from "echarts/core";
import { LabelLayout } from "echarts/features";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useMemo, useRef } from "react";
import { type ChartLine, seasonChartOption } from "./chartOption";
import { resizeWithContainer } from "./resizeWithContainer";

// Register only what we draw; ECharts tree-shakes the rest away.
use([LineChart, GridComponent, TooltipComponent, VisualMapComponent, LabelLayout, CanvasRenderer]);

interface Props {
  /** Keep this array stable (memoize it): a new one redraws the chart from scratch. */
  lines: readonly ChartLine[];
  /** Text alternative for screen readers; the sessions table has the full data. */
  label: string;
}

export function SeasonChart({ lines, label }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const option = useMemo(() => {
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    return seasonChartOption(lines, { animate: !reduceMotion });
  }, [lines]);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const chart = init(element, undefined, { renderer: "canvas" });
    chart.setOption(option); // the lines draw themselves in together, oldest trip to newest
    const stopResizing = resizeWithContainer(chart, element);
    return () => {
      stopResizing();
      chart.dispose();
    };
  }, [option]);

  return (
    <figure className="m-0">
      <div ref={container} className="h-80 w-full sm:h-[28rem]" aria-hidden="true" />
      <figcaption className="sr-only">{label}</figcaption>
    </figure>
  );
}
