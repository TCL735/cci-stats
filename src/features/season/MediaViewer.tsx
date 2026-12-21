// A session's photos and videos on the public site: a button in the "Session pics" column
// opens them full screen, one at a time, with when each was taken.
//
// Uses a native <dialog> opened with showModal(): the browser traps focus inside it, closes
// it on Escape and puts focus back on the button afterwards.
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { formatDate } from "../../../shared/dates";
import type { SeasonSession } from "../../../shared/schema";
import { describeMedia, formatDuration, formatTakenAt } from "../../lib/mediaFormat";

type Open = (session: SeasonSession, opener: HTMLElement | null) => void;
const OpenMedia = createContext<Open>(() => {});

/** Lets any ProofButton inside open the viewer. */
export function MediaViewerProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SeasonSession | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback<Open>((next, from) => {
    opener.current = from;
    setSession(next);
  }, []);
  const close = useCallback(() => {
    setSession(null);
    // Back to the button that opened it (Safari doesn't focus a button when it's tapped,
    // so the dialog's own focus return can't be relied on).
    opener.current?.focus();
  }, []);
  return (
    <OpenMedia.Provider value={open}>
      {children}
      {session && <MediaViewer session={session} onClose={close} />}
    </OpenMedia.Provider>
  );
}

function CameraIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="mt-0.5 h-4 w-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

/**
 * "1 photo and 1 video", as a button that opens them. `stacked` puts the photos and the
 * videos on lines of their own ("1 photo" over "1 video"), to keep a table column narrow.
 */
export function ProofButton({
  session,
  stacked = false,
}: {
  session: SeasonSession;
  stacked?: boolean;
}) {
  const open = useContext(OpenMedia);
  if (session.media.length === 0) return <>—</>;
  const description = describeMedia(session.media);
  return (
    <button
      type="button"
      onClick={(event) => open(session, event.currentTarget)}
      aria-label={stacked ? description : undefined}
      className="inline-flex items-start gap-1.5 text-left text-gold underline-offset-2 hover:text-white hover:underline"
    >
      <CameraIcon />
      {stacked ? (
        <span aria-hidden="true">
          {description.split(" and ").map((part) => (
            <span key={part} className="block whitespace-nowrap">
              {part}
            </span>
          ))}
        </span>
      ) : (
        <span className="whitespace-nowrap">{description}</span>
      )}
    </button>
  );
}

function MediaViewer({ session, onClose }: { session: SeasonSession; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [unplayable, setUnplayable] = useState(false);
  const touchStart = useRef<number | null>(null);
  const count = session.media.length;
  const item = session.media[index];
  const go = useCallback(
    (by: number) => {
      setUnplayable(false);
      setIndex((i) => Math.min(count - 1, Math.max(0, i + by)));
    },
    [count],
  );

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (typeof element.showModal === "function") element.showModal();
    else element.setAttribute("open", "");
    const page = document.documentElement;
    const overflow = page.style.overflow;
    page.style.overflow = "hidden"; // no scrolling the page behind it
    return () => {
      page.style.overflow = overflow;
    };
  }, []);

  if (!item) return null;
  const where = `${session.venue}, ${formatDate(session.date)}`;
  const taken = formatTakenAt(item.takenAt);
  const label = `${item.kind === "photo" ? "Photo" : "Video"} ${index + 1} of ${count} from ${where}`;

  return (
    <dialog
      ref={dialog}
      aria-label={`Photos and videos from ${where}`}
      // Escape, Close and backdrop clicks all close the dialog natively; this runs after,
      // once the page behind it can take focus again.
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") go(-1);
        if (event.key === "ArrowRight") go(1);
      }}
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current?.close(); // a click on the backdrop
      }}
      className="m-auto h-dvh max-h-dvh w-full max-w-5xl bg-black p-0 text-muted backdrop:bg-black/90 sm:h-auto sm:max-h-[95dvh] sm:rounded-lg sm:border sm:border-line"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-line p-3">
          <p className="font-semibold text-gold">{where}</p>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="min-h-11 rounded-md border border-gold px-4 font-semibold text-gold hover:border-white hover:text-white"
          >
            Close
          </button>
        </div>

        <figure
          className="m-0 flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-3"
          onTouchStart={(event) => {
            touchStart.current = event.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(event) => {
            const start = touchStart.current;
            const end = event.changedTouches[0]?.clientX;
            if (start !== null && end !== undefined && Math.abs(end - start) > 50) {
              go(end < start ? 1 : -1);
            }
            touchStart.current = null;
          }}
        >
          {item.kind === "photo" ? (
            <img src={item.url} alt={label} className="max-h-[70dvh] max-w-full object-contain" />
          ) : unplayable ? (
            <p className="max-w-sm text-center">
              This video can't play in this browser.{" "}
              <a href={item.url} className="text-gold underline">
                Download it
              </a>{" "}
              to watch it.
            </p>
          ) : (
            // biome-ignore lint/a11y/useMediaCaption: clips of chips being counted have no speech to caption; the caption below says what and when
            <video
              key={item.url}
              src={item.url}
              controls
              playsInline
              preload="metadata"
              aria-label={label}
              onError={() => setUnplayable(true)}
              className="max-h-[70dvh] max-w-full"
            />
          )}
          <figcaption className="text-center text-sm">
            {taken && <span>Taken {taken} · </span>}
            {item.kind === "video" && item.durationSeconds !== null && (
              <span>{formatDuration(item.durationSeconds)} · </span>
            )}
            <span>
              {index + 1} of {count}
            </span>
            {item.kind === "photo" && (
              <>
                {" · "}
                <a href={item.url} target="_blank" rel="noreferrer" className="text-gold underline">
                  Full size
                </a>
              </>
            )}
          </figcaption>
        </figure>

        {count > 1 && (
          <div className="flex justify-between gap-3 border-t border-line p-3">
            <button
              type="button"
              onClick={() => go(-1)}
              disabled={index === 0}
              className="min-h-11 rounded-md border border-gold px-4 font-semibold text-gold hover:text-white disabled:opacity-40"
            >
              ← Previous
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              disabled={index === count - 1}
              className="min-h-11 rounded-md border border-gold px-4 font-semibold text-gold hover:text-white disabled:opacity-40"
            >
              Next →
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
