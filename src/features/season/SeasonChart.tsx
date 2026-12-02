// The season chart. Loaded lazily (see SeasonPage) so ECharts never delays first paint.
import { LineChart } from "echarts/charts";
import { GridComponent, TooltipComponent, VisualMapComponent } from "echarts/components";
import { init, use } from "echarts/core";
import { LabelLayout } from "echarts/features";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useMemo, useRef } from "react";
import type { Session } from "../../../shared/schema";
import type { Trip } from "../../../shared/stats";
import { seasonChartOption } from "./chartOption";
import { resizeWithContainer } from "./resizeWithContainer";

// Register only what we draw; ECharts tree-shakes the rest away.
use([LineChart, GridComponent, TooltipComponent, VisualMapComponent, LabelLayout, CanvasRenderer]);

interface Props {
  trips: Trip<Session>[];
  /** Text alternative for screen readers; the sessions table has the full data. */
  label: string;
}

export function SeasonChart({ trips, label }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const option = useMemo(() => {
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    return seasonChartOption(trips, { animate: !reduceMotion });
  }, [trips]);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const chart = init(element, undefined, { renderer: "canvas" });
    chart.setOption(option); // the line draws itself in, oldest trip to newest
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
