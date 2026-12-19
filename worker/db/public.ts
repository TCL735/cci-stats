// Read-only queries for the public site. Every visibility rule lives here, in SQL:
// a persona, season or session that is hidden never leaves the database.
import { yearRange } from "../../shared/dates";
import type { PersonaSummary, PublicMedia, SeasonResponse } from "../../shared/schema";
import { SESSION_SELECT, type SessionRow, toSession } from "./rows";

interface SummaryRow {
  id: number;
  slug: string;
  display_name: string;
  bio: string | null;
  win_color: string | null;
  loss_color: string | null;
  year: number | null;
  sessions: number;
  trips: number;
  net_cents: number;
}

/** Public personas with per-season totals (newest season first). Optionally just one slug. */
export async function publicPersonaSummaries(
  db: D1Database,
  slug: string | null = null,
): Promise<PersonaSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.slug, p.display_name, p.bio, p.win_color, p.loss_color,
              CAST(substr(s.date, 1, 4) AS INTEGER) AS year,
              COUNT(s.id) AS sessions,
              COUNT(DISTINCT s.date) AS trips,
              COALESCE(SUM(s.color_up_cents - s.buy_in_cents), 0) AS net_cents
       FROM personas p
       LEFT JOIN sessions s
         ON s.persona_id = p.id
        AND s.is_public = 1
        AND NOT EXISTS (
              SELECT 1 FROM hidden_seasons h
              WHERE h.persona_id = p.id AND h.year = CAST(substr(s.date, 1, 4) AS INTEGER))
       WHERE p.is_public = 1 AND (?1 IS NULL OR p.slug = ?1)
       GROUP BY p.id, year
       ORDER BY p.sort_order, p.display_name COLLATE NOCASE, p.id, year DESC`,
    )
    .bind(slug)
    .all<SummaryRow>();

  const personas = new Map<number, PersonaSummary>();
  for (const row of results) {
    let persona = personas.get(row.id);
    if (!persona) {
      persona = {
        slug: row.slug,
        displayName: row.display_name,
        bio: row.bio,
        winColor: row.win_color,
        lossColor: row.loss_color,
        seasons: [],
      };
      personas.set(row.id, persona);
    }
    if (row.year !== null && row.sessions > 0) {
      persona.seasons.push({
        year: row.year,
        sessions: row.sessions,
        trips: row.trips,
        netCents: row.net_cents,
      });
    }
  }
  return [...personas.values()];
}

interface MediaRow {
  id: string;
  session_id: number;
  kind: "photo" | "video";
  ext: string;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  taken_at: string | null;
}

/**
 * A persona's visible sessions for one season, with their finished photos and videos, or
 * null if the persona/season isn't public. `fileUrls` gives the files' viewing links; without
 * it (uploads not set up) sessions list no media.
 */
export async function publicSeason(
  db: D1Database,
  slug: string,
  year: number,
  fileUrls: ((names: string[]) => Promise<(name: string) => string>) | null = null,
): Promise<SeasonResponse | null> {
  const [persona] = await publicPersonaSummaries(db, slug);
  if (!persona?.seasons.some((s) => s.year === year)) return null;

  const { from, to } = yearRange(year);
  const { results } = await db
    .prepare(
      `${SESSION_SELECT}
       JOIN personas p ON p.id = s.persona_id
       WHERE p.slug = ?1 AND s.is_public = 1 AND s.date >= ?2 AND s.date < ?3
       ORDER BY s.date, s.id`,
    )
    .bind(slug, from, to)
    .all<SessionRow>();

  const media = new Map<number, PublicMedia[]>();
  if (fileUrls) {
    const { results: rows } = await db
      .prepare(
        `SELECT m.id, m.session_id, m.kind, m.ext, m.width, m.height, m.duration_seconds,
                m.taken_at
         FROM session_media m
         JOIN sessions s ON s.id = m.session_id
         JOIN personas p ON p.id = s.persona_id
         WHERE p.slug = ?1 AND s.is_public = 1 AND s.date >= ?2 AND s.date < ?3
           AND m.status = 'ready'
         ORDER BY m.session_id, m.sort_order, m.created_at`,
      )
      .bind(slug, from, to)
      .all<MediaRow>();
    const fileUrl = await fileUrls(rows.map((row) => `${row.id}.${row.ext}`));
    for (const row of rows) {
      const list = media.get(row.session_id) ?? [];
      list.push({
        kind: row.kind,
        url: fileUrl(`${row.id}.${row.ext}`),
        width: row.width,
        height: row.height,
        durationSeconds: row.duration_seconds,
        takenAt: row.taken_at,
      });
      media.set(row.session_id, list);
    }
  }

  return {
    persona,
    year,
    sessions: results.map((row) => ({ ...toSession(row), media: media.get(row.id) ?? [] })),
  };
}
