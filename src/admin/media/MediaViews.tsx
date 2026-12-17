// The portal's photo and video screens:
//   - MediaPicker: pick files and watch them prepare and upload (the Log page uses it alone);
//   - MediaSection: a saved session's photos and videos, with add, remove and reorder (the
//     Edit page).
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { formatDate } from "../../../shared/dates";
import { type AdminMedia, MAX_MEDIA_PER_SESSION } from "../../../shared/schema";
import { adminApi } from "../api";
import { ErrorNotice, secondaryButton, smallButton } from "../ui";
import type { QueueItem, UploadQueue } from "./useUploadQueue";
import { useUploadQueue } from "./useUploadQueue";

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

const tile = "relative aspect-square overflow-hidden rounded-md border border-line bg-panel";
const fill = "absolute inset-0 h-full w-full object-cover";

function Preview({
  kind,
  url,
  label,
}: {
  kind: "photo" | "video";
  url: string | null;
  label: string;
}) {
  if (!url) return <div className={`${fill} animate-pulse bg-line/40`} aria-hidden="true" />;
  return kind === "photo" ? (
    <img src={url} alt={label} className={fill} loading="lazy" />
  ) : (
    // #t=0.1 makes phones show the first frame instead of a blank box.
    <video
      src={`${url}#t=0.1`}
      className={fill}
      preload="metadata"
      muted
      playsInline
      aria-label={label}
    />
  );
}

function Caption({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-x-0 bottom-0 bg-black/75 px-2 py-1 text-xs text-white">
      {children}
    </div>
  );
}

function ProgressBar({ value }: { value: number }) {
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      className="mt-1 h-1.5 overflow-hidden rounded bg-line"
    >
      <div className="h-full bg-gold transition-[width]" style={{ width: `${value * 100}%` }} />
    </div>
  );
}

const stateText: Record<QueueItem["state"], string> = {
  preparing: "Preparing…",
  ready: "Ready to upload",
  uploading: "Uploading",
  done: "Uploaded ✓",
  failed: "Not uploaded",
};

/** One picked file on its way: preview, progress or problem, and what can be done. */
function QueueTile({
  item,
  onRemove,
  onRetry,
}: {
  item: QueueItem;
  onRemove?: () => void;
  onRetry?: () => void;
}) {
  const label = `${item.kind === "video" ? "Video" : "Photo"} ${item.name}`;
  return (
    <li className="space-y-1">
      <div className={tile}>
        <Preview kind={item.kind} url={item.previewUrl} label={label} />
        <Caption>
          {stateText[item.state]}
          {item.state === "uploading" && ` ${Math.round(item.progress * 100)}%`}
          {item.state === "uploading" && <ProgressBar value={item.progress} />}
        </Caption>
      </div>
      {item.error && <p className="text-xs font-semibold text-red-400">{item.error}</p>}
      <div className="flex flex-wrap gap-1">
        {item.state === "failed" && item.retryable && onRetry && (
          <button type="button" className={smallButton} onClick={onRetry}>
            Try again
          </button>
        )}
        {item.state !== "done" && onRemove && (
          <button
            type="button"
            className={smallButton}
            onClick={onRemove}
            aria-label={`Remove ${label}`}
          >
            Remove
          </button>
        )}
      </div>
    </li>
  );
}

/** The "Add photos or videos" button, with a hidden file input behind it. */
function AddButton({
  remaining,
  onFiles,
}: {
  remaining: number;
  onFiles: (files: File[]) => void;
}) {
  const inputId = useId();
  const [skipped, setSkipped] = useState(0);
  if (remaining <= 0) {
    return (
      <p className="text-sm">
        This session has the most it can hold ({MAX_MEDIA_PER_SESSION} photos and videos).
      </p>
    );
  }
  return (
    <div>
      <label htmlFor={inputId} className={`${secondaryButton} cursor-pointer`}>
        ＋ Add photos or videos
      </label>
      <input
        id={inputId}
        type="file"
        accept="image/*,video/*"
        multiple
        className="sr-only"
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = ""; // picking the same file again still fires
          setSkipped(Math.max(0, picked.length - remaining));
          if (picked.length > 0) onFiles(picked.slice(0, remaining));
        }}
      />
      {skipped > 0 && (
        <p className="mt-2 text-sm text-amber-300">
          Only {remaining} more fit, so {skipped} {skipped === 1 ? "wasn't" : "weren't"} added.
        </p>
      )}
    </div>
  );
}

const about =
  `Up to ${MAX_MEDIA_PER_SESSION} per session; videos up to 250 MB. The location your phone ` +
  "saved in them is removed before upload; the time they were taken is kept.";

/**
 * Pick files for a session not saved yet (the Log page). After Save, `sessionId` is set and
 * the picked files upload; failed ones can be tried again from here.
 */
export function MediaPicker({ queue, sessionId }: { queue: UploadQueue; sessionId?: number }) {
  const uploading = sessionId !== undefined;
  const active = queue.items.filter((item) => !(item.state === "failed" && !item.retryable));
  return (
    <section aria-label="Photos and videos" className="space-y-3">
      {!uploading && (
        <>
          <p className="text-sm font-semibold text-gold">Photos or videos (optional)</p>
          <p className="text-sm">{about}</p>
        </>
      )}
      {queue.items.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {queue.items.map((item) => (
            <QueueTile
              key={item.key}
              item={item}
              onRemove={item.state === "uploading" ? undefined : () => queue.remove(item.key)}
              onRetry={uploading ? () => void queue.retry(item.key, sessionId) : undefined}
            />
          ))}
        </ul>
      )}
      {!uploading && (
        <AddButton
          remaining={MAX_MEDIA_PER_SESSION - active.length}
          onFiles={(files) => queue.add(files)}
        />
      )}
    </section>
  );
}

/** A saved session's photos and videos (the Edit page). New files upload straight away. */
export function MediaSection({ sessionId }: { sessionId: number }) {
  const [saved, setSaved] = useState<AdminMedia[] | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const list = await adminApi.media(sessionId);
      if (mounted.current) setSaved(list);
    } catch (error) {
      if (mounted.current) setFailure(error);
    }
  }, [sessionId]);
  useEffect(() => void load(), [load]);

  const queue = useUploadQueue({ onUploaded: () => void load() });
  // Finished uploads show from the server list; drop them from the queue once it has them.
  const savedIds = new Set(saved?.map((m) => m.id));
  useEffect(() => {
    if (
      queue.items.some((item) => item.state === "done" && item.media && savedIds.has(item.media.id))
    ) {
      queue.clearDone();
    }
  });

  const inQueue = new Set(queue.items.map((item) => item.mediaId).filter(Boolean));
  const shown = (saved ?? []).filter((m) => !inQueue.has(m.id));
  const remaining =
    MAX_MEDIA_PER_SESSION -
    shown.length -
    queue.items.filter((i) => i.state !== "failed" || i.retryable).length;

  /** Runs a change; the list comes back with it (reorder) or is reloaded (remove). */
  async function act(work: () => Promise<unknown>) {
    setFailure(null);
    setBusy(true);
    try {
      const result = await work();
      if (Array.isArray(result)) setSaved(result as AdminMedia[]);
      else await load();
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }

  function move(index: number, by: -1 | 1) {
    const ids = shown.map((m) => m.id);
    const [moved] = ids.splice(index, 1);
    if (moved === undefined) return;
    ids.splice(index + by, 0, moved);
    void act(() => adminApi.reorderMedia(sessionId, ids));
  }

  return (
    <section className="mt-10 max-w-xl border-t border-line pt-6" aria-labelledby="media-heading">
      <h2 id="media-heading" className="mb-2 font-bold text-gold">
        Photos and videos
      </h2>
      <p className="mb-4 text-sm">{about}</p>
      {saved === null && failure === null && <p className="text-sm">Loading…</p>}
      {failure !== null && (
        <div className="mb-3">
          <ErrorNotice error={failure} />
        </div>
      )}
      {(shown.length > 0 || queue.items.length > 0) && (
        <ul className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {shown.map((media, index) => (
            <SavedTile
              key={media.id}
              media={media}
              first={index === 0}
              last={index === shown.length - 1}
              disabled={busy || queue.busy}
              onMove={(by) => move(index, by)}
              onRemove={() => act(() => adminApi.deleteMedia(media.id))}
            />
          ))}
          {queue.items.map((item) => (
            <QueueTile
              key={item.key}
              item={item}
              onRemove={() => queue.remove(item.key)}
              onRetry={() => void queue.retry(item.key, sessionId)}
            />
          ))}
        </ul>
      )}
      {saved !== null && (
        <AddButton remaining={remaining} onFiles={(files) => queue.add(files, sessionId)} />
      )}
    </section>
  );
}

function SavedTile({
  media,
  first,
  last,
  disabled,
  onMove,
  onRemove,
}: {
  media: AdminMedia;
  first: boolean;
  last: boolean;
  disabled: boolean;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const what = media.kind === "video" ? "video" : "photo";
  const taken = formatTakenAt(media.takenAt);
  return (
    <li className="space-y-1">
      <div className={tile}>
        {media.status === "ready" ? (
          <a href={media.url} target="_blank" rel="noreferrer" className="block h-full">
            <Preview
              kind={media.kind}
              url={media.url}
              label={`${what}${taken ? `, taken ${taken}` : ""}`}
            />
          </a>
        ) : (
          <div className={`${fill} flex items-center justify-center p-2 text-center text-xs`}>
            This upload didn't finish
          </div>
        )}
        {media.kind === "video" && media.status === "ready" && (
          <Caption>▶ Video {formatDuration(media.durationSeconds) ?? ""}</Caption>
        )}
      </div>
      {taken && <p className="text-xs">Taken {taken}</p>}
      {asking ? (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-xs font-semibold text-white">Remove this {what}?</span>
          <button type="button" className={smallButton} disabled={disabled} onClick={onRemove}>
            Yes, remove
          </button>
          <button type="button" className={smallButton} onClick={() => setAsking(false)}>
            Keep
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            className={smallButton}
            disabled={disabled || first}
            onClick={() => onMove(-1)}
            aria-label={`Move this ${what} earlier`}
          >
            ←
          </button>
          <button
            type="button"
            className={smallButton}
            disabled={disabled || last}
            onClick={() => onMove(1)}
            aria-label={`Move this ${what} later`}
          >
            →
          </button>
          <button
            type="button"
            className={smallButton}
            disabled={disabled}
            onClick={() => setAsking(true)}
          >
            Remove
          </button>
        </div>
      )}
    </li>
  );
}
