// Queries behind the admin API. Callers have already checked permissions (routes/admin.ts).
// All values are bound parameters; column names in dynamic UPDATEs come from fixed maps.
import { HTTPException } from "hono/http-exception";
import { yearRange } from "../../shared/dates";
import type {
  AdminPersona,
  AdminSession,
  PersonaInput,
  PersonaPatch,
  SeasonSummary,
  SessionInput,
  SessionPatch,
  Venue,
  VenueInput,
  VenuePatch,
} from "../../shared/schema";
import { SESSION_SELECT, type SessionRow, toAdminSession } from "./rows";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

// ------------------------------------------------------------------ helpers

type SqlValue = string | number | null;

/** Turns a validated patch into `col = ?` assignments, using only whitelisted columns. */
function assignments(
  patch: Record<string, unknown>,
  columns: Record<string, string>,
): { sets: string[]; values: SqlValue[] } {
  const sets: string[] = [];
  const values: SqlValue[] = [];
  for (const [key, column] of Object.entries(columns)) {
    const value = patch[key];
    if (value === undefined) continue;
    sets.push(`${column} = ?`);
    values.push(typeof value === "boolean" ? (value ? 1 : 0) : (value as SqlValue));
  }
  return { sets, values };
}

/** Maps SQLite UNIQUE violations to a friendly 409 Conflict. */
async function unique<T>(work: Promise<T>, message: string): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (String(err).includes("UNIQUE constraint failed")) {
      throw new HTTPException(409, { message });
    }
    throw err;
  }
}

// ------------------------------------------------------------------ personas

interface PersonaRow {
  id: number;
  slug: string;
  display_name: string;
  bio: string | null;
  win_color: string | null;
  loss_color: string | null;
  is_public: number;
  sort_order: number;
}

interface SeasonRow {
  persona_id: number;
  year: number;
  sessions: number;
  trips: number;
  net_cents: number;
}

/** Personas, optionally limited to one id and/or to those a given email manages. */
export async function listPersonas(
  db: D1Database,
  filter: { id?: number; managedBy?: string } = {},
): Promise<AdminPersona[]> {
  const [personas, managers, hidden, seasons] = await db.batch([
    db
      .prepare(
        `SELECT id, slug, display_name, bio, win_color, loss_color, is_public, sort_order
         FROM personas p
         WHERE (?1 IS NULL OR p.id = ?1)
           AND (?2 IS NULL OR EXISTS (
                 SELECT 1 FROM persona_managers m WHERE m.persona_id = p.id AND m.email = ?2))
         ORDER BY sort_order, display_name COLLATE NOCASE, id`,
      )
      .bind(filter.id ?? null, filter.managedBy ?? null),
    db.prepare("SELECT persona_id, email FROM persona_managers ORDER BY email"),
    db.prepare("SELECT persona_id, year FROM hidden_seasons ORDER BY year DESC"),
    // Every season's totals, hidden sessions included: the portal shows the full picture.
    db
      .prepare(
        `SELECT persona_id,
                CAST(substr(date, 1, 4) AS INTEGER) AS year,
                COUNT(*) AS sessions,
                COUNT(DISTINCT date) AS trips,
                SUM(color_up_cents - buy_in_cents) AS net_cents
         FROM sessions
         WHERE ?1 IS NULL OR persona_id = ?1
         GROUP BY persona_id, year
         ORDER BY year DESC`,
      )
      .bind(filter.id ?? null),
  ]);
  const managerRows = (managers?.results ?? []) as { persona_id: number; email: string }[];
  const hiddenRows = (hidden?.results ?? []) as { persona_id: number; year: number }[];
  const seasonRows = (seasons?.results ?? []) as SeasonRow[];

  return ((personas?.results ?? []) as PersonaRow[]).map((p) => ({
    id: p.id,
    slug: p.slug,
    displayName: p.display_name,
    bio: p.bio,
    winColor: p.win_color,
    lossColor: p.loss_color,
    isPublic: p.is_public === 1,
    sortOrder: p.sort_order,
    seasons: seasonRows
      .filter((row) => row.persona_id === p.id)
      .map(
        (row): SeasonSummary => ({
          year: row.year,
          sessions: row.sessions,
          trips: row.trips,
          netCents: row.net_cents,
        }),
      ),
    hiddenSeasons: hiddenRows.filter((h) => h.persona_id === p.id).map((h) => h.year),
    managers: managerRows.filter((m) => m.persona_id === p.id).map((m) => m.email),
  }));
}

export async function getPersona(db: D1Database, id: number): Promise<AdminPersona | null> {
  const [persona] = await listPersonas(db, { id });
  return persona ?? null;
}

export async function isManager(db: D1Database, personaId: number, email: string) {
  const row = await db
    .prepare("SELECT 1 AS ok FROM persona_managers WHERE persona_id = ?1 AND email = ?2")
    .bind(personaId, email)
    .first();
  return row !== null;
}

export async function createPersona(db: D1Database, input: PersonaInput): Promise<number> {
  const row = await unique(
    db
      .prepare(
        `INSERT INTO personas (slug, display_name, bio, win_color, loss_color, is_public, sort_order)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id`,
      )
      .bind(
        input.slug,
        input.displayName,
        input.bio ?? null,
        input.winColor ?? null,
        input.lossColor ?? null,
        input.isPublic ? 1 : 0,
        input.sortOrder,
      )
      .first<{ id: number }>(),
    `The slug "${input.slug}" is already taken`,
  );
  if (!row) throw new Error("Insert returned no id");
  return row.id;
}

const PERSONA_COLUMNS = {
  slug: "slug",
  displayName: "display_name",
  bio: "bio",
  winColor: "win_color",
  lossColor: "loss_color",
  isPublic: "is_public",
  sortOrder: "sort_order",
};

export async function updatePersona(db: D1Database, id: number, patch: PersonaPatch) {
  const { sets, values } = assignments(patch, PERSONA_COLUMNS);
  await unique(
    db
      .prepare(`UPDATE personas SET ${sets.join(", ")}, updated_at = ${NOW} WHERE id = ?`)
      .bind(...values, id)
      .run(),
    `The slug "${patch.slug}" is already taken`,
  );
}

/** Deletes a persona that has no sessions. Hiding is the reversible alternative. */
export async function deletePersona(db: D1Database, id: number) {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM sessions WHERE persona_id = ?1")
    .bind(id)
    .first<{ n: number }>();
  if ((row?.n ?? 0) > 0) {
    throw new HTTPException(409, {
      message: "This persona still has sessions. Hide it instead, or delete its sessions first.",
    });
  }
  await db.prepare("DELETE FROM personas WHERE id = ?1").bind(id).run();
}

export async function setManagers(db: D1Database, personaId: number, emails: string[]) {
  await db.batch([
    db.prepare("DELETE FROM persona_managers WHERE persona_id = ?1").bind(personaId),
    ...[...new Set(emails)].map((email) =>
      db
        .prepare("INSERT INTO persona_managers (persona_id, email) VALUES (?1, ?2)")
        .bind(personaId, email),
    ),
  ]);
}

export async function setSeasonVisibility(
  db: D1Database,
  personaId: number,
  year: number,
  isPublic: boolean,
) {
  const sql = isPublic
    ? "DELETE FROM hidden_seasons WHERE persona_id = ?1 AND year = ?2"
    : "INSERT OR IGNORE INTO hidden_seasons (persona_id, year) VALUES (?1, ?2)";
  await db.prepare(sql).bind(personaId, year).run();
}

// ------------------------------------------------------------------ sessions

export async function listSessions(
  db: D1Database,
  personaId: number,
  year: number | null,
): Promise<AdminSession[]> {
  const range = year === null ? { from: "0000", to: "9999" } : yearRange(year);
  const { results } = await db
    .prepare(
      `${SESSION_SELECT}
       WHERE s.persona_id = ?1 AND s.date >= ?2 AND s.date < ?3
       ORDER BY s.date, s.id`,
    )
    .bind(personaId, range.from, range.to)
    .all<SessionRow>();
  return results.map(toAdminSession);
}

export async function getSession(db: D1Database, id: number): Promise<AdminSession | null> {
  const row = await db.prepare(`${SESSION_SELECT} WHERE s.id = ?1`).bind(id).first<SessionRow>();
  return row ? toAdminSession(row) : null;
}

const upsertVenue = (db: D1Database, name: string) =>
  db.prepare("INSERT INTO venues (name) VALUES (?1) ON CONFLICT (name) DO NOTHING").bind(name);

/**
 * Inserts sessions in one batch, which D1 runs as a single transaction: either every
 * session is saved or none are. Unknown venue names are added to the venue list.
 * With `replaceYear`, the persona's sessions in that year are deleted first, in the same
 * transaction, so a season is swapped for a new copy without ever being half-imported.
 */
export async function createSessions(
  db: D1Database,
  personaId: number,
  sessions: SessionInput[],
  { replaceYear }: { replaceYear?: number } = {},
): Promise<{ ids: number[]; deleted: number }> {
  const venueNames = [...new Map(sessions.map((s) => [s.venue.toLowerCase(), s.venue])).values()];
  const insert = db.prepare(
    `INSERT INTO sessions (persona_id, venue_id, date, game, feature_bet, buy_in_cents,
                           color_up_cents, duration_minutes, crew, dealer_grade, floor_grade,
                           bonus, notes, is_public)
     VALUES (?1, (SELECT id FROM venues WHERE name = ?2), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10,
             ?11, ?12, ?13, ?14)
     RETURNING id`,
  );
  const range = replaceYear === undefined ? null : yearRange(replaceYear);
  const clear = range
    ? [
        db
          // RETURNING counts deleted sessions only (meta.changes would include trigger writes).
          .prepare(
            "DELETE FROM sessions WHERE persona_id = ?1 AND date >= ?2 AND date < ?3 RETURNING id",
          )
          .bind(personaId, range.from, range.to),
      ]
    : [];
  const results = await db.batch([
    ...clear,
    ...venueNames.map((name) => upsertVenue(db, name)),
    ...sessions.map((s) =>
      insert.bind(
        personaId,
        s.venue,
        s.date,
        s.game,
        s.featureBet ?? null,
        s.buyInCents,
        s.colorUpCents,
        s.durationMinutes ?? null,
        s.crew ?? null,
        s.dealerGrade ?? null,
        s.floorGrade ?? null,
        s.bonus ?? null,
        s.notes ?? null,
        s.isPublic ? 1 : 0,
      ),
    ),
  ]);
  return {
    ids: results
      .slice(clear.length + venueNames.length)
      .map((r) => (r.results[0] as { id: number }).id),
    deleted: clear.length ? (results[0]?.results.length ?? 0) : 0,
  };
}

const SESSION_COLUMNS = {
  date: "date",
  game: "game",
  featureBet: "feature_bet",
  buyInCents: "buy_in_cents",
  colorUpCents: "color_up_cents",
  durationMinutes: "duration_minutes",
  crew: "crew",
  dealerGrade: "dealer_grade",
  floorGrade: "floor_grade",
  bonus: "bonus",
  notes: "notes",
  isPublic: "is_public",
};

export async function updateSession(db: D1Database, id: number, patch: SessionPatch) {
  const { sets, values } = assignments(patch, SESSION_COLUMNS);
  const statements: D1PreparedStatement[] = [];
  if (patch.venue !== undefined) {
    statements.push(upsertVenue(db, patch.venue));
    sets.push("venue_id = (SELECT id FROM venues WHERE name = ?)");
    values.push(patch.venue);
  }
  statements.push(
    db
      .prepare(`UPDATE sessions SET ${sets.join(", ")}, updated_at = ${NOW} WHERE id = ?`)
      .bind(...values, id),
  );
  await db.batch(statements);
}

export async function deleteSession(db: D1Database, id: number) {
  await db.prepare("DELETE FROM sessions WHERE id = ?1").bind(id).run();
}

// ------------------------------------------------------------------ venues

export async function listVenues(db: D1Database): Promise<Venue[]> {
  const { results } = await db
    .prepare("SELECT id, name, rewards_program FROM venues ORDER BY name")
    .all<{ id: number; name: string; rewards_program: string | null }>();
  return results.map((v) => ({ id: v.id, name: v.name, rewardsProgram: v.rewards_program }));
}

export async function createVenue(db: D1Database, input: VenueInput): Promise<number> {
  const row = await unique(
    db
      .prepare("INSERT INTO venues (name, rewards_program) VALUES (?1, ?2) RETURNING id")
      .bind(input.name, input.rewardsProgram ?? null)
      .first<{ id: number }>(),
    `A venue named "${input.name}" already exists`,
  );
  if (!row) throw new Error("Insert returned no id");
  return row.id;
}

export async function updateVenue(db: D1Database, id: number, patch: VenuePatch) {
  const { sets, values } = assignments(patch, { name: "name", rewardsProgram: "rewards_program" });
  const result = await unique(
    db
      .prepare(`UPDATE venues SET ${sets.join(", ")} WHERE id = ?`)
      .bind(...values, id)
      .run(),
    `A venue named "${patch.name}" already exists`,
  );
  return result.meta.changes > 0;
}
