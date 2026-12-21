import { lazy, Suspense, useMemo } from "react";
import { type LoaderFunctionArgs, NavLink, useLoaderData } from "react-router";
import { formatMoney } from "../../shared/money";
import { groupTrips, seasonStats } from "../../shared/stats";
import { SeasonSummary } from "../features/season/SeasonSummary";
import { TripsTable } from "../features/season/TripsTable";
import { api } from "../lib/api";
import { notFoundOn404, yearFromParam } from "../lib/loaders";
import { paletteOf } from "../theme";

// ECharts is the biggest dependency, so it loads after the page renders.
const SeasonChart = lazy(() =>
  import("../features/season/SeasonChart").then((m) => ({ default: m.SeasonChart })),
);

export async function seasonLoader({ params, request }: LoaderFunctionArgs) {
  const year = yearFromParam(params.year);
  return notFoundOn404(() => api.season(params.slug ?? "", year, request.signal));
}

export function SeasonPage() {
  const { persona, year, sessions } = useLoaderData<typeof seasonLoader>();
  const trips = useMemo(() => groupTrips(sessions), [sessions]);
  const stats = useMemo(() => seasonStats(sessions), [sessions]);
  const chartLines = useMemo(
    () => [{ name: persona.displayName, trips, palette: paletteOf(persona) }],
    [persona, trips],
  );

  return (
    <article>
      <title>{`${persona.displayName} · ${year} · CCI.Vegas`}</title>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-gold">{persona.displayName}</h1>
          {persona.bio && <p className="mt-1 max-w-2xl">{persona.bio}</p>}
        </div>
        {persona.seasons.length > 1 && (
          <nav aria-label="Seasons" className="flex gap-1">
            {persona.seasons.map((season) => (
              <NavLink
                key={season.year}
                to={`/${persona.slug}/${season.year}`}
                className={({ isActive }) =>
                  `rounded px-3 py-1 text-sm font-semibold ${isActive ? "bg-gold text-black" : "text-gold hover:text-white"}`
                }
              >
                {season.year}
              </NavLink>
            ))}
          </nav>
        )}
      </header>

      <SeasonSummary year={year} stats={stats} />

      <section aria-label="Win/loss over the season" className="mt-8">
        <Suspense
          fallback={<div className="h-80 w-full animate-pulse rounded-lg bg-panel sm:h-[28rem]" />}
        >
          <SeasonChart
            lines={chartLines}
            label={`Running win/loss for ${year}: ${formatMoney(stats.netCents, { signed: true })} over ${stats.sessions} ${stats.sessions === 1 ? "session" : "sessions"}.`}
          />
        </Suspense>
      </section>

      <TripsTable trips={trips} stats={stats} />
    </article>
  );
}
