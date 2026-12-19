// Photos and videos, end to end: the admin API against a real local D1 database and the
// stand-in for S3-style storage (fake-s3/), with the file bytes sent the way the portal
// sends them: straight to storage, one part per signed link the API hands out.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFakeS3, type FakeS3 } from "../../fake-s3/fake-s3.ts";
import { MAX_MEDIA_PER_SESSION, MAX_VIDEO_BYTES, MEDIA_PART_BYTES } from "../../shared/schema";
import { cleanUpMedia } from "../media/cleanup";
import { mediaConfig } from "../media/host";
import { s3Client } from "../media/s3";
import { ADMIN, type Harness, startHarness } from "./harness";

const MANAGER = "manager@example.com";
const STRANGER = "someone@example.com";
const BUCKET_URL = "http://storage.test/cci-media";
const KEY = { accessKeyId: "test-key", secretAccessKey: "test-secret" };

let h: Harness;
let fake: FakeS3;
let dir: string;
/** Set to simulate storage being unreachable. */
let storageDown = false;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "cci-media-api-"));
  fake = createFakeS3({ dir, bucket: "cci-media", ...KEY }); // private, like DreamObjects
  h = await startHarness({
    env: {
      MEDIA_BUCKET_URL: BUCKET_URL,
      MEDIA_S3_ACCESS_KEY_ID: KEY.accessKeyId,
      MEDIA_S3_SECRET_ACCESS_KEY: KEY.secretAccessKey,
    },
    app: {
      mediaFetch: (request) =>
        storageDown ? Promise.reject(new TypeError("fetch failed")) : fake.fetch(request),
    },
  });
}, 60_000);

afterAll(async () => {
  await h?.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** A request from outside, e.g. a browser: a part upload or a visitor loading a file. */
const visit = (url: string, init?: RequestInit) => fake.fetch(new Request(url, init));
const OFF = { MEDIA_BUCKET_URL: "" };

const jpeg = (size: number) => {
  const data = new Uint8Array(randomBytes(size));
  data.set([0xff, 0xd8, 0xff, 0xe1]);
  return data;
};

let personaCount = 0;
/** A persona managed by MANAGER, with one session; returns their ids. */
async function newSession(date = "2026-12-08") {
  const persona = await h.call("/api/admin/personas", {
    method: "POST",
    as: ADMIN,
    body: { slug: `media-${++personaCount}`, displayName: `Media ${personaCount}` },
  });
  await h.call(`/api/admin/personas/${persona.json.id}/managers`, {
    method: "PUT",
    as: ADMIN,
    body: { emails: [MANAGER] },
  });
  const session = await h.call(`/api/admin/personas/${persona.json.id}/sessions`, {
    method: "POST",
    as: MANAGER,
    body: {
      date,
      venue: "Linq",
      game: "$25 Craps",
      buyInCents: 1_000_000,
      colorUpCents: 2_400_000,
    },
  });
  expect(session.status).toBe(201);
  return { personaId: persona.json.id as number, sessionId: session.json.id as number };
}

function startUpload(sessionId: number, body: Record<string, unknown>, as = MANAGER) {
  return h.call(`/api/admin/sessions/${sessionId}/media`, { method: "POST", as, body });
}

interface Upload {
  partBytes: number;
  parts: { number: number; url: string }[];
}

/** Sends the bytes the way the portal does: each listed part PUT to its signed link. */
async function sendFile(upload: Upload, data: Uint8Array, only?: number[]) {
  for (const part of upload.parts) {
    if (only && !only.includes(part.number)) continue;
    const start = (part.number - 1) * upload.partBytes;
    const response = await visit(part.url, {
      method: "PUT",
      body: data.slice(start, start + upload.partBytes),
    });
    expect(response.status).toBe(200);
  }
}

/** A finished photo on a session; returns the API's view of it. */
async function readyPhoto(sessionId: number, size = 2000) {
  const data = jpeg(size);
  const started = await startUpload(sessionId, { contentType: "image/jpeg", bytes: size });
  await sendFile(started.json.upload, data);
  const done = await h.call(`/api/admin/media/${started.json.media.id}/complete`, {
    method: "POST",
    as: MANAGER,
  });
  expect(done.json.status).toBe("ready");
  return { ...done.json, data } as { id: string; url: string; data: Uint8Array };
}

/** The file's name in storage, from its viewing link. */
const fileName = (media: { url: string }) => new URL(media.url).pathname.split("/").pop() as string;

describe("uploading", () => {
  it("tells the portal whether uploads are set up", async () => {
    expect((await h.call("/api/admin/me", { as: MANAGER })).json.mediaUploads).toBe(true);
    const off = await h.call("/api/admin/me", { as: MANAGER, envOverrides: OFF });
    expect(off.json.mediaUploads).toBe(false);
    const noKey = await h.call("/api/admin/me", {
      as: MANAGER,
      envOverrides: { MEDIA_S3_SECRET_ACCESS_KEY: "" },
    });
    expect(noKey.json.mediaUploads).toBe(false);
    // Local dev gives the stand-in's key in the URL instead (see mediaConfig).
    const inUrl = await h.call("/api/admin/me", {
      as: MANAGER,
      envOverrides: {
        MEDIA_BUCKET_URL: "http://test-key:test-secret@storage.test/cci-media",
        MEDIA_S3_ACCESS_KEY_ID: "",
        MEDIA_S3_SECRET_ACCESS_KEY: "",
      },
    });
    expect(inUrl.json.mediaUploads).toBe(true);
    expect(mediaConfig({ MEDIA_BUCKET_URL: "http://a:b%2Fc@storage.test/cci-media/" })).toEqual({
      bucketUrl: "http://storage.test/cci-media",
      region: "us-east-1",
      accessKeyId: "a",
      secretAccessKey: "b/c",
    });
  });

  it("answers 503 until uploads are set up", async () => {
    const { sessionId } = await newSession();
    const response = await h.call(`/api/admin/sessions/${sessionId}/media`, {
      method: "POST",
      as: MANAGER,
      body: { contentType: "image/jpeg", bytes: 100 },
      envOverrides: OFF,
    });
    expect(response.status).toBe(503);
    expect(response.json.error).toBe("Photo and video uploads aren't set up yet");
  });

  it("starts an upload in storage, takes the file in parts, then marks it ready", async () => {
    const { sessionId } = await newSession();
    const before = await h.db
      .prepare("SELECT version FROM data_version")
      .first<{ version: number }>();
    const size = MEDIA_PART_BYTES + 1000; // two parts
    const started = await startUpload(sessionId, {
      contentType: "image/jpeg",
      bytes: size,
      width: 4032,
      height: 3024,
      takenAt: "2026-12-08T23:41:05-08:00",
    });
    expect(started.status).toBe(201);
    const { media, upload } = started.json;
    expect(media).toMatchObject({
      sessionId,
      kind: "photo",
      status: "pending",
      bytes: size,
      width: 4032,
      takenAt: "2026-12-08T23:41:05-08:00",
      sortOrder: 0,
      uploadedBy: MANAGER,
    });
    expect(media.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    // A viewing link: signed as of the start of today, for 7 days, so it's the same all day.
    const link = new URL(media.url);
    expect(`${link.origin}${link.pathname}`).toBe(`${BUCKET_URL}/files/${media.id}.jpg`);
    expect(link.searchParams.get("X-Amz-Expires")).toBe("604800");
    expect(link.searchParams.get("X-Amz-Date")).toBe(
      `${new Date().toISOString().slice(0, 10).replace(/-/g, "")}T000000Z`,
    );
    expect(upload).toMatchObject({ bytes: size, partBytes: MEDIA_PART_BYTES });
    expect(upload.parts.map((p: { number: number }) => p.number)).toEqual([1, 2]);
    expect(upload.parts[0].url).toMatch(
      new RegExp(`^${BUCKET_URL}/files/${media.id}\\.jpg\\?partNumber=1&uploadId=`),
    );

    // Not done until the whole file is there.
    const data = jpeg(size);
    await sendFile(upload, data, [1]);
    const early = await h.call(`/api/admin/media/${media.id}/complete`, {
      method: "POST",
      as: MANAGER,
    });
    expect(early.status).toBe(409);
    expect(early.json.error).toBe("The upload isn't finished yet");

    // Fresh links for what's still missing, as the portal asks for when resuming later.
    const renewed = await h.call(`/api/admin/media/${media.id}/upload`, { as: MANAGER });
    expect(renewed.json).toMatchObject({ bytes: size, partBytes: MEDIA_PART_BYTES });
    expect(renewed.json.parts.map((p: { number: number }) => p.number)).toEqual([2]);

    await sendFile(renewed.json, data);
    const done = await h.call(`/api/admin/media/${media.id}/complete`, {
      method: "POST",
      as: MANAGER,
    });
    expect(done.status).toBe(200);
    expect(done.json.status).toBe("ready");
    // Anyone with the viewing link can load the finished file and keep it cached; without
    // the link, storage refuses.
    expect((await visit(`${BUCKET_URL}/files/${media.id}.jpg`)).status).toBe(403);
    const served = await visit(done.json.url);
    expect(served.headers.get("content-type")).toBe("image/jpeg");
    expect(served.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(data);
    const row = await h.db
      .prepare("SELECT upload_id FROM session_media WHERE id = ?1")
      .bind(media.id)
      .first<{ upload_id: string | null }>();
    expect(row?.upload_id).toBeNull();

    const list = await h.call(`/api/admin/sessions/${sessionId}/media`, { as: MANAGER });
    expect(list.json).toEqual([done.json]);
    const again = await h.call(`/api/admin/media/${media.id}/upload`, { as: MANAGER });
    expect(again.status).toBe(409);
    const after = await h.db
      .prepare("SELECT version FROM data_version")
      .first<{ version: number }>();
    expect(after?.version).toBeGreaterThan(before?.version ?? 0); // public cache invalidated
  });

  it("only lets a signed link upload the part it was made for", async () => {
    const { sessionId } = await newSession();
    const started = await startUpload(sessionId, { contentType: "image/jpeg", bytes: 2000 });
    const link = new URL(started.json.upload.parts[0].url);
    link.searchParams.set("partNumber", "2");
    expect((await visit(link.toString(), { method: "PUT", body: jpeg(10) })).status).toBe(403);
    const other = started.json.upload.parts[0].url.replace(started.json.media.id, "x".repeat(22));
    expect((await visit(other, { method: "PUT", body: jpeg(10) })).status).toBe(403);
    // Nor can anyone read an unfinished file, or list the bucket.
    expect((await visit(`${BUCKET_URL}/?list-type=2`)).status).toBe(403);
  });

  it("refuses a file that isn't really a photo or video, and forgets it", async () => {
    const { sessionId } = await newSession();
    const started = await startUpload(sessionId, { contentType: "image/jpeg", bytes: 2000 });
    await sendFile(started.json.upload, new Uint8Array(randomBytes(2000)).fill(0, 0, 3));
    const done = await h.call(`/api/admin/media/${started.json.media.id}/complete`, {
      method: "POST",
      as: MANAGER,
    });
    expect(done.status).toBe(415);
    expect(done.json.error).toBe("The storage didn't accept this file as a photo or video.");
    expect((await h.call(`/api/admin/sessions/${sessionId}/media`, { as: MANAGER })).json).toEqual(
      [],
    );
    expect(fake.has(`files/${fileName(started.json.media)}`)).toBe(false);
  });

  it("takes MP4 and QuickTime videos, but no other kinds of file", async () => {
    const { sessionId } = await newSession();
    const mov = await startUpload(sessionId, {
      contentType: "video/quicktime",
      bytes: 5000,
      durationSeconds: 21.5,
    });
    expect(mov.json.media).toMatchObject({ kind: "video", durationSeconds: 21.5 });
    expect(fileName(mov.json.media)).toMatch(/\.mov$/);
    const mp4 = await startUpload(sessionId, { contentType: "video/mp4", bytes: 5000 });
    expect(fileName(mp4.json.media)).toMatch(/\.mp4$/);
    const png = await startUpload(sessionId, { contentType: "image/png", bytes: 5000 });
    expect(png.status).toBe(400);
  });

  it("enforces the size and count limits", async () => {
    const { sessionId } = await newSession();
    const huge = await startUpload(sessionId, {
      contentType: "video/mp4",
      bytes: MAX_VIDEO_BYTES + 1,
    });
    expect(huge.status).toBe(400);
    expect(huge.json.issues).toContainEqual({
      path: "bytes",
      message: "Videos can be up to 250 MB",
    });

    for (let i = 0; i < MAX_MEDIA_PER_SESSION; i++) {
      expect((await startUpload(sessionId, { contentType: "image/jpeg", bytes: 100 })).status).toBe(
        201,
      );
    }
    const tooMany = await startUpload(sessionId, { contentType: "image/jpeg", bytes: 100 });
    expect(tooMany.status).toBe(409);
    expect(tooMany.json.error).toBe("A session can have up to 10 photos and videos");
  });

  it("only lets people who manage the tracker see or change its media", async () => {
    const { sessionId } = await newSession();
    const photo = await readyPhoto(sessionId);
    expect(
      (await startUpload(sessionId, { contentType: "image/jpeg", bytes: 100 }, STRANGER)).status,
    ).toBe(403);
    expect((await h.call(`/api/admin/sessions/${sessionId}/media`, { as: STRANGER })).status).toBe(
      403,
    );
    expect(
      (await h.call(`/api/admin/media/${photo.id}`, { method: "DELETE", as: STRANGER })).status,
    ).toBe(403);
    expect((await h.call(`/api/admin/media/${photo.id}/upload`, { as: STRANGER })).status).toBe(
      403,
    );
    expect(
      (await h.call("/api/admin/media/not-a-media-id/complete", { method: "POST", as: MANAGER }))
        .status,
    ).toBe(404);
    // Recovery is for admins only.
    expect((await h.call("/api/admin/media/trash", { as: MANAGER })).status).toBe(403);
  });

  it("reorders a session's media", async () => {
    const { sessionId } = await newSession();
    const a = await readyPhoto(sessionId);
    const b = await readyPhoto(sessionId);
    const order = (ids: string[]) =>
      h.call(`/api/admin/sessions/${sessionId}/media/order`, {
        method: "PUT",
        as: MANAGER,
        body: { ids },
      });
    const reordered = await order([b.id, a.id]);
    expect(
      reordered.json.map((m: { id: string; sortOrder: number }) => [m.id, m.sortOrder]),
    ).toEqual([
      [b.id, 0],
      [a.id, 1],
    ]);
    expect((await order([a.id])).status).toBe(400); // every item, exactly once
    expect((await order([a.id, a.id])).status).toBe(400);
  });
});

describe("deleting", () => {
  it("moves a deleted photo to the trash, where an admin can restore it", async () => {
    const { sessionId } = await newSession();
    const photo = await readyPhoto(sessionId);
    const deleted = await h.call(`/api/admin/media/${photo.id}`, { method: "DELETE", as: MANAGER });
    expect(deleted.status).toBe(204);
    expect((await h.call(`/api/admin/sessions/${sessionId}/media`, { as: MANAGER })).json).toEqual(
      [],
    );
    expect((await visit(photo.url)).status).toBe(404); // gone from files/
    expect(fake.has(`trash/${fileName(photo)}`)).toBe(true);

    const trash = await h.call("/api/admin/media/trash", { as: ADMIN });
    const item = trash.json.find((t: { name: string }) => t.name === fileName(photo));
    expect(item.meta).toMatchObject({ id: photo.id, session_id: sessionId, deleted_by: MANAGER });

    const restored = await h.call("/api/admin/media/restore", {
      method: "POST",
      as: ADMIN,
      body: { fileName: fileName(photo) },
    });
    expect(restored.status).toBe(200);
    expect(restored.json).toMatchObject({ id: photo.id, status: "ready", uploadedBy: MANAGER });
    expect(
      (await h.call(`/api/admin/sessions/${sessionId}/media`, { as: MANAGER })).json,
    ).toHaveLength(1);
    expect(new Uint8Array(await (await visit(photo.url)).arrayBuffer())).toEqual(photo.data);
    expect(fake.has(`trash/${fileName(photo)}`)).toBe(false);
  });

  it("trashes a session's media before deleting the session", async () => {
    const { sessionId } = await newSession();
    const photo = await readyPhoto(sessionId);
    const uploadsBefore = fake.uploadCount();
    const pending = await startUpload(sessionId, { contentType: "image/jpeg", bytes: 5000 });
    await sendFile(pending.json.upload, jpeg(5000)); // all there, but never completed
    expect(fake.uploadCount()).toBe(uploadsBefore + 1);

    const deleted = await h.call(`/api/admin/sessions/${sessionId}`, {
      method: "DELETE",
      as: MANAGER,
    });
    expect(deleted.status).toBe(204);
    expect((await h.call(`/api/admin/sessions/${sessionId}`, { as: MANAGER })).status).toBe(404);
    const rows = await h.db
      .prepare("SELECT COUNT(*) AS n FROM session_media WHERE session_id = ?1")
      .bind(sessionId)
      .first<{ n: number }>();
    expect(rows?.n).toBe(0);
    const trash = await h.call("/api/admin/media/trash", { as: ADMIN });
    expect(trash.json.map((t: { name: string }) => t.name)).toContain(fileName(photo));
    expect(fake.uploadCount()).toBe(uploadsBefore); // the unfinished upload was cancelled

    // Its session is gone, so the photo can't come back on its own.
    const restore = await h.call("/api/admin/media/restore", {
      method: "POST",
      as: ADMIN,
      body: { fileName: fileName(photo) },
    });
    expect(restore.status).toBe(409);
  });

  it("keeps the session when its media can't be trashed", async () => {
    const { sessionId } = await newSession();
    await readyPhoto(sessionId);
    storageDown = true;
    try {
      const deleted = await h.call(`/api/admin/sessions/${sessionId}`, {
        method: "DELETE",
        as: MANAGER,
      });
      expect(deleted.status).toBe(502);
      expect(deleted.json.error).toBe("Couldn't reach the photo and video storage. Try again.");
    } finally {
      storageDown = false;
    }
    expect((await h.call(`/api/admin/sessions/${sessionId}`, { as: MANAGER })).status).toBe(200);
    expect(
      (await h.call(`/api/admin/sessions/${sessionId}/media`, { as: MANAGER })).json,
    ).toHaveLength(1);
  });

  it("deletes a session without media even while uploads aren't set up", async () => {
    const { sessionId } = await newSession();
    const deleted = await h.call(`/api/admin/sessions/${sessionId}`, {
      method: "DELETE",
      as: MANAGER,
      envOverrides: OFF,
    });
    expect(deleted.status).toBe(204);
  });

  it("won't replace a season that has media, and the database backs that up", async () => {
    const { personaId, sessionId } = await newSession("2026-12-08");
    await readyPhoto(sessionId);
    const replace = (year: number) =>
      h.call(`/api/admin/personas/${personaId}/sessions/import`, {
        method: "POST",
        as: MANAGER,
        body: {
          replaceYear: year,
          sessions: [
            {
              date: `${year}-01-05`,
              venue: "Aria",
              game: "Craps",
              buyInCents: 100,
              colorUpCents: 200,
            },
          ],
        },
      });
    const refused = await replace(2026);
    expect(refused.status).toBe(409);
    expect(refused.json.error).toMatch(/^The 2026 season has photos or videos/);
    expect((await replace(2025)).status).toBe(201);

    await expect(
      h.db.prepare("DELETE FROM sessions WHERE id = ?1").bind(sessionId).run(),
    ).rejects.toThrow(/FOREIGN KEY constraint failed/);
  });
});

describe("daily cleanup", () => {
  it("drops abandoned uploads and empties week-old trash", async () => {
    const { sessionId } = await newSession();
    const abandoned = await startUpload(sessionId, { contentType: "image/jpeg", bytes: 5000 });
    await h.db
      .prepare("UPDATE session_media SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ?1")
      .bind(abandoned.json.media.id)
      .run();
    const fresh = await startUpload(sessionId, { contentType: "image/jpeg", bytes: 5000 });
    const old = await readyPhoto(sessionId);
    await h.call(`/api/admin/media/${old.id}`, { method: "DELETE", as: MANAGER });
    fake.ageObject(`trash/${fileName(old)}`, 8 * 24 * 3600);
    // An upload storage still has but the database never heard of (say the Worker failed
    // between starting it and saving its id).
    const s3 = s3Client({ bucketUrl: BUCKET_URL, region: "us-east-1", ...KEY }, fake.fetch);
    await s3.createMultipartUpload("files/orphan.jpg", { contentType: "image/jpeg" });
    fake.ageUploads(2 * 24 * 3600, "files/orphan.jpg");

    const summary = await cleanUpMedia(h.env, fake.fetch);
    expect(summary).toMatchObject({ abandonedUploads: 1, trashPurged: 1, partialsPurged: 1 });
    expect(fake.has(`trash/${fileName(old)}`)).toBe(false);
    const left = (await s3.listMultipartUploads()).map((u) => u.key);
    expect(left).toContain(`files/${fileName(fresh.json.media)}`);
    expect(left).not.toContain(`files/${fileName(abandoned.json.media)}`);
    expect(left).not.toContain("files/orphan.jpg");
    const ids = (await h.call(`/api/admin/sessions/${sessionId}/media`, { as: MANAGER })).json.map(
      (m: { id: string }) => m.id,
    );
    expect(ids).toEqual([fresh.json.media.id]);
    const trash = await h.call("/api/admin/media/trash", { as: ADMIN });
    expect(trash.json.map((t: { name: string }) => t.name)).not.toContain(fileName(old));
  });

  it("does nothing while uploads aren't set up", async () => {
    expect(await cleanUpMedia({ ...h.env, ...OFF })).toEqual({ skipped: true });
  });
});
