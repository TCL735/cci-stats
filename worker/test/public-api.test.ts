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
    expect(tenTon.displayName).toBe("Ten Ton is Number 1");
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
      buyInCents: 2_000_000,
      colorUpCents: 1_254_500,
    });
    const dates = json.sessions.map((s: { date: string }) => s.date);
    expect(dates).toEqual([...dates].sort());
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
    expect(json.persona).toEqual({ slug: "newbie", displayName: "Newbie", bio: null, seasons: [] });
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
