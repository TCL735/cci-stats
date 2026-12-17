import { describe, expect, it } from "vitest";
import { describeMedia, formatDuration, formatTakenAt } from "./mediaFormat";

describe("media descriptions", () => {
  it("counts photos and videos in words", () => {
    expect(describeMedia([{ kind: "photo" }])).toBe("1 photo");
    expect(describeMedia([{ kind: "photo" }, { kind: "photo" }])).toBe("2 photos");
    expect(describeMedia([{ kind: "video" }, { kind: "photo" }, { kind: "video" }])).toBe(
      "1 photo and 2 videos",
    );
  });

  it("shows when it was taken in the phone's own time zone", () => {
    expect(formatTakenAt("2026-12-08T23:41:05-08:00")).toBe("Dec 8, 2026, 11:41 PM");
    expect(formatTakenAt("2026-12-09T00:05:00")).toBe("Dec 9, 2026, 12:05 AM");
    expect(formatTakenAt("2026-12-09T12:30:00+01:00")).toBe("Dec 9, 2026, 12:30 PM");
    expect(formatTakenAt(null)).toBeNull();
    expect(formatTakenAt("yesterday")).toBeNull();
  });

  it("shows a video's length as minutes and seconds", () => {
    expect(formatDuration(21.5)).toBe("0:22");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(null)).toBeNull();
  });
});
