// Every session of the season, newest day first. A real <table> on wide screens and a
// stack of cards on phones. Both come from the same column definitions, and CSS (not JS)
// decides which one is shown.
//
// The table is kept narrow enough for a laptop screen, with nothing important hidden off to
// the right: a session's notes sit on a line of their own under its row, headings wrap onto
// two lines ("Color" over "up"), cells are tightly padded, and only the amounts and the
// date never wrap.
import { Fragment } from "react";
import { formatDate } from "../../../shared/dates";
import { formatMoney, outcomeOf } from "../../../shared/money";
import type { SeasonSession } from "../../../shared/schema";
import type { SeasonStats, Trip } from "../../../shared/stats";
import { Money } from "../../components/Money";
import { outcomeText } from "../../theme";
import { type Column, columnsFor } from "./columns";
import { MediaViewerProvider } from "./MediaViewer";

interface Props {
  trips: Trip<SeasonSession>[];
  stats: SeasonStats;
}

const cell = "px-2 py-2 align-top";
/** Headings sit on the bottom line, so a two-line one lines up with the one-line ones. */
const heading = "px-2 py-2 align-bottom text-xs";

export function TripsTable({ trips, stats }: Props) {
  const all = columnsFor(trips.flatMap((t) => t.sessions));
  const columns = all.filter((c) => !c.line);
  const lines = all.filter((c) => c.line);
  const newestFirst = [...trips].reverse();
  /** The long-text lines a session gets under its row: only those it has text for. */
  const linesOf = (session: SeasonSession) => lines.filter((c) => c.value?.(session) != null);

  return (
    <MediaViewerProvider>
      <section aria-labelledby="sessions-heading" className="mt-10">
        <h2 id="sessions-heading" className="mb-3 text-lg font-bold text-gold">
          Sessions
        </h2>

        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full border-collapse text-sm">
            <thead className="text-left text-gold">
              <tr className="border-b border-line">
                <th scope="col" className={heading}>
                  Date
                </th>
                {columns.map((c) => (
                  <th
                    key={c.id}
                    scope="col"
                    className={c.numeric ? `${heading} text-right` : heading}
                  >
                    {c.header}
                  </th>
                ))}
              </tr>
            </thead>
            {newestFirst.map((trip) => (
              <tbody key={trip.date} className="border-b border-line">
                {trip.sessions.map((session, i) => (
                  <Fragment key={session.id}>
                    <tr>
                      {i === 0 && (
                        <th
                          scope="rowgroup"
                          rowSpan={trip.sessions.reduce((n, s) => n + 1 + linesOf(s).length, 0)}
                          className={`${cell} text-left font-normal whitespace-nowrap`}
                        >
                          <span className={outcomeText[outcomeOf(trip.netCents)]}>
                            {formatDate(trip.date)}
                          </span>
                          {trip.sessions.length > 1 && (
                            <div className="text-xs">
                              Day: <Money cents={trip.netCents} signed />
                            </div>
                          )}
                        </th>
                      )}
                      {columns.map((c) => (
                        <td key={c.id} className={classFor(c)}>
                          {c.render(session, "table")}
                        </td>
                      ))}
                    </tr>
                    {linesOf(session).map((c) => (
                      <tr key={c.id}>
                        <td colSpan={columns.length} className="px-2 pt-0 pb-3">
                          {/* About 90 characters a line: easy to read, and in view on a laptop. */}
                          <p className="m-0 max-w-3xl">
                            <span className="mr-2 text-xs font-semibold text-gold">{c.header}</span>
                            {c.render(session, "table")}
                          </p>
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            ))}
            <tfoot className="font-semibold">
              <tr>
                <th scope="row" className={`${cell} text-left text-gold`}>
                  Season total
                </th>
                {columns.map((c) => (
                  <td key={c.id} className={classFor(c)}>
                    {totalFor(c, stats)}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>

        <ol className="space-y-4 lg:hidden">
          {newestFirst.map((trip) => (
            <li key={trip.date} className="rounded-lg border border-line bg-panel p-3">
              <div className="flex items-baseline justify-between gap-3 font-semibold">
                <span className={outcomeText[outcomeOf(trip.netCents)]}>
                  {formatDate(trip.date)}
                </span>
                <Money cents={trip.netCents} signed />
              </div>
              {trip.sessions.map((session) => (
                <dl
                  key={session.id}
                  // minmax(0, 1fr): a long word wraps inside the card instead of widening it.
                  className="mt-3 grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-line pt-3 text-sm"
                >
                  {all.map((c) => (
                    <Fragment key={c.id}>
                      <dt className="font-semibold text-gold">{c.header}</dt>
                      <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">
                        {c.render(session, "card")}
                      </dd>
                    </Fragment>
                  ))}
                </dl>
              ))}
            </li>
          ))}
        </ol>
      </section>
    </MediaViewerProvider>
  );
}

function classFor(column: Column): string {
  // Amounts stay on one line.
  return column.numeric ? `${cell} text-right whitespace-nowrap` : cell;
}

function totalFor(column: Column, stats: SeasonStats) {
  if (column.id === "buyIn") return formatMoney(stats.buyInCents);
  if (column.id === "colorUp") return formatMoney(stats.buyInCents + stats.netCents);
  if (column.id === "net") return <Money cents={stats.netCents} signed />;
  return null;
}
