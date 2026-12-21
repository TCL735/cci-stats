import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Harness, startHarness } from "./harness";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
}, 60_000);
afterAll(() => h?.stop());

describe("legacy data import (migrations/0002)", () => {
  // These totals were produced by the old app's own algorithm before the rewrite.
  it("matches the old app's season totals to the dollar", async () => {
    const { status, json } = await h.call("/api/personas");
    expect(status).toBe(200);
    const tenTon = json.personas.find((p: { slug: string }) => p.slug === "ten-ton");
    expect(tenTon.seasons).toEqual([
      { year: 2025, sessions: 31, trips: 29, netCents: -1_129_900 },
      { year: 2024, sessions: 51, trips: 39, netCents: 502_000 },
    ]);
  });

  it("returns a season's sessions oldest first, with venue details", async () => {
    const { status, json } = await h.call("/api/personas/ten-ton/seasons/2025");
    expect(status).toBe(200);
    expect(json.year).toBe(2025);
    expect(json.sessions).toHaveLength(31);
    expect(json.sessions[0]).toMatchObject({
      date: "2025-01-04",
      venue: "Caesars Palace",
      rewardsProgram: "CET",
      game: "$25 Craps",
      featureBet: "Repeater",
      tableNumber: null, // older sessions have none
      buyInCents: 2_000_000,
      colorUpCents: 1_254_500,
    });
    const dates = json.sessions.map((s: { date: string }) => s.date);
    expect(dates).toEqual([...dates].sort());
  });
});

describe("tracker groups (migrations/0003)", () => {
  it("lists the six trackers in order, each with its own chart colors", async () => {
    const { json } = await h.call("/api/personas");
    const trackers = json.personas
      .slice(0, 6)
      .map((p: { slug: string; winColor: string; lossColor: string }) => [
        p.slug,
        p.winColor,
        p.lossColor,
      ]);
    expect(trackers).toEqual([
      ["ten-ton", "#00ff00", "#ff00ff"],
      ["social-meet-ups", "#66f2ff", "#fff000"],
      ["ferret-club", "#a65e2e", "#ff8a00"],
      ["slots", "#009944", "#ff5555"],
      ["group-private-tables", "#8a8a8a", "#ffffff"],
      ["sports-betting", "#a855f7", "#d8ff6a"],
    ]);
  });

  it("renames tracker 1 (Lone Wolf) but keeps its URL and sessions", async () => {
    const { json } = await h.call("/api/personas/ten-ton");
    expect(json.persona).toMatchObject({
      displayName: "Ten Ton is Number 1 / Lone Wolf",
      bio: "Solo, serious Black Chip Level play in Vegas.",
    });
    expect(json.persona.seasons).toHaveLength(2);
  });

  it("rejects colors that aren't lowercase #rrggbb at the database level", async () => {
    await expect(
      h.db.prepare("UPDATE personas SET win_color = 'red' WHERE slug = 'slots'").run(),
    ).rejects.toThrow(/CHECK constraint failed/);
  });
});

describe("public visibility", () => {
  async function seedPersona(slug: string, isPublic = 1) {
    await h.db
      .prepare("INSERT INTO personas (slug, display_name, is_public) VALUES (?1, ?2, ?3)")
      .bind(slug, slug.toUpperCase(), isPublic)
      .run();
    await h.db.prepare("INSERT OR IGNORE INTO venues (name) VALUES ('Test Casino')").run();
    const insert = h.db.prepare(
      `INSERT INTO sessions (persona_id, venue_id, date, game, buy_in_cents, color_up_cents, is_public)
       VALUES ((SELECT id FROM personas WHERE slug = ?1), (SELECT id FROM venues WHERE name = 'Test Casino'),
               ?2, '$15 Craps', 10000, ?3, ?4)`,
    );
    await h.db.batch([
      insert.bind(slug, "2026-03-01", 15000, 1),
      insert.bind(slug, "2026-03-02", 5000, 0), // hidden session
      insert.bind(slug, "2025-06-01", 0, 1),
    ]);
  }

  it("excludes hidden sessions from totals and season pages", async () => {
    await seedPersona("vis-session");
    const { json } = await h.call("/api/personas/vis-session");
    expect(json.persona.seasons).toEqual([
      { year: 2026, sessions: 1, trips: 1, netCents: 5000 },
      { year: 2025, sessions: 1, trips: 1, netCents: -10000 },
    ]);
    const season = await h.call("/api/personas/vis-session/seasons/2026");
    expect(season.json.sessions.map((s: { date: string }) => s.date)).toEqual(["2026-03-01"]);
  });

  it("hides a whole season", async () => {
    await seedPersona("vis-season");
    await h.db
      .prepare(
        "INSERT INTO hidden_seasons (persona_id, year) SELECT id, 2025 FROM personas WHERE slug = 'vis-season'",
      )
      .run();
    const { json } = await h.call("/api/personas/vis-season");
    expect(json.persona.seasons.map((s: { year: number }) => s.year)).toEqual([2026]);
    expect((await h.call("/api/personas/vis-season/seasons/2025")).status).toBe(404);
  });

  it("hides a whole persona", async () => {
    await seedPersona("vis-persona", 0);
    const list = await h.call("/api/personas");
    expect(list.json.personas.map((p: { slug: string }) => p.slug)).not.toContain("vis-persona");
    expect((await h.call("/api/personas/vis-persona")).status).toBe(404);
    expect((await h.call("/api/personas/vis-persona/seasons/2026")).status).toBe(404);
  });

  it("lists a public persona with no sessions yet, with no seasons", async () => {
    await h.db
      .prepare("INSERT INTO personas (slug, display_name) VALUES ('newbie', 'Newbie')")
      .run();
    const { json } = await h.call("/api/personas/newbie");
    expect(json.persona).toEqual({
      slug: "newbie",
      displayName: "Newbie",
      bio: null,
      winColor: null,
      lossColor: null,
      seasons: [],
    });
  });

  it("404s on malformed slugs and years instead of querying", async () => {
    expect((await h.call("/api/personas/Bad_Slug")).status).toBe(404);
    expect((await h.call("/api/personas/ten-ton/seasons/20x5")).status).toBe(404);
    expect((await h.call("/api/personas/ten-ton/seasons/1800")).status).toBe(404);
    expect((await h.call("/api/nope")).status).toBe(404);
  });

  it("sends security and caching headers", async () => {
    const { headers } = await h.call("/api/personas");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("cache-control")).toBe("public, max-age=60");
  });
});

describe("photos and videos on season pages", () => {
  const MEDIA = {
    MEDIA_BUCKET_URL: "https://storage.example/cci-media",
    MEDIA_S3_ACCESS_KEY_ID: "unused-here",
    MEDIA_S3_SECRET_ACCESS_KEY: "unused-here",
  };

  /** A persona with a public and a hidden session in 2026, each with media rows. */
  async function seedWithMedia(slug: string) {
    await h.db
      .prepare("INSERT INTO personas (slug, display_name) VALUES (?1, ?2)")
      .bind(slug, slug.toUpperCase())
      .run();
    await h.db.prepare("INSERT OR IGNORE INTO venues (name) VALUES ('Test Casino')").run();
    const session = h.db.prepare(
      `INSERT INTO sessions (persona_id, venue_id, date, game, buy_in_cents, color_up_cents, is_public)
       VALUES ((SELECT id FROM personas WHERE slug = ?1), (SELECT id FROM venues WHERE name = 'Test Casino'),
               ?2, '$15 Craps', 10000, 20000, ?3) RETURNING id`,
    );
    const [shown, hidden] = await h.db.batch<{ id: number }>([
      session.bind(slug, "2026-04-01", 1),
      session.bind(slug, "2026-04-02", 0),
    ]);
    const shownId = shown?.results[0]?.id;
    const hiddenId = hidden?.results[0]?.id;
    const media = h.db.prepare(
      `INSERT INTO session_media (id, session_id, kind, ext, bytes, width, height, duration_seconds,
                                  taken_at, sort_order, status, uploaded_by)
       VALUES (?1, ?2, ?3, ?4, 1000, ?5, ?6, ?7, ?8, ?9, ?10, 'someone@example.com')`,
    );
    const id = (c: string) => `${slug.replace(/[^a-z]/g, "")}${c}`.padEnd(22, c);
    await h.db.batch([
      media.bind(
        id("v"),
        shownId,
        "video",
        "mov",
        1920,
        1080,
        21.5,
        "2026-04-01T23:10:00-07:00",
        1,
        "ready",
      ),
      media.bind(
        id("p"),
        shownId,
        "photo",
        "jpg",
        2560,
        1920,
        null,
        "2026-04-01T23:05:00-07:00",
        0,
        "ready",
      ),
      media.bind(id("u"), shownId, "photo", "jpg", null, null, null, null, 2, "pending"),
      media.bind(id("h"), hiddenId, "photo", "jpg", 100, 100, null, null, 0, "ready"),
    ]);
    return { id };
  }

  /** A signed viewing link to a file (see fileUrls in worker/media/host.ts). */
  const viewLink = (name: string) =>
    new RegExp(
      `^https://storage\\.example/cci-media/files/${name.replace(".", "\\.")}\\?X-Amz-Expires=604800&.*X-Amz-Signature=[0-9a-f]{64}$`,
    );

  it("lists a public session's finished photos and videos, in order, with their URLs", async () => {
    const { id } = await seedWithMedia("proof-a");
    const { json } = await h.call("/api/personas/proof-a/seasons/2026", { envOverrides: MEDIA });
    expect(json.sessions).toHaveLength(1); // the hidden session, and so its photo, stays out
    expect(json.sessions[0].media).toEqual([
      {
        kind: "photo",
        url: expect.stringMatching(viewLink(`${id("p")}.jpg`)),
        width: 2560,
        height: 1920,
        durationSeconds: null,
        takenAt: "2026-04-01T23:05:00-07:00",
      },
      {
        kind: "video",
        url: expect.stringMatching(viewLink(`${id("v")}.mov`)),
        width: 1920,
        height: 1080,
        durationSeconds: 21.5,
        takenAt: "2026-04-01T23:10:00-07:00",
      },
    ]);
    // Nothing about who uploaded it, nor the unfinished upload.
    expect(JSON.stringify(json)).not.toMatch(/someone@example\.com|uuuu/);
  });

  it("lists none while uploads aren't set up", async () => {
    await seedWithMedia("proof-b");
    const { json } = await h.call("/api/personas/proof-b/seasons/2026");
    expect(json.sessions[0].media).toEqual([]);
  });
});
