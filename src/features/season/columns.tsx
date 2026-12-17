// Column definitions, shared by the desktop table and the mobile cards. To add a field:
// add it to the API schema, then add one entry here.
import type { ReactNode } from "react";
import { formatMoney, netCents, outcomeOf } from "../../../shared/money";
import type { SeasonSession as Session } from "../../../shared/schema";
import { Money } from "../../components/Money";
import { outcomeText } from "../../theme";
import { ProofButton } from "./MediaViewer";

export interface Column {
  id: string;
  header: string;
  numeric?: boolean;
  /** Optional columns appear only when some session in the season has a value. */
  value?: (session: Session) => string | number | null;
  render: (session: Session) => ReactNode;
}

const EMPTY = "—";

/** An optional text column. `short` keeps codes like "Y-HT2x" or "A+" on one line. */
function optionalText(pick: (s: Session) => string | null, { short = false } = {}) {
  return {
    value: pick,
    render: (s: Session) =>
      short ? <span className="whitespace-nowrap">{pick(s) ?? EMPTY}</span> : (pick(s) ?? EMPTY),
  };
}

export function formatHours(minutes: number): string {
  return String(Math.round((minutes / 60) * 100) / 100);
}

export const COLUMNS: Column[] = [
  {
    id: "venue",
    header: "Location",
    render: (s) => <span className={outcomeText[outcomeOf(netCents(s))]}>{s.venue}</span>,
  },
  { id: "program", header: "Program", ...optionalText((s) => s.rewardsProgram) },
  { id: "game", header: "Game", render: (s) => s.game },
  { id: "featureBet", header: "Feature bet", ...optionalText((s) => s.featureBet) },
  { id: "buyIn", header: "Buy-in", numeric: true, render: (s) => formatMoney(s.buyInCents) },
  {
    id: "colorUp",
    header: "Color up",
    numeric: true,
    render: (s) => (
      <span className={outcomeText[outcomeOf(netCents(s))]}>{formatMoney(s.colorUpCents)}</span>
    ),
  },
  { id: "net", header: "W/L", numeric: true, render: (s) => <Money cents={netCents(s)} signed /> },
  {
    // Photos and videos of the session (a shot of the rack, the color-up), when it has any.
    id: "proof",
    header: "Proof",
    value: (s) => s.media.length || null,
    render: (s) => <ProofButton session={s} />,
  },
  {
    id: "hours",
    header: "Hours",
    numeric: true,
    value: (s) => s.durationMinutes,
    render: (s) => (s.durationMinutes === null ? EMPTY : formatHours(s.durationMinutes)),
  },
  { id: "crew", header: "Crew", ...optionalText((s) => s.crew) },
  { id: "dealers", header: "Dealers", ...optionalText((s) => s.dealerGrade, { short: true }) },
  { id: "floor", header: "Floor/Box", ...optionalText((s) => s.floorGrade, { short: true }) },
  { id: "bonus", header: "Bonus", ...optionalText((s) => s.bonus, { short: true }) },
  { id: "notes", header: "Notes", ...optionalText((s) => s.notes) },
];

export function columnsFor(sessions: readonly Session[]): Column[] {
  return COLUMNS.filter(
    (column) => !column.value || sessions.some((s) => column.value?.(s) != null),
  );
}
