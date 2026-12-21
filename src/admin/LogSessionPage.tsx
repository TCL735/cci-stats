// /admin/log: log a session, usually on a phone at the casino.
//
// What's typed is kept in this browser tab (sessionStorage) until it's saved. If the sign-in
// has expired by the time "Save" is tapped, signing in again reloads the page, and the entry
// is still there.
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  Link,
  type LoaderFunctionArgs,
  useLoaderData,
  useRevalidator,
  useSearchParams,
} from "react-router";
import { formatDate, yearOf } from "../../shared/dates";
import type { AdminSession, Venue } from "../../shared/schema";
import { groupTrips, seasonStats } from "../../shared/stats";
import { Money } from "../components/Money";
import { useMe } from "./AdminLayout";
import { AdminApiError, adminApi } from "./api";
import { MediaPicker } from "./media/MediaViews";
import { type UploadQueue, useUploadQueue } from "./media/useUploadQueue";
import { SessionFields } from "./SessionFields";
import {
  emptyValues,
  type FieldErrors,
  fieldErrorsFromIssues,
  type SessionField,
  type SessionFormValues,
  toSessionInput,
} from "./sessionForm";
import {
  ErrorNotice,
  Field,
  input,
  Notice,
  PageHeading,
  primaryButton,
  secondaryButton,
  textLink,
} from "./ui";

export function logLoader({ request }: LoaderFunctionArgs) {
  return adminApi.venues(request.signal);
}

const DRAFT_KEY = "cci-admin:log-draft";
const LAST_TRACKER_KEY = "cci-admin:last-tracker";
const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

interface Draft {
  trackerId: number;
  values: SessionFormValues;
  savedAt: number;
}

function readDraft(): Draft | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null") as Draft | null;
    return draft && Date.now() - draft.savedAt < DRAFT_MAX_AGE_MS ? draft : null;
  } catch {
    return null;
  }
}

function writeDraft(draft: Draft | null) {
  try {
    if (draft) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Private browsing can refuse storage; the form still works, just without a draft.
  }
}

function rememberedTracker(): number | null {
  try {
    return Number(localStorage.getItem(LAST_TRACKER_KEY)) || null;
  } catch {
    return null;
  }
}

function rememberTracker(id: number) {
  try {
    localStorage.setItem(LAST_TRACKER_KEY, String(id));
  } catch {
    // Not remembering the tracker is fine.
  }
}

/** A tracker's sessions (all seasons), for game suggestions and the after-save totals. */
function useTrackerSessions(trackerId: number | null) {
  const [sessions, setSessions] = useState<AdminSession[]>([]);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (trackerId === null) return;
      try {
        setSessions(await adminApi.sessions(trackerId, null, signal));
      } catch {
        // Suggestions and totals are a nicety; saving reports its own errors.
      }
    },
    [trackerId],
  );
  useEffect(() => {
    setSessions([]);
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  return { sessions, reload: load };
}

interface Saved {
  session: AdminSession;
  trackerName: string;
}

export function LogSessionPage() {
  const me = useMe();
  const venues = useLoaderData<Venue[]>();
  const revalidator = useRevalidator();
  const [searchParams] = useSearchParams();

  // Worked out once: a ?tracker= link wins, then an unsaved draft, then the last one used.
  const [initial] = useState(() => {
    const draft = readDraft();
    const ids = new Set(me.personas.map((p) => p.id));
    const pick = [Number(searchParams.get("tracker")), draft?.trackerId, rememberedTracker()].find(
      (id): id is number => typeof id === "number" && ids.has(id),
    );
    return {
      trackerId: pick ?? me.personas[0]?.id ?? null,
      values: draft?.values ?? emptyValues(),
    };
  });

  const [trackerId, setTrackerId] = useState<number | null>(initial.trackerId);
  const [values, setValues] = useState<SessionFormValues>(initial.values);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const { sessions, reload } = useTrackerSessions(trackerId);
  const queue = useUploadQueue();

  const games = useMemo(
    () => [...new Set([...sessions].reverse().map((s) => s.game))].slice(0, 30),
    [sessions],
  );
  const venueNames = useMemo(() => venues.map((v) => v.name), [venues]);

  useEffect(() => {
    if (trackerId !== null && !saved) writeDraft({ trackerId, values, savedAt: Date.now() });
  }, [trackerId, values, saved]);

  if (me.personas.length === 0 || trackerId === null) {
    return (
      <>
        <PageHeading>Log a session</PageHeading>
        <Notice tone="info">There's no tracker to log a session for yet.</Notice>
      </>
    );
  }

  function change<F extends SessionField>(field: F, value: SessionFormValues[F]) {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (trackerId === null) return;
    setFailure(null);
    const converted = toSessionInput(values);
    if (!converted.ok) {
      setErrors(converted.errors);
      return;
    }
    setSaving(true);
    try {
      const session = await adminApi.createSession(trackerId, converted.input);
      writeDraft(null);
      rememberTracker(trackerId);
      const trackerName = me.personas.find((p) => p.id === trackerId)?.displayName ?? "";
      setSaved({ session, trackerName });
      if (queue.items.length > 0) void queue.uploadAll(session.id);
      void reload();
      revalidator.revalidate();
      window.scrollTo?.({ top: 0 });
    } catch (error) {
      if (error instanceof AdminApiError && error.issues.length > 0) {
        setErrors(fieldErrorsFromIssues(error.issues));
      }
      setFailure(error);
    } finally {
      setSaving(false);
    }
  }

  function logAnother() {
    // Same tracker, day and place: the next session is usually at the same casino.
    setValues({ ...emptyValues(values.date), venue: values.venue });
    setErrors({});
    setSaved(null);
    queue.clear();
  }

  if (saved) {
    return (
      <>
        <title>Saved · CCI.Vegas</title>
        <PageHeading>Saved</PageHeading>
        <SavedSummary saved={saved} sessions={sessions} />
        {queue.items.length > 0 && <UploadStatus queue={queue} sessionId={saved.session.id} />}
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            className={primaryButton}
            onClick={logAnother}
            disabled={queue.busy}
          >
            Log another session
          </button>
          <Link
            to={`/admin/trackers/${saved.session.personaId}?year=${yearOf(saved.session.date)}`}
            className={secondaryButton}
          >
            See all sessions
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <title>Log a session · CCI.Vegas</title>
      <PageHeading>Log a session</PageHeading>
      <form onSubmit={save} noValidate className="max-w-xl space-y-4">
        <Field label="Tracker">
          {(a11y) => (
            <select
              {...a11y}
              className={input}
              value={trackerId}
              onChange={(event) => setTrackerId(Number(event.target.value))}
            >
              {me.personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}
                </option>
              ))}
            </select>
          )}
        </Field>
        <SessionFields
          values={values}
          errors={errors}
          onChange={change}
          venues={venueNames}
          games={games}
        />
        {me.mediaUploads && <MediaPicker queue={queue} />}
        {failure !== null && <ErrorNotice error={failure} draftSaved />}
        {Object.values(errors).some(Boolean) && failure === null && (
          <Notice tone="error">Please fix the fields marked in red.</Notice>
        )}
        <button type="submit" className={`${primaryButton} w-full text-lg`} disabled={saving}>
          {saving ? "Saving…" : "Save session"}
        </button>
      </form>
    </>
  );
}

/** The picked photos and videos uploading to the session just saved. */
function UploadStatus({ queue, sessionId }: { queue: UploadQueue; sessionId: number }) {
  const failed = queue.items.filter((item) => item.state === "failed").length;
  return (
    <section className="mt-6 space-y-3" aria-labelledby="uploads-heading">
      <h2 id="uploads-heading" className="font-bold text-gold">
        Photos and videos
      </h2>
      <p className="text-sm" role="status">
        {queue.busy
          ? "Uploading. Keep this page open until they're done."
          : failed > 0
            ? `${failed} didn't upload. Try again, or add them later from the session's page.`
            : "All uploaded."}
      </p>
      <MediaPicker queue={queue} sessionId={sessionId} />
    </section>
  );
}

/** What the new session did to its day and season, once the season's sessions arrive. */
function SavedSummary({ saved, sessions }: { saved: Saved; sessions: AdminSession[] }) {
  const { session, trackerName } = saved;
  const year = yearOf(session.date);
  const season = sessions.filter((s) => yearOf(s.date) === year);
  const ready = season.some((s) => s.id === session.id);
  const trip = groupTrips(season).find((t) => t.date === session.date);
  const stats = seasonStats(season);

  return (
    <Notice tone="success">
      <p className="text-white">
        <span className="font-semibold">{session.venue}</span> on {formatDate(session.date)} for{" "}
        {trackerName}:{" "}
        <Money cents={session.colorUpCents - session.buyInCents} signed className="font-bold" />
        {!session.isPublic && " (hidden from the site)"}
      </p>
      {ready && trip && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="font-semibold text-gold">That day</dt>
          <dd className="m-0">
            <Money cents={trip.netCents} signed className="font-bold" /> over {trip.sessions.length}{" "}
            {trip.sessions.length === 1 ? "session" : "sessions"}
          </dd>
          <dt className="font-semibold text-gold">{year} season</dt>
          <dd className="m-0">
            <Money cents={stats.netCents} signed className="font-bold" /> over {stats.sessions}{" "}
            {stats.sessions === 1 ? "session" : "sessions"}
          </dd>
        </dl>
      )}
      <p className="mt-3 text-sm">
        Made a mistake?{" "}
        <Link to={`/admin/sessions/${session.id}`} className={textLink}>
          Edit this session
        </Link>
      </p>
    </Notice>
  );
}
