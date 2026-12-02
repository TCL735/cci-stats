import { afterEach, describe, expect, it, vi } from "vitest";
import { resizeWithContainer } from "./resizeWithContainer";

type Report = (entries: { contentRect: { width: number; height: number } }[]) => void;

describe("resizeWithContainer", () => {
  let report: Report = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: Report) {
        report = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  afterEach(() => vi.clearAllMocks());

  const chart = { getWidth: () => 800, getHeight: () => 400, resize: vi.fn() };
  const element = document.createElement("div");

  it("ignores the first report of the size the chart already has, so the line can draw in", () => {
    resizeWithContainer(chart, element);
    report([{ contentRect: { width: 800, height: 400 } }]);
    report([{ contentRect: { width: 799.6, height: 400.4 } }]); // sub-pixel rounding
    expect(chart.resize).not.toHaveBeenCalled();
  });

  it("resizes when the container really changes size", () => {
    resizeWithContainer(chart, element);
    report([{ contentRect: { width: 390, height: 400 } }]);
    report([{ contentRect: { width: 800, height: 320 } }]);
    expect(chart.resize).toHaveBeenCalledTimes(2);
  });

  it("stops watching when cleaned up", () => {
    resizeWithContainer(chart, element)();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
