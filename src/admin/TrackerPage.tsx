// /admin/trackers/:id?year=YYYY: one tracker's sessions, a season at a time, with the
// controls to edit, hide or show them, hide or show the whole season, and download it.
import { useMemo, useState } from "react";
import {
  Link,
  type LoaderFunctionArgs,
  useLoaderData,
  useParams,
  useRevalidator,
  useSearchParams,
} from "react-router";
import { formatDate, yearOf } from "../../shared/dates";
import { formatMoney, netCents } from "../../shared/money";
import type { AdminPersona, AdminSession } from "../../shared/schema";
import { groupTrips, seasonStats } from "../../shared/stats";
import { Money } from "../components/Money";
import { NotFoundPanel, useTracker } from "./AdminLayout";
import { adminApi } from "./api";
import { downloadText } from "./csv";
import { sessionsToCsv } from "./spreadsheet";
import {
  Badge,
  ErrorNotice,
  PageHeading,
  primaryButton,
  Swatches,
  secondaryButton,
  smallButton,
  textLink,
} from "./ui";

export function trackerLoader({ params, request }: LoaderFunctionArgs) {
  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Response("Not found", { status: 404 });
  // Every season at once: a tracker logs at most a few hundred sessions a year.
  return adminApi.sessions(id, null, request.signal);
}

export function TrackerPage() {
  const tracker = useTracker(useParams().id);
  return tracker ? <TrackerView tracker={tracker} /> : <NotFoundPanel />;
}

function TrackerView({ tracker }: { tracker: AdminPersona }) {
  const sessions = useLoaderData<AdminSession[]>();
  const revalidator = useRevalidator();
  const [searchParams, setSearchParams] = useSearchParams();
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const years = useMemo(() => {
    const set = new Set(sessions.map((s) => yearOf(s.date)));
    set.add(new Date().getFullYear());
    return [...set].sort((a, b) => b - a);
  }, [sessions]);
  const asked = Number(searchParams.get("year"));
  const year = years.includes(asked) ? asked : (years[0] ?? new Date().getFullYear());
  const season = useMemo(() => sessions.filter((s) => yearOf(s.date) === year), [sessions, year]);
  const trips = useMemo(() => groupTrips(season).reverse(), [season]);
  const stats = useMemo(() => seasonStats(season), [season]);
  const hiddenCount = season.filter((s) => !s.isPublic).length;
  const seasonHidden = tracker.hiddenSeasons.includes(year);

  async function run(work: () => Promise<unknown>) {
    setFailure(null);
    setBusy(true);
    try {
      await work();
      await revalidator.revalidate();
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }

  const fileName = (what: string) => `${tracker.slug}-${what}.csv`;

  return (
    <>
      <title>{`${tracker.displayName} · Admin · CCI.Vegas`}</title>
      <p className="mb-3">
        <Link to="/admin" className={textLink}>
          ← All trackers
        </Link>
      </p>
      <PageHeading sub={tracker.bio}>
        <span className="flex flex-wrap items-center gap-3">
          <Swatches winColor={tracker.winColor} lossColor={tracker.lossColor} />
          {tracker.displayName}
        </span>
      </PageHeading>
      {!tracker.isPublic && (
        <p className="-mt-2 mb-4">
          <Badge tone="warn">Hidden from the site</Badge>
        </p>
      )}

      <div className="mb-6 flex flex-wrap gap-2">
        <Link to={`/admin/log?tracker=${tracker.id}`} className={primaryButton}>
          ＋ Log a session
        </Link>
        <Link to={`/admin/trackers/${tracker.id}/settings`} className={secondaryButton}>
          Tracker settings
        </Link>
        <Link to={`/admin/import?tracker=${tracker.id}`} className={secondaryButton}>
          Import
        </Link>
        {sessions.length > 0 && (
          <button
            type="button"
            className={secondaryButton}
            onClick={() => downloadText(fileName("all-seasons"), sessionsToCsv(sessions))}
          >
            Download all (CSV)
          </button>
        )}
      </div>

      <nav aria-label="Seasons" className="mb-4 flex flex-wrap gap-1">
        {years.map((y) => (
          <button
            key={y}
            type="button"
            aria-current={y === year ? "page" : undefined}
            onClick={() => setSearchParams({ year: String(y) })}
            className={`rounded px-3 py-1.5 text-sm font-semibold ${y === year ? "bg-gold text-black" : "text-gold hover:text-white"}`}
          >
            {y}
            {tracker.hiddenSeasons.includes(y) && <span className="sr-only"> (hidden)</span>}
            {tracker.hiddenSeasons.includes(y) && <span aria-hidden="true"> ⦸</span>}
          </button>
        ))}
      </nav>

      <section
        aria-labelledby="season-heading"
        className="rounded-lg border border-line bg-panel p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="season-heading" className="text-lg font-bold text-gold">
              {year} season
            </h2>
            <p className="mt-1">
              <Money cents={stats.netCents} signed className="text-2xl font-extrabold" />
              <span className="ml-2 text-sm">
                {stats.sessions} {stats.sessions === 1 ? "session" : "sessions"} · {stats.trips}{" "}
                {stats.trips === 1 ? "trip" : "trips"} · {formatMoney(stats.buyInCents)} bought in
              </span>
            </p>
            {hiddenCount > 0 && (
              <p className="mt-1 text-sm">
                Includes {hiddenCount} hidden {hiddenCount === 1 ? "session" : "sessions"} the
                public doesn't see.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={smallButton}
              disabled={busy}
              onClick={() =>
                run(() => adminApi.setSeasonVisibility(tracker.id, year, seasonHidden))
              }
            >
              {seasonHidden ? `Show ${year} on the site` : `Hide ${year} from the site`}
            </button>
            {season.length > 0 && (
              <button
                type="button"
                className={smallButton}
                onClick={() => downloadText(fileName(String(year)), sessionsToCsv(season))}
              >
                Download {year} (CSV)
              </button>
            )}
            {tracker.isPublic && !seasonHidden && season.some((s) => s.isPublic) && (
              <Link to={`/${tracker.slug}/${year}`} className={smallButton}>
                View on the site
              </Link>
            )}
          </div>
        </div>
        {seasonHidden && (
          <p className="mt-3">
            <Badge tone="warn">The {year} season is hidden from the site</Badge>
          </p>
        )}
      </section>

      {failure !== null && (
        <div className="mt-4">
          <ErrorNotice error={failure} />
        </div>
      )}

      {trips.length === 0 ? (
        <p className="mt-6">
          No sessions in {year} yet.{" "}
          <Link to={`/admin/log?tracker=${tracker.id}`} className={textLink}>
            Log one
          </Link>
          .
        </p>
      ) : (
        <ol className="mt-6 space-y-4" aria-label={`${year} trips, newest first`}>
          {trips.map((trip) => (
            <li key={trip.date} className="rounded-lg border border-line">
              <div className="flex items-baseline justify-between gap-3 border-b border-line px-3 py-2 font-semibold">
                <span className="text-white">{formatDate(trip.date, "long")}</span>
                <Money cents={trip.netCents} signed />
              </div>
              <ul className="divide-y divide-line">
                {[...trip.sessions].reverse().map((session) => (
                  <SessionRow
                    key={session.id}
                    session={session}
                    busy={busy}
                    onToggle={() =>
                      run(() => adminApi.updateSession(session.id, { isPublic: !session.isPublic }))
                    }
                  />
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function SessionRow({
  session,
  busy,
  onToggle,
}: {
  session: AdminSession;
  busy: boolean;
  onToggle: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-3">
      <div className="min-w-0">
        <p className="font-semibold text-white">
          {session.venue} <span className="font-normal text-muted">· {session.game}</span>
        </p>
        <p className="text-sm">
          {formatMoney(session.buyInCents)} → {formatMoney(session.colorUpCents)} ={" "}
          <Money cents={netCents(session)} signed className="font-semibold" />
          {!session.isPublic && (
            <span className="ml-2">
              <Badge tone="warn">Hidden</Badge>
            </span>
          )}
        </p>
        {session.notes && <p className="mt-1 text-sm break-words">{session.notes}</p>}
      </div>
      <div className="flex gap-2">
        <Link to={`/admin/sessions/${session.id}`} className={smallButton}>
          Edit
        </Link>
        <button type="button" className={smallButton} disabled={busy} onClick={onToggle}>
          {session.isPublic ? "Hide" : "Show"}
          <span className="sr-only"> the {session.venue} session</span>
        </button>
      </div>
    </li>
  );
}
