// Spreadsheet import and export for a tracker's sessions.
//
// Export writes one row per session with the same columns as the public sessions table.
// Import reads that same layout back (or a sheet with columns in any order, under any of the
// common names below), checks every row exactly like the "log a session" form does, and
// flags rows that are already saved, so re-importing a sheet doesn't double-count.
import { dollarsInput, netCents } from "../../shared/money";
import type { AdminSession, SessionInput } from "../../shared/schema";
import { toCsv } from "./csv";
import {
  emptyValues,
  formatHoursInput,
  type SessionField,
  type SessionFormValues,
  toSessionInput,
} from "./sessionForm";

const yesNo = (value: boolean) => (value ? "yes" : "no");

/** Export columns, in order. Headers match the public site's table. */
const EXPORT_COLUMNS: { header: string; value: (s: AdminSession) => string | null }[] = [
  { header: "Date", value: (s) => s.date },
  { header: "Location", value: (s) => s.venue },
  { header: "Program", value: (s) => s.rewardsProgram },
  { header: "Game", value: (s) => s.game },
  { header: "Table #", value: (s) => s.tableNumber },
  { header: "Feature bet", value: (s) => s.featureBet },
  { header: "Buy-in", value: (s) => dollarsInput(s.buyInCents) },
  { header: "Color up", value: (s) => dollarsInput(s.colorUpCents) },
  { header: "W/L", value: (s) => dollarsInput(netCents(s)) },
  { header: "Hours", value: (s) => formatHoursInput(s.durationMinutes) || null },
  { header: "Crew", value: (s) => s.crew },
  { header: "Dealers", value: (s) => s.dealerGrade },
  { header: "Floor/Box", value: (s) => s.floorGrade },
  { header: "Bonus", value: (s) => s.bonus },
  { header: "Notes", value: (s) => s.notes },
  { header: "Public", value: (s) => yesNo(s.isPublic) },
];

export function sessionsToCsv(sessions: readonly AdminSession[]): string {
  return toCsv([
    EXPORT_COLUMNS.map((c) => c.header),
    ...sessions.map((s) => EXPORT_COLUMNS.map((c) => c.value(s))),
  ]);
}

/** An empty sheet with the columns the import understands. */
export const TEMPLATE_CSV = toCsv([
  EXPORT_COLUMNS.filter((c) => c.header !== "Program" && c.header !== "W/L").map((c) => c.header),
]);

// ---------------------------------------------------------------- import

type ImportField = Exclude<SessionField, "isPublic"> | "isPublic" | "minutes";

/** Column names we recognize, compared as lowercase letters and digits only. */
const ALIASES: Record<ImportField, string[]> = {
  date: ["date", "day", "sessiondate"],
  venue: ["location", "venue", "casino", "sportsbook", "place"],
  game: ["game", "machine"],
  tableNumber: ["table", "tablenumber", "tableno", "tablenum", "tableid"],
  buyIn: ["buyin", "buyins", "in", "amountin"],
  colorUp: ["colorup", "colourup", "cashout", "out", "amountout"],
  featureBet: ["featurebet", "feature", "sidebet"],
  hours: ["hours", "hrs", "duration", "time"],
  minutes: ["minutes", "mins"],
  crew: ["crew", "with", "players"],
  dealerGrade: ["dealers", "dealer", "dealergrade"],
  floorGrade: ["floorbox", "floor", "box", "floorgrade"],
  bonus: ["bonus"],
  notes: ["notes", "note", "comments", "comment"],
  isPublic: ["public", "ispublic", "visible", "show"],
};
/** Columns that are fine to have but are worked out by the site, not imported. */
const DERIVED = new Set(["program", "rewardsprogram", "wl", "winloss", "net", "result"]);
const REQUIRED: ImportField[] = ["date", "venue", "game", "buyIn", "colorUp"];

const FIELD_LABELS: Record<ImportField, string> = {
  date: "Date",
  venue: "Location",
  game: "Game",
  tableNumber: "Table #",
  buyIn: "Buy-in",
  colorUp: "Color up",
  featureBet: "Feature bet",
  hours: "Hours",
  minutes: "Minutes",
  crew: "Crew",
  dealerGrade: "Dealers",
  floorGrade: "Floor/Box",
  bonus: "Bonus",
  notes: "Notes",
  isPublic: "Public",
};

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * A date as spreadsheets write it, as YYYY-MM-DD: "2025-03-10", "3/10/2025", "3/10/25",
 * "Mar 10, 2025" or "Mon, March 10, 2025". Unreadable text comes back unchanged (and then
 * fails validation with a clear message).
 */
export function parseSheetDate(text: string): string {
  const t = text.trim();
  const pad = (n: number | string) => String(n).padStart(2, "0");
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (iso) return `${iso[1]}-${pad(iso[2] ?? "")}-${pad(iso[3] ?? "")}`;
  const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(t);
  if (us) {
    const year = (us[3] ?? "").length === 2 ? `20${us[3]}` : us[3];
    return `${year}-${pad(us[1] ?? "")}-${pad(us[2] ?? "")}`;
  }
  const named = /^(?:[a-z]+,?\s+)?([a-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(t);
  const month = named ? MONTHS.indexOf((named[1] ?? "").slice(0, 3).toLowerCase()) : -1;
  if (named && month >= 0) return `${named[3]}-${pad(month + 1)}-${pad(named[2] ?? "")}`;
  return t;
}

function parseYesNo(text: string): boolean | undefined {
  const t = text.trim().toLowerCase();
  if (["", "yes", "y", "true", "1", "public", "shown", "show"].includes(t)) return true;
  if (["no", "n", "false", "0", "hidden", "hide", "private"].includes(t)) return false;
  return undefined;
}

export interface ImportRow {
  /** The row's number in the spreadsheet (the header is row 1), for pointing at problems. */
  line: number;
  /** The converted session, when the row is valid. */
  input: SessionInput | null;
  errors: string[];
  /** A session with the same date, location, game, buy-in and color-up is already saved. */
  duplicate: boolean;
}

export interface SheetReading {
  /** Problems with the sheet as a whole, e.g. a required column is missing. */
  problems: string[];
  /** Headers that were understood, and those that were ignored. */
  used: string[];
  ignored: string[];
  rows: ImportRow[];
}

export function duplicateKey(s: {
  date: string;
  venue: string;
  game: string;
  buyInCents: number;
  colorUpCents: number;
}): string {
  return [s.date, squash(s.venue), squash(s.game), s.buyInCents, s.colorUpCents].join("|");
}

/** Reads parsed spreadsheet rows (header first) into sessions, ready to preview. */
export function readSheet(cells: string[][], existing: readonly AdminSession[]): SheetReading {
  const nonBlank = cells
    .map((row, index) => ({ row, line: index + 1 }))
    .filter(({ row }) => row.some((cell) => cell.trim() !== ""));
  const [header, ...body] = nonBlank;
  if (!header) return { problems: ["The file is empty."], used: [], ignored: [], rows: [] };

  const columnOf = new Map<ImportField, number>();
  const used: string[] = [];
  const ignored: string[] = [];
  header.row.forEach((name, index) => {
    const key = squash(name);
    const field = (Object.keys(ALIASES) as ImportField[]).find((f) => ALIASES[f].includes(key));
    if (field && !columnOf.has(field)) {
      columnOf.set(field, index);
      used.push(name.trim());
    } else if (key) {
      ignored.push(name.trim() + (DERIVED.has(key) ? " (worked out by the site)" : ""));
    }
  });

  const missing = REQUIRED.filter((f) => !columnOf.has(f));
  if (missing.length > 0) {
    return {
      problems: [
        `Missing column${missing.length > 1 ? "s" : ""}: ${missing.map((f) => FIELD_LABELS[f]).join(", ")}. ` +
          "The first row must name the columns (see the template).",
      ],
      used,
      ignored,
      rows: [],
    };
  }

  const saved = new Set(existing.map(duplicateKey));
  const rows = body.map(({ row, line }): ImportRow => {
    const cell = (field: ImportField) => {
      const index = columnOf.get(field);
      return index === undefined ? "" : (row[index] ?? "").trim();
    };
    const errors: string[] = [];
    const isPublic = parseYesNo(cell("isPublic"));
    if (isPublic === undefined) errors.push(`Public: write yes or no, not "${cell("isPublic")}"`);

    let hours = cell("hours");
    if (!hours && cell("minutes")) {
      const minutes = Number(cell("minutes"));
      hours = Number.isFinite(minutes) ? String(minutes / 60) : cell("minutes");
    }
    const values: SessionFormValues = {
      ...emptyValues(),
      date: parseSheetDate(cell("date")),
      venue: cell("venue"),
      game: cell("game"),
      tableNumber: cell("tableNumber"),
      buyIn: cell("buyIn"),
      colorUp: cell("colorUp"),
      featureBet: cell("featureBet"),
      hours,
      crew: cell("crew"),
      dealerGrade: cell("dealerGrade"),
      floorGrade: cell("floorGrade"),
      bonus: cell("bonus"),
      notes: cell("notes"),
      isPublic: isPublic ?? true,
    };
    const converted = toSessionInput(values);
    if (!converted.ok) {
      for (const [field, message] of Object.entries(converted.errors)) {
        errors.push(`${FIELD_LABELS[field as ImportField]}: ${message}`);
      }
    }
    const input = converted.ok && errors.length === 0 ? converted.input : null;
    return { line, input, errors, duplicate: input !== null && saved.has(duplicateKey(input)) };
  });

  return { problems: [], used, ignored, rows };
}
