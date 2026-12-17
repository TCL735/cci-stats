// Every session of the season, newest trip first. A real <table> on wide screens and a
// stack of cards on phones. Both come from the same column definitions, and CSS (not JS)
// decides which one is shown.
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

const cell = "px-3 py-2 align-top";
const numericCell = `${cell} text-right whitespace-nowrap`;

export function TripsTable({ trips, stats }: Props) {
  const columns = columnsFor(trips.flatMap((t) => t.sessions));
  const newestFirst = [...trips].reverse();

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
                <th scope="col" className={cell}>
                  Date
                </th>
                {columns.map((c) => (
                  <th key={c.id} scope="col" className={c.numeric ? numericCell : cell}>
                    {c.header}
                  </th>
                ))}
              </tr>
            </thead>
            {newestFirst.map((trip) => (
              <tbody key={trip.date} className="border-b border-line">
                {trip.sessions.map((session, i) => (
                  <tr key={session.id}>
                    {i === 0 && (
                      <th
                        scope="rowgroup"
                        rowSpan={trip.sessions.length}
                        className={`${cell} text-left font-normal whitespace-nowrap`}
                      >
                        <span className={outcomeText[outcomeOf(trip.netCents)]}>
                          {formatDate(trip.date)}
                        </span>
                        {trip.sessions.length > 1 && (
                          <div className="text-xs">
                            Trip: <Money cents={trip.netCents} signed />
                          </div>
                        )}
                      </th>
                    )}
                    {columns.map((c) => (
                      <td
                        key={c.id}
                        className={
                          c.numeric ? numericCell : `${cell} ${c.id === "notes" ? "min-w-64" : ""}`
                        }
                      >
                        {c.render(session)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
            <tfoot className="font-semibold">
              <tr>
                <th scope="row" className={`${cell} text-left text-gold`}>
                  Season total
                </th>
                {columns.map((c) => (
                  <td key={c.id} className={c.numeric ? numericCell : cell}>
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
                  className="mt-3 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 border-t border-line pt-3 text-sm"
                >
                  {columns.map((c) => (
                    <Fragment key={c.id}>
                      <dt className="font-semibold text-gold">{c.header}</dt>
                      <dd className="m-0 break-words">{c.render(session)}</dd>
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

function totalFor(column: Column, stats: SeasonStats) {
  if (column.id === "buyIn") return formatMoney(stats.buyInCents);
  if (column.id === "colorUp") return formatMoney(stats.buyInCents + stats.netCents);
  if (column.id === "net") return <Money cents={stats.netCents} signed />;
  return null;
}
