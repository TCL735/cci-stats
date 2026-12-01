import type { ReactNode } from "react";
import { formatDate } from "../../../shared/dates";
import { formatMoney } from "../../../shared/money";
import type { SeasonStats } from "../../../shared/stats";
import { Money } from "../../components/Money";

export function SeasonSummary({ year, stats }: { year: number; stats: SeasonStats }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      <Tile label={`${year} win/loss`}>
        <Money cents={stats.netCents} signed className="text-2xl font-extrabold" />
      </Tile>
      <Tile label="Sessions">
        {stats.sessions}
        <span className="ml-2 text-sm font-normal">
          ({stats.winningSessions}W – {stats.losingSessions}L)
        </span>
      </Tile>
      <Tile label="Trips">{stats.trips}</Tile>
      <Tile label="Total buy-in">{formatMoney(stats.buyInCents)}</Tile>
      <Tile label="Best trip">{stats.bestTrip ? <TripStat {...stats.bestTrip} /> : "—"}</Tile>
      <Tile label="Worst trip">{stats.worstTrip ? <TripStat {...stats.worstTrip} /> : "—"}</Tile>
    </dl>
  );
}

function Tile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-panel p-3">
      <dt className="text-xs font-semibold tracking-wide text-gold uppercase">{label}</dt>
      <dd className="m-0 mt-1 text-lg font-bold text-white tabular-nums">{children}</dd>
    </div>
  );
}

function TripStat({ date, netCents }: { date: string; netCents: number }) {
  return (
    <>
      <Money cents={netCents} signed />
      <span className="block text-xs font-normal text-muted">{formatDate(date)}</span>
    </>
  );
}
