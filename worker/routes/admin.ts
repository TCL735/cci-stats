// Create / read / update / delete for personas, sessions, their photos and videos, and venues.
// Every request must carry a verified identity (see auth.ts). Permissions:
//   admins   (ADMIN_EMAILS)        everything
//   managers (persona_managers)    their personas' details, visibility, sessions and media
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import {
  homeTextInputSchema,
  managersInputSchema,
  mediaIdSchema,
  mediaInputSchema,
  mediaOrderSchema,
  mediaRestoreSchema,
  personaInputSchema,
  personaPatchSchema,
  sessionImportSchema,
  sessionInputSchema,
  sessionPatchSchema,
  venueInputSchema,
  venuePatchSchema,
  visibilityInputSchema,
  yearSchema,
} from "../../shared/schema";
import type { AppContext, AppOptions } from "../app";
import { authenticate, isAdmin } from "../auth";
import * as db from "../db/admin";
import * as media from "../db/media";
import { getHomeText, setHomeText } from "../db/siteText";
import { idParam, notFound, readJson, yearParam } from "../http";
import { type MediaHost, mediaHost } from "../media/host";

type Ctx = Context<AppContext>;

function requireAdmin(c: Ctx) {
  if (!c.var.identity.isAdmin) throw new HTTPException(403, { message: "Admins only" });
}

/** 404 if the persona doesn't exist, 403 if the caller can't manage it. */
async function requirePersona(c: Ctx, personaId: number) {
  const persona = await db.getPersona(c.env.DB, personaId);
  if (!persona) notFound("Persona not found");
  const { email, isAdmin: admin } = c.var.identity;
  if (!admin && !(await db.isManager(c.env.DB, personaId, email))) {
    throw new HTTPException(403, { message: "You don't manage this persona" });
  }
  return persona;
}

async function requireSession(c: Ctx, sessionId: number) {
  const session = await db.getSession(c.env.DB, sessionId);
  if (!session) notFound("Session not found");
  await requirePersona(c, session.personaId);
  return session;
}

async function requireMedia(c: Ctx) {
  const id = mediaIdSchema.safeParse(c.req.param("mediaId"));
  if (!id.success) notFound();
  const row = await media.getMedia(c.env.DB, id.data);
  if (!row) notFound("Photo or video not found");
  await requirePersona(c, row.persona_id);
  return row;
}

/** Rows as the portal sees them, each with a viewing link. */
async function adminMedia(host: MediaHost, rows: media.MediaRow[]) {
  const fileUrl = await host.fileUrls(rows.map(media.fileName));
  return rows.map((row) => media.toAdminMedia(row, fileUrl));
}

export function adminRoutes(options: AppOptions) {
  /** The photo and video storage, or 503 while uploads aren't set up (README → Photos and videos). */
  function requireMediaHost(c: Ctx): MediaHost {
    const host = mediaHost(c.env, options.mediaFetch);
    if (!host) {
      throw new HTTPException(503, { message: "Photo and video uploads aren't set up yet" });
    }
    return host;
  }

  return (
    new Hono<AppContext>()
      .use(async (c, next) => {
        const email = await authenticate(c.req.raw, c.env, options.accessKeys);
        if (!email) throw new HTTPException(401, { message: "Sign in required" });
        c.set("identity", { email, isAdmin: isAdmin(email, c.env) });
        await next();
        c.header("Cache-Control", "no-store");
      })
      .use(bodyLimit({ maxSize: 1024 * 1024 }))

      // ---------------------------------------------------------------- me
      .get("/me", async (c) => {
        const { email, isAdmin: admin } = c.var.identity;
        const personas = await db.listPersonas(c.env.DB, admin ? {} : { managedBy: email });
        const mediaUploads = mediaHost(c.env, options.mediaFetch) !== null;
        return c.json({ email, isAdmin: admin, personas, mediaUploads });
      })

      // ---------------------------------------------------------------- personas
      .get("/personas", async (c) => {
        const { email, isAdmin: admin } = c.var.identity;
        return c.json(await db.listPersonas(c.env.DB, admin ? {} : { managedBy: email }));
      })
      .post("/personas", async (c) => {
        requireAdmin(c);
        const input = await readJson(c, personaInputSchema);
        const id = await db.createPersona(c.env.DB, input);
        return c.json(await db.getPersona(c.env.DB, id), 201);
      })
      .get("/personas/:id", async (c) => c.json(await requirePersona(c, idParam(c))))
      .patch("/personas/:id", async (c) => {
        const id = idParam(c);
        await requirePersona(c, id);
        await db.updatePersona(c.env.DB, id, await readJson(c, personaPatchSchema));
        return c.json(await db.getPersona(c.env.DB, id));
      })
      .delete("/personas/:id", async (c) => {
        requireAdmin(c);
        const id = idParam(c);
        await requirePersona(c, id);
        await db.deletePersona(c.env.DB, id);
        return c.body(null, 204);
      })
      .put("/personas/:id/managers", async (c) => {
        requireAdmin(c);
        const id = idParam(c);
        await requirePersona(c, id);
        const { emails } = await readJson(c, managersInputSchema);
        await db.setManagers(c.env.DB, id, emails);
        return c.json(await db.getPersona(c.env.DB, id));
      })
      .put("/personas/:id/seasons/:year/visibility", async (c) => {
        const id = idParam(c);
        const year = yearParam(c);
        await requirePersona(c, id);
        const { isPublic } = await readJson(c, visibilityInputSchema);
        await db.setSeasonVisibility(c.env.DB, id, year, isPublic);
        return c.json(await db.getPersona(c.env.DB, id));
      })

      // ---------------------------------------------------------------- sessions
      .get("/personas/:id/sessions", async (c) => {
        const id = idParam(c);
        await requirePersona(c, id);
        const yearQuery = c.req.query("year");
        const year = yearQuery === undefined ? null : yearSchema.safeParse(Number(yearQuery));
        if (year && !year.success) throw new HTTPException(400, { message: "Invalid year" });
        return c.json(await db.listSessions(c.env.DB, id, year ? year.data : null));
      })
      .post("/personas/:id/sessions", async (c) => {
        const id = idParam(c);
        await requirePersona(c, id);
        const input = await readJson(c, sessionInputSchema);
        const {
          ids: [sessionId],
        } = await db.createSessions(c.env.DB, id, [input]);
        return c.json(await db.getSession(c.env.DB, sessionId ?? 0), 201);
      })
      .post("/personas/:id/sessions/import", async (c) => {
        const id = idParam(c);
        await requirePersona(c, id);
        const { sessions, replaceYear } = await readJson(c, sessionImportSchema);
        // Replacing a season would delete sessions that have proof attached. Refuse; the
        // database refuses too (session_media's foreign key), should one slip in meanwhile.
        const hasMedia =
          replaceYear !== undefined &&
          (await media.countMediaInSeason(c.env.DB, id, replaceYear)) > 0;
        const refusal = `The ${replaceYear} season has photos or videos. Delete them first, or import without replacing the season.`;
        if (hasMedia) throw new HTTPException(409, { message: refusal });
        try {
          const { ids, deleted } = await db.createSessions(c.env.DB, id, sessions, {
            replaceYear,
          });
          return c.json({ created: ids.length, deleted, ids }, 201);
        } catch (err) {
          if (String(err).includes("FOREIGN KEY constraint failed")) {
            throw new HTTPException(409, { message: refusal });
          }
          throw err;
        }
      })
      .get("/sessions/:id", async (c) => c.json(await requireSession(c, idParam(c))))
      .patch("/sessions/:id", async (c) => {
        const id = idParam(c);
        await requireSession(c, id);
        await db.updateSession(c.env.DB, id, await readJson(c, sessionPatchSchema));
        return c.json(await db.getSession(c.env.DB, id));
      })
      .delete("/sessions/:id", async (c) => {
        const id = idParam(c);
        await requireSession(c, id);
        // Its photos and videos go to the trash first (kept 7 days), so the session's rows
        // are never deleted while their files linger.
        const rows = await media.listMedia(c.env.DB, id);
        if (rows.length > 0) {
          const { email } = c.var.identity;
          await requireMediaHost(c).trash(
            rows.map((row) => ({
              name: media.fileName(row),
              meta: media.trashMeta(row, email),
              uploadId: row.upload_id,
            })),
          );
        }
        await media.deleteSessionAndMedia(c.env.DB, id);
        return c.body(null, 204);
      })

      // ---------------------------------------------------------------- photos and videos
      // Upload flow: POST /sessions/:id/media → a pending row, a multipart upload in storage,
      // and a signed link for each part; the browser PUTs the parts straight to storage
      // (GET /media/:id/upload gives fresh links for the parts still missing, to resume);
      // POST /media/:id/complete puts the file together, checks it, and marks it ready.
      .get("/sessions/:id/media", async (c) => {
        const id = idParam(c);
        await requireSession(c, id);
        const host = requireMediaHost(c);
        const rows = await media.listMedia(c.env.DB, id);
        return c.json(await adminMedia(host, rows));
      })
      .post("/sessions/:id/media", async (c) => {
        const sessionId = idParam(c);
        await requireSession(c, sessionId);
        const host = requireMediaHost(c);
        const input = await readJson(c, mediaInputSchema);
        const id = media.newMediaId();
        const uploadedBy = c.var.identity.email;
        await media.createMedia(c.env.DB, { id, sessionId, input, uploadedBy });
        const row = await media.getMedia(c.env.DB, id);
        if (!row) throw new Error("New media row not found");
        const name = media.fileName(row);
        let uploadId: string;
        try {
          uploadId = await host.startUpload(name);
        } catch (err) {
          await media.deleteMedia(c.env.DB, [id]); // don't let it count toward the limit
          throw err;
        }
        await media.setUploadId(c.env.DB, id, uploadId);
        const upload = await host.uploadTicket(name, uploadId, row.bytes, { fresh: true });
        const [created] = await adminMedia(host, [row]);
        return c.json({ media: created, upload }, 201);
      })
      .put("/sessions/:id/media/order", async (c) => {
        const sessionId = idParam(c);
        await requireSession(c, sessionId);
        const host = requireMediaHost(c);
        const { ids } = await readJson(c, mediaOrderSchema);
        await media.setOrder(c.env.DB, sessionId, ids);
        const rows = await media.listMedia(c.env.DB, sessionId);
        return c.json(await adminMedia(host, rows));
      })
      .get("/media/trash", async (c) => {
        requireAdmin(c);
        return c.json(await requireMediaHost(c).listTrash());
      })
      // Undo a delete within 7 days (admins; no button yet: README → Photos and videos).
      .post("/media/restore", async (c) => {
        requireAdmin(c);
        const host = requireMediaHost(c);
        const { fileName } = await readJson(c, mediaRestoreSchema);
        const item = (await host.listTrash()).find((t) => t.name === fileName);
        if (!item) notFound("That file isn't in the trash");
        const id = fileName.slice(0, fileName.indexOf("."));
        const existing = await media.getMedia(c.env.DB, id);
        // The row is still there when the database was rolled back (D1 Time Travel) after a
        // session delete; then only the file needs to come back.
        const sessionId = Number(item.meta?.session_id);
        const sessionExists =
          Number.isSafeInteger(sessionId) && (await db.getSession(c.env.DB, sessionId)) !== null;
        if (!existing && !sessionExists) {
          throw new HTTPException(409, {
            message: "Its session no longer exists. Restore the session first, then try again.",
          });
        }
        const meta = await host.restore(fileName);
        if (!existing) await media.insertRestored(c.env.DB, meta ?? item.meta ?? {});
        const row = await media.getMedia(c.env.DB, id);
        return c.json(row && (await adminMedia(host, [row]))[0]);
      })
      .get("/media/:mediaId/upload", async (c) => {
        const row = await requireMedia(c);
        const host = requireMediaHost(c);
        if (row.status === "ready") throw new HTTPException(409, { message: "Already uploaded" });
        return c.json(await host.uploadTicket(media.fileName(row), row.upload_id, row.bytes));
      })
      .post("/media/:mediaId/complete", async (c) => {
        const row = await requireMedia(c);
        const host = requireMediaHost(c);
        if (row.status === "pending") {
          const name = media.fileName(row);
          const result = await host.finishUpload(name, row.upload_id, row.bytes);
          if (result === "incomplete") {
            throw new HTTPException(409, { message: "The upload isn't finished yet" });
          }
          if (result === "rejected") {
            await host.discard(name, row.upload_id);
            await media.deleteMedia(c.env.DB, [row.id]);
            throw new HTTPException(415, {
              message: "The storage didn't accept this file as a photo or video.",
            });
          }
          await media.markReady(c.env.DB, row.id);
        }
        const updated = await media.getMedia(c.env.DB, row.id);
        return c.json(updated && (await adminMedia(host, [updated]))[0]);
      })
      .delete("/media/:mediaId", async (c) => {
        const row = await requireMedia(c);
        const host = requireMediaHost(c);
        const meta = media.trashMeta(row, c.var.identity.email);
        await host.trash([{ name: media.fileName(row), meta, uploadId: row.upload_id }]);
        await media.deleteMedia(c.env.DB, [row.id]);
        return c.body(null, 204);
      })

      // ---------------------------------------------------------------- site text
      // Anyone signed in can read it (it's on the public home page); only admins change it.
      .get("/home-text", async (c) => c.json(await getHomeText(c.env.DB)))
      .put("/home-text", async (c) => {
        requireAdmin(c);
        const { intro } = await readJson(c, homeTextInputSchema);
        await setHomeText(c.env.DB, intro, c.var.identity.email);
        return c.json(await getHomeText(c.env.DB));
      })

      // ---------------------------------------------------------------- venues
      .get("/venues", async (c) => c.json(await db.listVenues(c.env.DB)))
      .post("/venues", async (c) => {
        requireAdmin(c);
        const id = await db.createVenue(c.env.DB, await readJson(c, venueInputSchema));
        const venue = (await db.listVenues(c.env.DB)).find((v) => v.id === id);
        return c.json(venue, 201);
      })
      .patch("/venues/:id", async (c) => {
        requireAdmin(c);
        const id = idParam(c);
        const patch = await readJson(c, venuePatchSchema);
        if (!(await db.updateVenue(c.env.DB, id, patch))) notFound("Venue not found");
        return c.json((await db.listVenues(c.env.DB)).find((v) => v.id === id));
      })
  );
}
