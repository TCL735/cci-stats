// How session photos and videos are described, on the public site and in the admin portal.
import { formatDate } from "../../shared/dates";

/** "0:21", "1:05". */
export function formatDuration(seconds: number | null): string | null {
  if (seconds === null) return null;
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** As the phone recorded it: "Dec 8, 2026, 11:41 PM" in the time zone it was taken in. */
export function formatTakenAt(takenAt: string | null): string | null {
  if (!takenAt) return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(takenAt);
  if (!match) return null;
  if (takenAt.endsWith("Z")) {
    // Only UTC was recorded: show it in this browser's time zone.
    return new Date(takenAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  }
  const [, date = "", hours = "0", minutes = "00"] = match;
  const h = Number(hours);
  return `${formatDate(date)}, ${h % 12 || 12}:${minutes} ${h < 12 ? "AM" : "PM"}`;
}

/** "1 photo", "2 photos", "1 photo and 1 video". */
export function describeMedia(items: readonly { kind: "photo" | "video" }[]): string {
  const photos = items.filter((m) => m.kind === "photo").length;
  const videos = items.length - photos;
  const part = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return [photos && part(photos, "photo"), videos && part(videos, "video")]
    .filter(Boolean)
    .join(" and ");
}
