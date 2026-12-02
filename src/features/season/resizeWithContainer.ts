import type { ECharts } from "echarts/core";

type ResizableChart = Pick<ECharts, "getWidth" | "getHeight" | "resize">;

/**
 * Keeps a chart sized to its container. Returns a function that stops watching.
 *
 * ResizeObserver also reports the container's size once, as soon as it starts watching.
 * A resize redraws the chart without animation, so acting on that first report would cut
 * the line's draw-in animation short. Only real size changes resize the chart.
 */
export function resizeWithContainer(chart: ResizableChart, element: Element): () => void {
  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return;
    const { width, height } = entry.contentRect;
    // ECharts measures whole pixels, so ignore sub-pixel differences.
    const changed =
      Math.abs(width - chart.getWidth()) >= 1 || Math.abs(height - chart.getHeight()) >= 1;
    if (changed) chart.resize();
  });
  observer.observe(element);
  return () => observer.disconnect();
}
