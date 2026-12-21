import type { ReactNode } from "react";
import { formatDate } from "../../../shared/dates";
import { formatMoney } from "../../../shared/money";
import type { SeasonStats } from "../../../shared/stats";
import { Money } from "../../components/Money";

export function SeasonSummary({ year, stats }: { year: number; stats: SeasonStats }) {
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
      <Tile label={`${year} win/loss`} className="col-span-2 md:col-span-1">
        <Money cents={stats.netCents} signed className="text-2xl font-extrabold" />
      </Tile>
      <Tile label="Sessions">
        {stats.sessions}
        <span className="ml-2 text-sm font-normal">
          ({stats.winningSessions}W – {stats.losingSessions}L)
        </span>
      </Tile>
      <Tile label="Total buy in">{formatMoney(stats.buyInCents)}</Tile>
      <Tile label="Best session">
        {stats.bestSession ? <SessionStat {...stats.bestSession} /> : "—"}
      </Tile>
      <Tile label="Worst session">
        {stats.worstSession ? <SessionStat {...stats.worstSession} /> : "—"}
      </Tile>
    </dl>
  );
}

function Tile({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`rounded-lg border border-line bg-panel p-3 ${className}`}>
      <dt className="text-xs font-semibold tracking-wide text-gold uppercase">{label}</dt>
      <dd className="m-0 mt-1 text-lg font-bold text-white tabular-nums">{children}</dd>
    </div>
  );
}

function SessionStat({ date, netCents }: { date: string; netCents: number }) {
  return (
    <>
      <Money cents={netCents} signed />
      <span className="block text-xs font-normal text-muted">{formatDate(date)}</span>
    </>
  );
}
