import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN, AUD, type Harness, startHarness } from "./harness";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
}, 60_000);
afterAll(() => h?.stop());

const MANAGER = "manager@example.com";
const STRANGER = "someone@example.com";

const session = {
  date: "2026-11-20",
  venue: "Aria",
  game: "$25 Crapless",
  tableNumber: " 252 ",
  featureBet: "ATS",
  buyInCents: 500_000,
  colorUpCents: 812_500,
  notes: "  shot was on  ",
};

/** Creates a persona as admin and assigns MANAGER to it. */
async function newPersona(slug: string) {
  const created = await h.call("/api/admin/personas", {
    method: "POST",
    as: ADMIN,
    body: { slug, displayName: `Persona ${slug}` },
  });
  expect(created.status).toBe(201);
  await h.call(`/api/admin/personas/${created.json.id}/managers`, {
    method: "PUT",
    as: ADMIN,
    body: { emails: [MANAGER.toUpperCase()] },
  });
  return created.json.id as number;
}

describe("authentication", () => {
  it("rejects requests without an Access token", async () => {
    const { status, json } = await h.call("/api/admin/me");
    expect(status).toBe(401);
    expect(json.error).toBe("Sign in required");
  });

  it("accepts a valid Access token and reports admin status", async () => {
    const admin = await h.call("/api/admin/me", { as: ADMIN });
    expect(admin.status).toBe(200);
    expect(admin.json).toMatchObject({ email: ADMIN, isAdmin: true });
    expect(admin.headers.get("cache-control")).toBe("no-store");

    const other = await h.call("/api/admin/me", { as: STRANGER });
    expect(other.json).toEqual({
      email: STRANGER,
      isAdmin: false,
      personas: [],
      mediaUploads: false,
    });
  });

  it.each([
    ["wrong audience", { aud: "someone-else" }],
    ["wrong issuer", { iss: "https://evil.cloudflareaccess.com" }],
    ["expired", { exp: "-1m" }],
  ])("rejects a token with the %s", async (_label, claims) => {
    const jwt = await h.token(ADMIN, claims);
    const { status } = await h.call("/api/admin/me", {
      headers: { "cf-access-jwt-assertion": jwt },
    });
    expect(status).toBe(401);
  });

  it("rejects a token signed by a different key", async () => {
    const other = await untrustedToken();
    const { status } = await h.call("/api/admin/me", {
      headers: { "cf-access-jwt-assertion": other },
    });
    expect(status).toBe(401);
  });

  it("fails closed when Access isn't configured", async () => {
    const { status } = await h.call("/api/admin/me", {
      as: ADMIN,
      envOverrides: { ACCESS_AUD: "" },
    });
    expect(status).toBe(401);
  });

  it("honors DEV_AUTH_EMAIL only on localhost", async () => {
    const dev = { envOverrides: { DEV_AUTH_EMAIL: ADMIN } };
    expect((await h.call("/api/admin/me", { ...dev, host: "localhost:5173" })).status).toBe(200);
    expect((await h.call("/api/admin/me", { ...dev, host: "cci.vegas" })).status).toBe(401);
  });
});

describe("personas", () => {
  it("only admins can create personas; slugs are unique", async () => {
    const body = { slug: "alter-ego", displayName: "Alter Ego" };
    const asManager = await h.call("/api/admin/personas", { method: "POST", as: MANAGER, body });
    expect(asManager.status).toBe(403);

    const created = await h.call("/api/admin/personas", { method: "POST", as: ADMIN, body });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ ...body, isPublic: true, sortOrder: 0, managers: [] });

    const dupe = await h.call("/api/admin/personas", { method: "POST", as: ADMIN, body });
    expect(dupe.status).toBe(409);
  });

  it("managers see and edit only their own personas", async () => {
    const mine = await newPersona("mine");
    const theirs = await newPersona("theirs");
    await h.call(`/api/admin/personas/${theirs}/managers`, {
      method: "PUT",
      as: ADMIN,
      body: { emails: [STRANGER] },
    });

    const me = await h.call("/api/admin/me", { as: MANAGER });
    expect(me.json.personas.map((p: { slug: string }) => p.slug)).toContain("mine");
    expect(me.json.personas.map((p: { slug: string }) => p.slug)).not.toContain("theirs");

    const ok = await h.call(`/api/admin/personas/${mine}`, {
      method: "PATCH",
      as: MANAGER,
      body: { displayName: "Ten Ton (Crapless)", bio: "" },
    });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ displayName: "Ten Ton (Crapless)", bio: null, isPublic: true });

    const denied = await h.call(`/api/admin/personas/${theirs}`, {
      method: "PATCH",
      as: MANAGER,
      body: { displayName: "Hijacked" },
    });
    expect(denied.status).toBe(403);
    expect((await h.call("/api/admin/personas/999999", { as: ADMIN })).status).toBe(404);
  });

  it("stores chart colors lowercase; null means the site default", async () => {
    const created = await h.call("/api/admin/personas", {
      method: "POST",
      as: ADMIN,
      body: { slug: "colorful", displayName: "Colorful", winColor: "#66F2FF" },
    });
    expect(created.json).toMatchObject({ winColor: "#66f2ff", lossColor: null });

    const patched = await h.call(`/api/admin/personas/${created.json.id}`, {
      method: "PATCH",
      as: ADMIN,
      body: { winColor: null, lossColor: "#FFF000" },
    });
    expect(patched.json).toMatchObject({ winColor: null, lossColor: "#fff000" });

    const bad = await h.call(`/api/admin/personas/${created.json.id}`, {
      method: "PATCH",
      as: ADMIN,
      body: { winColor: "green" },
    });
    expect(bad.status).toBe(400);
    expect(bad.json.issues).toEqual([{ path: "winColor", message: "Use a color like #00ff00" }]);

    const pub = await h.call("/api/personas/colorful");
    expect(pub.json.persona).toMatchObject({ winColor: null, lossColor: "#fff000" });
  });

  it("reports every season's totals, hidden sessions included", async () => {
    const id = await newPersona("totals");
    await h.call(`/api/admin/personas/${id}/sessions/import`, {
      method: "POST",
      as: MANAGER,
      body: {
        sessions: [
          { ...session, date: "2025-05-01", buyInCents: 100, colorUpCents: 300 },
          { ...session, date: "2025-05-01", buyInCents: 100, colorUpCents: 0, isPublic: false },
          { ...session, date: "2026-01-02", buyInCents: 100, colorUpCents: 150 },
        ],
      },
    });
    const { json } = await h.call(`/api/admin/personas/${id}`, { as: MANAGER });
    expect(json.seasons).toEqual([
      { year: 2026, sessions: 1, trips: 1, netCents: 50 },
      { year: 2025, sessions: 2, trips: 1, netCents: 100 },
    ]);
  });

  it("hides and re-shows a season", async () => {
    const id = await newPersona("seasonal");
    const hide = await h.call(`/api/admin/personas/${id}/seasons/2025/visibility`, {
      method: "PUT",
      as: MANAGER,
      body: { isPublic: false },
    });
    expect(hide.json.hiddenSeasons).toEqual([2025]);
    const show = await h.call(`/api/admin/personas/${id}/seasons/2025/visibility`, {
      method: "PUT",
      as: MANAGER,
      body: { isPublic: true },
    });
    expect(show.json.hiddenSeasons).toEqual([]);
  });

  it("refuses to delete a persona that still has sessions", async () => {
    const id = await newPersona("doomed");
    await h.call(`/api/admin/personas/${id}/sessions`, {
      method: "POST",
      as: MANAGER,
      body: session,
    });
    const blocked = await h.call(`/api/admin/personas/${id}`, { method: "DELETE", as: ADMIN });
    expect(blocked.status).toBe(409);
  });
});

describe("sessions", () => {
  it("creates, reads, updates and deletes a session", async () => {
    const personaId = await newPersona("crud");

    const created = await h.call(`/api/admin/personas/${personaId}/sessions`, {
      method: "POST",
      as: MANAGER,
      body: session,
    });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({
      personaId,
      venue: "Aria",
      rewardsProgram: "MGM", // existing venue reused, case-insensitively
      notes: "shot was on", // trimmed
      tableNumber: "252",
      crew: null,
      isPublic: true,
    });
    const id = created.json.id;

    // Hide it: an edit that omits isPublic must not flip it back to public.
    await h.call(`/api/admin/sessions/${id}`, {
      method: "PATCH",
      as: MANAGER,
      body: { isPublic: false },
    });
    const edited = await h.call(`/api/admin/sessions/${id}`, {
      method: "PATCH",
      as: MANAGER,
      body: { colorUpCents: 400_000, venue: "Brand New Casino", notes: "", tableNumber: "" },
    });
    expect(edited.json).toMatchObject({
      colorUpCents: 400_000,
      venue: "Brand New Casino",
      notes: null,
      tableNumber: null, // cleared
      isPublic: false,
    });
    // An edit that leaves the table number out keeps it.
    await h.call(`/api/admin/sessions/${id}`, {
      method: "PATCH",
      as: MANAGER,
      body: { tableNumber: "Corner table" },
    });
    const kept = await h.call(`/api/admin/sessions/${id}`, {
      method: "PATCH",
      as: MANAGER,
      body: { notes: "again" },
    });
    expect(kept.json.tableNumber).toBe("Corner table");
    const tooLong = await h.call(`/api/admin/sessions/${id}`, {
      method: "PATCH",
      as: MANAGER,
      body: { tableNumber: "x".repeat(41) },
    });
    expect(tooLong.status).toBe(400);

    const list = await h.call(`/api/admin/personas/${personaId}/sessions?year=2026`, {
      as: MANAGER,
    });
    expect(list.json.map((s: { id: number }) => s.id)).toEqual([id]);

    expect(
      (await h.call(`/api/admin/sessions/${id}`, { method: "DELETE", as: MANAGER })).status,
    ).toBe(204);
    expect((await h.call(`/api/admin/sessions/${id}`, { as: MANAGER })).status).toBe(404);
  });

  it("blocks managers from other personas' sessions", async () => {
    const personaId = await newPersona("guarded");
    const created = await h.call(`/api/admin/personas/${personaId}/sessions`, {
      method: "POST",
      as: ADMIN,
      body: session,
    });
    const patch = { method: "PATCH", as: STRANGER, body: { notes: "x" } };
    expect((await h.call(`/api/admin/sessions/${created.json.id}`, patch)).status).toBe(403);
    expect(
      (
        await h.call(`/api/admin/personas/${personaId}/sessions`, {
          method: "POST",
          as: STRANGER,
          body: session,
        })
      ).status,
    ).toBe(403);
  });

  it("validates input and reports which fields are wrong", async () => {
    const personaId = await newPersona("strict");
    const { status, json } = await h.call(`/api/admin/personas/${personaId}/sessions`, {
      method: "POST",
      as: MANAGER,
      body: { ...session, date: "2026-02-30", buyInCents: -5, colorUpCents: 1.5 },
    });
    expect(status).toBe(400);
    expect(json.issues.map((i: { path: string }) => i.path).sort()).toEqual([
      "buyInCents",
      "colorUpCents",
      "date",
    ]);
  });

  it("requires a JSON content type for writes (CSRF guard)", async () => {
    const personaId = await newPersona("csrf");
    const { status } = await h.call(`/api/admin/personas/${personaId}/sessions`, {
      method: "POST",
      as: MANAGER,
      body: session,
      headers: { "content-type": "text/plain" },
    });
    expect(status).toBe(415);
  });

  it("imports a batch atomically: all sessions or none", async () => {
    const personaId = await newPersona("importer");
    const rows = [
      { ...session, date: "2026-01-10", venue: "Wynn" },
      { ...session, date: "2026-01-10", venue: "wynn" },
      { ...session, date: "2026-01-12", venue: "Encore" },
    ];
    const ok = await h.call(`/api/admin/personas/${personaId}/sessions/import`, {
      method: "POST",
      as: MANAGER,
      body: { sessions: rows },
    });
    expect(ok.status).toBe(201);
    expect(ok.json.created).toBe(3);

    const venues = await h.call("/api/admin/venues", { as: MANAGER });
    expect(
      venues.json.filter((v: { name: string }) => v.name.toLowerCase() === "wynn"),
    ).toHaveLength(1);

    const bad = await h.call(`/api/admin/personas/${personaId}/sessions/import`, {
      method: "POST",
      as: MANAGER,
      body: {
        sessions: [
          { ...session, date: "2026-01-20" },
          { ...session, date: "nope" },
        ],
      },
    });
    expect(bad.status).toBe(400);
    const list = await h.call(`/api/admin/personas/${personaId}/sessions`, { as: MANAGER });
    expect(list.json).toHaveLength(3);
  });

  it("replaces one season atomically, leaving other seasons alone", async () => {
    const personaId = await newPersona("replacer");
    const url = `/api/admin/personas/${personaId}/sessions/import`;
    await h.call(url, {
      method: "POST",
      as: MANAGER,
      body: {
        sessions: [
          { ...session, date: "2025-02-01" },
          { ...session, date: "2025-03-01" },
          { ...session, date: "2026-01-05" },
        ],
      },
    });

    const replaced = await h.call(url, {
      method: "POST",
      as: MANAGER,
      body: { replaceYear: 2025, sessions: [{ ...session, date: "2025-04-01", game: "New" }] },
    });
    expect(replaced.status).toBe(201);
    expect(replaced.json).toMatchObject({ created: 1, deleted: 2 });

    const dates = async () =>
      (await h.call(`/api/admin/personas/${personaId}/sessions`, { as: MANAGER })).json.map(
        (s: { date: string }) => s.date,
      );
    expect(await dates()).toEqual(["2025-04-01", "2026-01-05"]);

    // A row outside the season is refused, and nothing is deleted.
    const outside = await h.call(url, {
      method: "POST",
      as: MANAGER,
      body: { replaceYear: 2025, sessions: [{ ...session, date: "2026-02-01" }] },
    });
    expect(outside.status).toBe(400);
    expect(outside.json.issues[0].path).toBe("replaceYear");

    // A bad row is refused before anything is deleted.
    const broken = await h.call(url, {
      method: "POST",
      as: MANAGER,
      body: {
        replaceYear: 2025,
        sessions: [{ ...session, date: "2025-05-01", venue: "x".repeat(81) }],
      },
    });
    expect(broken.status).toBe(400);
    expect(await dates()).toEqual(["2025-04-01", "2026-01-05"]);
  });

  it("bumps the data version on every write (invalidates the public cache)", async () => {
    const version = async () =>
      (await h.db.prepare("SELECT version FROM data_version").first<{ version: number }>())
        ?.version;
    const before = await version();
    const personaId = await newPersona("versioned");
    await h.call(`/api/admin/personas/${personaId}/sessions`, {
      method: "POST",
      as: MANAGER,
      body: session,
    });
    expect(await version()).toBeGreaterThan(before ?? 0);
  });
});

describe("venues", () => {
  it("lets admins set a rewards program", async () => {
    const created = await h.call("/api/admin/venues", {
      method: "POST",
      as: ADMIN,
      body: { name: "Circa", rewardsProgram: "One" },
    });
    expect(created.status).toBe(201);
    const renamed = await h.call(`/api/admin/venues/${created.json.id}`, {
      method: "PATCH",
      as: ADMIN,
      body: { name: "Circa & D" },
    });
    expect(renamed.json).toEqual({ id: created.json.id, name: "Circa & D", rewardsProgram: "One" });
    const denied = await h.call("/api/admin/venues", {
      method: "POST",
      as: MANAGER,
      body: { name: "Nope" },
    });
    expect(denied.status).toBe(403);
  });
});

/** A correctly-formed Access token signed by a key the API doesn't trust. */
async function untrustedToken() {
  const { generateKeyPair, SignJWT } = await import("jose");
  const { privateKey } = await generateKeyPair("RS256");
  return new SignJWT({ email: ADMIN })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer("https://cci-test.cloudflareaccess.com")
    .setAudience(AUD)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}
