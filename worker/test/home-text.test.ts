// The home page's introduction: public on GET /api/home, edited by admins in the portal.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN, type Harness, startHarness } from "./harness";

const MANAGER = "manager@example.com";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
}, 60_000);
afterAll(() => h?.stop());

const version = async () =>
  (await h.db.prepare("SELECT version FROM data_version").first<{ version: number }>())?.version;

describe("the home page's introduction", () => {
  it("starts as the text the site always had, alongside the public trackers", async () => {
    const { status, json } = await h.call("/api/home");
    expect(status).toBe(200);
    expect(json.intro).toBe(
      "Follow all of my bankrolls, up and (hopefully) not down. This is the honest record of a disciplined, strategic Vegas player and the part most betting posers, gambling gurus, and Vegas content creators leave out. Don’t let the casinos make you cry.",
    );
    expect(json.personas).toEqual((await h.call("/api/personas")).json.personas);

    const admin = await h.call("/api/admin/home-text", { as: MANAGER });
    expect(admin.status).toBe(200);
    expect(admin.json).toMatchObject({ intro: json.intro, updatedBy: null });
  });

  it("can only be changed by admins", async () => {
    const body = { intro: "Mine now." };
    expect((await h.call("/api/admin/home-text", { method: "PUT", body })).status).toBe(401);
    const manager = await h.call("/api/admin/home-text", { method: "PUT", as: MANAGER, body });
    expect(manager.status).toBe(403);
    expect((await h.call("/api/home")).json.intro).not.toBe("Mine now.");
  });

  it("saves an admin's text, tidied, and shows it on the home page at once", async () => {
    const before = await version();
    const saved = await h.call("/api/admin/home-text", {
      method: "PUT",
      as: ADMIN,
      body: { intro: "  First line   \r\nsecond line\r\n\r\n\r\n\r\nNew paragraph.\n\n  " },
    });
    expect(saved.status).toBe(200);
    expect(saved.json).toMatchObject({
      intro: "First line\nsecond line\n\nNew paragraph.",
      updatedBy: ADMIN,
    });
    expect(Date.parse(saved.json.updatedAt)).toBeGreaterThan(Date.now() - 60_000);
    expect((await h.call("/api/home")).json.intro).toBe(
      "First line\nsecond line\n\nNew paragraph.",
    );
    expect(await version()).toBeGreaterThan(before ?? 0); // the public cache moves on
  });

  it("takes up to 2,000 characters, or nothing at all", async () => {
    const long = await h.call("/api/admin/home-text", {
      method: "PUT",
      as: ADMIN,
      body: { intro: "x".repeat(2001) },
    });
    expect(long.status).toBe(400);
    expect(long.json.issues).toContainEqual({
      path: "intro",
      message: "The text can be up to 2,000 characters",
    });
    const most = await h.call("/api/admin/home-text", {
      method: "PUT",
      as: ADMIN,
      body: { intro: "x".repeat(2000) },
    });
    expect(most.status).toBe(200);
    const empty = await h.call("/api/admin/home-text", {
      method: "PUT",
      as: ADMIN,
      body: { intro: "   " },
    });
    expect(empty.json.intro).toBe("");
    expect((await h.call("/api/home")).json.intro).toBe("");
    expect(
      (await h.call("/api/admin/home-text", { method: "PUT", as: ADMIN, body: {} })).status,
    ).toBe(400);
  });
});
