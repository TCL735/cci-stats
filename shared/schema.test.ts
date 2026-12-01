import { describe, expect, it } from "vitest";
import {
  managersInputSchema,
  personaInputSchema,
  sessionInputSchema,
  sessionPatchSchema,
  slugSchema,
} from "./schema";

const valid = {
  date: "2025-03-10",
  venue: " Palms ",
  game: "$15 Craps",
  buyInCents: 700_000,
  colorUpCents: 1_823_000,
};

describe("session input", () => {
  it("trims text, turns blanks into null and defaults to public", () => {
    const parsed = sessionInputSchema.parse({ ...valid, notes: "   ", crew: " Ed, J-Bird " });
    expect(parsed).toMatchObject({
      venue: "Palms",
      notes: null,
      crew: "Ed, J-Bird",
      isPublic: true,
    });
  });

  it.each([
    ["an impossible date", { date: "2025-02-30" }],
    ["negative money", { buyInCents: -1 }],
    ["fractional cents", { colorUpCents: 10.5 }],
    ["a missing venue", { venue: "  " }],
    ["over-long notes", { notes: "x".repeat(2001) }],
  ])("rejects %s", (_label, change) => {
    expect(sessionInputSchema.safeParse({ ...valid, ...change }).success).toBe(false);
  });
});

describe("session patch", () => {
  it("leaves omitted fields out, so a partial edit can't re-publish a hidden session", () => {
    expect(sessionPatchSchema.parse({ notes: "updated" })).toEqual({ notes: "updated" });
  });

  it("rejects an empty patch", () => {
    expect(sessionPatchSchema.safeParse({}).success).toBe(false);
  });
});

describe("personas", () => {
  it("accepts URL-safe slugs only, and not ones used by site pages", () => {
    expect(slugSchema.safeParse("ten-ton").success).toBe(true);
    for (const bad of ["Ten-Ton", "ten_ton", "-ten", "ten--ton", "about", "admin"]) {
      expect(slugSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("defaults new personas to public", () => {
    expect(personaInputSchema.parse({ slug: "alter", displayName: "Alter" })).toMatchObject({
      isPublic: true,
      sortOrder: 0,
    });
  });

  it("normalizes manager emails to lowercase", () => {
    expect(managersInputSchema.parse({ emails: ["Manager@Example.com"] })).toEqual({
      emails: ["manager@example.com"],
    });
  });
});
