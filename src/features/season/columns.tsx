// Column definitions, shared by the desktop table and the mobile cards. To add a field:
// add it to the API schema, then add one entry here.
import type { ReactNode } from "react";
import { formatMoney, netCents, outcomeOf } from "../../../shared/money";
import type { SeasonSession as Session } from "../../../shared/schema";
import { Money } from "../../components/Money";
import { outcomeText } from "../../theme";
import { ProofButton } from "./MediaViewer";

/** Where a column is drawn: a cell of the wide-screen table, or a line of a phone's card. */
export type Layout = "table" | "card";

export interface Column {
  id: string;
  header: string;
  numeric?: boolean;
  /** Optional columns appear only when some session in the season has a value. */
  value?: (session: Session) => string | number | null;
  /**
   * Long text. The wide-screen table shows it on a line of its own under the session's row,
   * across the table, instead of squeezing it into a narrow column at the far right.
   */
  line?: true;
  render: (session: Session, layout: Layout) => ReactNode;
}

const EMPTY = "—";

/**
 * An optional text column. `words` keeps each word whole, so codes like "Y-HT2x" or
 * "$25/LAY$300" never split at a hyphen or slash; the text still wraps between words.
 */
function optionalText(pick: (s: Session) => string | null, { words = false } = {}) {
  return {
    value: pick,
    render: (s: Session) => {
      const text = pick(s);
      if (text === null) return EMPTY;
      if (!words) return text;
      return text.split(/(\s+)/).map((part, i) =>
        i % 2 ? (
          part
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the words of a fixed string
          <span key={i} className="whitespace-nowrap">
            {part}
          </span>
        ),
      );
    },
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
  { id: "table", header: "Table #", ...optionalText((s) => s.tableNumber, { words: true }) },
  { id: "featureBet", header: "Feature bet", ...optionalText((s) => s.featureBet) },
  // Buy in and color up are plain amounts; only the win/loss is colored.
  { id: "buyIn", header: "Buy in", numeric: true, render: (s) => formatMoney(s.buyInCents) },
  { id: "colorUp", header: "Color up", numeric: true, render: (s) => formatMoney(s.colorUpCents) },
  {
    id: "net",
    header: "Win loss",
    numeric: true,
    render: (s) => <Money cents={netCents(s)} signed />,
  },
  {
    // Photos and videos of the session (a shot of the rack, the color-up), when it has any.
    id: "media",
    header: "Session pics",
    value: (s) => s.media.length || null,
    render: (s, layout) => <ProofButton session={s} stacked={layout === "table"} />,
  },
  {
    id: "hours",
    header: "Hours",
    numeric: true,
    value: (s) => s.durationMinutes,
    render: (s) => (s.durationMinutes === null ? EMPTY : formatHours(s.durationMinutes)),
  },
  { id: "crew", header: "Crew", ...optionalText((s) => s.crew) },
  { id: "dealers", header: "Dealers", ...optionalText((s) => s.dealerGrade, { words: true }) },
  { id: "floor", header: "Floor box", ...optionalText((s) => s.floorGrade, { words: true }) },
  { id: "bonus", header: "Bonus", ...optionalText((s) => s.bonus, { words: true }) },
  { id: "notes", header: "Notes", line: true, ...optionalText((s) => s.notes) },
];

export function columnsFor(sessions: readonly Session[]): Column[] {
  return COLUMNS.filter(
    (column) => !column.value || sessions.some((s) => column.value?.(s) != null),
  );
}
