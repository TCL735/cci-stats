// Create / read / update / delete for personas, sessions and venues.
// Every request must carry a verified identity (see auth.ts). Permissions:
//   admins   (ADMIN_EMAILS)        everything
//   managers (persona_managers)    their personas' details, visibility and sessions
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import {
  managersInputSchema,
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
import { idParam, notFound, readJson, yearParam } from "../http";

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

export function adminRoutes(options: AppOptions) {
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
        return c.json({ email, isAdmin: admin, personas });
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
        const { ids, deleted } = await db.createSessions(c.env.DB, id, sessions, { replaceYear });
        return c.json({ created: ids.length, deleted, ids }, 201);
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
        await db.deleteSession(c.env.DB, id);
        return c.body(null, 204);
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
