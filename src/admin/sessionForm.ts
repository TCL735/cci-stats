// The "log a session" form's data: what's typed (all strings) ↔ what the API takes.
// Pure functions, shared by the log and edit pages and by the spreadsheet import.
import { dollarsInput, parseDollars } from "../../shared/money";
import { type AdminSession, type SessionInput, sessionInputSchema } from "../../shared/schema";

export interface SessionFormValues {
  date: string;
  venue: string;
  game: string;
  tableNumber: string;
  buyIn: string;
  colorUp: string;
  featureBet: string;
  hours: string;
  crew: string;
  dealerGrade: string;
  floorGrade: string;
  bonus: string;
  notes: string;
  isPublic: boolean;
}

export type SessionField = keyof SessionFormValues;
export type FieldErrors = Partial<Record<SessionField, string>>;

/** Today's date where the phone is, as YYYY-MM-DD. */
export function todayIso(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function emptyValues(date = todayIso()): SessionFormValues {
  return {
    date,
    venue: "",
    game: "",
    tableNumber: "",
    buyIn: "",
    colorUp: "",
    featureBet: "",
    hours: "",
    crew: "",
    dealerGrade: "",
    floorGrade: "",
    bonus: "",
    notes: "",
    isPublic: true,
  };
}

export function formatHoursInput(minutes: number | null): string {
  return minutes === null ? "" : String(Math.round((minutes / 60) * 100) / 100);
}

export function valuesFromSession(session: AdminSession): SessionFormValues {
  return {
    date: session.date,
    venue: session.venue,
    game: session.game,
    tableNumber: session.tableNumber ?? "",
    buyIn: dollarsInput(session.buyInCents),
    colorUp: dollarsInput(session.colorUpCents),
    featureBet: session.featureBet ?? "",
    hours: formatHoursInput(session.durationMinutes),
    crew: session.crew ?? "",
    dealerGrade: session.dealerGrade ?? "",
    floorGrade: session.floorGrade ?? "",
    bonus: session.bonus ?? "",
    notes: session.notes ?? "",
    isPublic: session.isPublic,
  };
}

/**
 * Hours played as minutes: "2", "1.5" or "1:30". Blank is null (not recorded);
 * anything unreadable is undefined.
 */
export function parseHours(text: string): number | null | undefined {
  const t = text.trim();
  if (t === "") return null;
  const clock = /^(\d{1,2}):([0-5]\d)$/.exec(t);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return undefined;
  return Math.round(Number(t) * 60);
}

/** API field name → form field name, for mapping validation errors back onto inputs. */
const FIELD_OF: Record<string, SessionField> = {
  date: "date",
  venue: "venue",
  game: "game",
  tableNumber: "tableNumber",
  buyInCents: "buyIn",
  colorUpCents: "colorUp",
  featureBet: "featureBet",
  durationMinutes: "hours",
  crew: "crew",
  dealerGrade: "dealerGrade",
  floorGrade: "floorGrade",
  bonus: "bonus",
  notes: "notes",
  isPublic: "isPublic",
};

/** Plain-English messages for the errors people actually make. */
const MESSAGES: Partial<Record<SessionField, string>> = {
  date: "Pick a real date",
  venue: "Where did you play?",
  game: "What did you play?",
};

export function fieldErrorsFromIssues(issues: { path: string; message: string }[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    const field = FIELD_OF[issue.path.split(".")[0] ?? ""];
    if (field && !errors[field]) errors[field] = MESSAGES[field] ?? issue.message;
  }
  return errors;
}

export type Converted = { ok: true; input: SessionInput } | { ok: false; errors: FieldErrors };

/** Checks the typed values and converts them for the API (dollars → cents, hours → minutes). */
export function toSessionInput(values: SessionFormValues): Converted {
  const errors: FieldErrors = {};
  const buyInCents = parseDollars(values.buyIn);
  const colorUpCents = parseDollars(values.colorUp);
  const durationMinutes = parseHours(values.hours);
  if (buyInCents === null) errors.buyIn = "Enter the buy-in in dollars, like 500 or 1,250";
  if (colorUpCents === null) {
    errors.colorUp = "Enter what you colored up in dollars (0 if you lost it all)";
  }
  if (durationMinutes === undefined) errors.hours = "Enter hours like 1.5 or 1:30";

  const result = sessionInputSchema.safeParse({
    date: values.date,
    venue: values.venue,
    game: values.game,
    tableNumber: values.tableNumber,
    buyInCents: buyInCents ?? 0,
    colorUpCents: colorUpCents ?? 0,
    featureBet: values.featureBet,
    durationMinutes: durationMinutes ?? null,
    crew: values.crew,
    dealerGrade: values.dealerGrade,
    floorGrade: values.floorGrade,
    bonus: values.bonus,
    notes: values.notes,
    isPublic: values.isPublic,
  });
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    for (const [field, message] of Object.entries(fieldErrorsFromIssues(issues))) {
      errors[field as SessionField] ??= message;
    }
  }
  if (Object.keys(errors).length > 0 || !result.success) return { ok: false, errors };
  return { ok: true, input: result.data };
}

/** Lowercase letters and digits only, for forgiving name comparisons. */
function squash(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

/**
 * How a typed venue name relates to the saved venues: an exact match (ignoring case and
 * punctuation), or a few close names to suggest, so "Ceasars" doesn't become a new casino.
 */
export function matchVenue(
  typed: string,
  venues: readonly string[],
): { exact: string | null; similar: string[] } {
  const key = squash(typed);
  if (!key) return { exact: null, similar: [] };
  const exact = venues.find((v) => squash(v) === key) ?? null;
  if (exact) return { exact, similar: [] };
  const similar = venues.filter((v) => {
    const other = squash(v);
    if (!other) return false;
    if (key.length >= 3 && (other.includes(key) || key.includes(other))) return true;
    return key.length >= 4 && editDistance(key, other) <= 2;
  });
  return { exact: null, similar: similar.slice(0, 3) };
}
