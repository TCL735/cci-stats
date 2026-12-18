// Queries for session photos and videos (the session_media table). Callers have already
// checked permissions (routes/admin.ts). The files themselves are in storage (media/host.ts).
import { HTTPException } from "hono/http-exception";
import { yearRange } from "../../shared/dates";
import {
  type AdminMedia,
  MAX_MEDIA_PER_SESSION,
  MEDIA_TYPES,
  type MediaInput,
  type MediaKind,
} from "../../shared/schema";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export interface MediaRow {
  id: string;
  session_id: number;
  persona_id: number;
  kind: MediaKind;
  ext: string;
  bytes: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  taken_at: string | null;
  sort_order: number;
  status: "pending" | "ready";
  /** The storage's multipart upload id, while the file is still uploading. */
  upload_id: string | null;
  uploaded_by: string;
  created_at: string;
  ready_at: string | null;
}

const MEDIA_SELECT = `
  SELECT m.id, m.session_id, s.persona_id, m.kind, m.ext, m.bytes, m.width, m.height,
         m.duration_seconds, m.taken_at, m.sort_order, m.status, m.upload_id, m.uploaded_by,
         m.created_at, m.ready_at
  FROM session_media m
  JOIN sessions s ON s.id = m.session_id`;

export const fileName = (row: Pick<MediaRow, "id" | "ext">) => `${row.id}.${row.ext}`;

export function toAdminMedia(row: MediaRow, fileUrl: (name: string) => string): AdminMedia {
  return {
    id: row.id,
    sessionId: row.session_id,
    kind: row.kind,
    url: fileUrl(fileName(row)),
    bytes: row.bytes,
    width: row.width,
    height: row.height,
    durationSeconds: row.duration_seconds,
    takenAt: row.taken_at,
    status: row.status,
    sortOrder: row.sort_order,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at,
  };
}

/**
 * Everything needed to put a row back exactly as it was. Saved with the file when it is
 * moved to the trash (see the restore route).
 */
export function trashMeta(row: MediaRow, deletedBy: string): Record<string, unknown> {
  const { persona_id: _personaId, upload_id: _uploadId, ...columns } = row;
  return { ...columns, deleted_by: deletedBy, deleted_at: new Date().toISOString() };
}

/** 16 random bytes as base64url: 22 characters, unguessable. */
export function newMediaId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function listMedia(db: D1Database, sessionId: number): Promise<MediaRow[]> {
  const { results } = await db
    .prepare(`${MEDIA_SELECT} WHERE m.session_id = ?1 ORDER BY m.sort_order, m.created_at`)
    .bind(sessionId)
    .all<MediaRow>();
  return results;
}

export async function getMedia(db: D1Database, id: string): Promise<MediaRow | null> {
  return db.prepare(`${MEDIA_SELECT} WHERE m.id = ?1`).bind(id).first<MediaRow>();
}

/**
 * Adds a pending row, last in the session's order. The limit is checked inside the INSERT
 * itself, so two uploads started at once can't both squeeze past it.
 */
export async function createMedia(
  db: D1Database,
  {
    id,
    sessionId,
    input,
    uploadedBy,
  }: {
    id: string;
    sessionId: number;
    input: MediaInput;
    uploadedBy: string;
  },
): Promise<void> {
  const { kind, ext } = MEDIA_TYPES[input.contentType];
  const result = await db
    .prepare(
      `INSERT INTO session_media (id, session_id, kind, ext, bytes, width, height,
                                  duration_seconds, taken_at, sort_order, uploaded_by)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9,
              (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM session_media WHERE session_id = ?2),
              ?10
       WHERE (SELECT COUNT(*) FROM session_media WHERE session_id = ?2) < ?11`,
    )
    .bind(
      id,
      sessionId,
      kind,
      ext,
      input.bytes,
      input.width ?? null,
      input.height ?? null,
      input.durationSeconds ?? null,
      input.takenAt ?? null,
      uploadedBy,
      MAX_MEDIA_PER_SESSION,
    )
    .run();
  if (result.meta.changes === 0 || !(await getMedia(db, id))) {
    throw new HTTPException(409, {
      message: `A session can have up to ${MAX_MEDIA_PER_SESSION} photos and videos`,
    });
  }
}

export async function setUploadId(db: D1Database, id: string, uploadId: string) {
  await db
    .prepare("UPDATE session_media SET upload_id = ?1 WHERE id = ?2")
    .bind(uploadId, id)
    .run();
}

export async function markReady(db: D1Database, id: string) {
  await db
    .prepare(
      `UPDATE session_media SET status = 'ready', upload_id = NULL, ready_at = ${NOW} WHERE id = ?1`,
    )
    .bind(id)
    .run();
}

export async function deleteMedia(db: D1Database, ids: string[]) {
  if (ids.length === 0) return;
  await db.batch(ids.map((id) => db.prepare("DELETE FROM session_media WHERE id = ?1").bind(id)));
}

/** Sets the order to exactly `ids`, which must be every one of the session's media. */
export async function setOrder(db: D1Database, sessionId: number, ids: string[]) {
  const current = (await listMedia(db, sessionId)).map((row) => row.id);
  const same =
    ids.length === current.length &&
    new Set(ids).size === ids.length &&
    ids.every((id) => current.includes(id));
  if (!same) {
    throw new HTTPException(400, { message: "List every photo and video of the session once" });
  }
  await db.batch(
    ids.map((id, i) =>
      db.prepare("UPDATE session_media SET sort_order = ?1 WHERE id = ?2").bind(i, id),
    ),
  );
}

/** Deletes a session and its media rows together (the files are already in the trash). */
export async function deleteSessionAndMedia(db: D1Database, sessionId: number) {
  await db.batch([
    db.prepare("DELETE FROM session_media WHERE session_id = ?1").bind(sessionId),
    db.prepare("DELETE FROM sessions WHERE id = ?1").bind(sessionId),
  ]);
}

/** How many photos and videos a persona's sessions in one season have. */
export async function countMediaInSeason(
  db: D1Database,
  personaId: number,
  year: number,
): Promise<number> {
  const { from, to } = yearRange(year);
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM session_media m JOIN sessions s ON s.id = m.session_id
       WHERE s.persona_id = ?1 AND s.date >= ?2 AND s.date < ?3`,
    )
    .bind(personaId, from, to)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Uploads started before `before` (an ISO time) and never finished. */
export async function stalePending(db: D1Database, before: string): Promise<MediaRow[]> {
  const { results } = await db
    .prepare(`${MEDIA_SELECT} WHERE m.status = 'pending' AND m.created_at < ?1`)
    .bind(before)
    .all<MediaRow>();
  return results;
}

/** Puts back a row from the details saved in the trash (see trashMeta). */
export async function insertRestored(db: D1Database, meta: Record<string, unknown>) {
  const value = (key: string) => {
    const v = meta[key];
    return typeof v === "string" || typeof v === "number" ? v : null;
  };
  await db
    .prepare(
      `INSERT INTO session_media (id, session_id, kind, ext, bytes, width, height,
                                  duration_seconds, taken_at, sort_order, status, uploaded_by,
                                  created_at, ready_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'ready', ?11, ?12, ${NOW})`,
    )
    .bind(
      value("id"),
      value("session_id"),
      value("kind"),
      value("ext"),
      value("bytes"),
      value("width"),
      value("height"),
      value("duration_seconds"),
      value("taken_at"),
      value("sort_order") ?? 0,
      value("uploaded_by") ?? "unknown",
      value("created_at") ?? new Date().toISOString(),
    )
    .run();
}
