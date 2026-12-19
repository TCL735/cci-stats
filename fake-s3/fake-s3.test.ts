// The stand-in must refuse what real S3 refuses, or the tests that use it prove little.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { publicReadPolicy, s3Client } from "../worker/media/s3.ts";
import { createFakeS3 } from "./fake-s3.ts";

const dir = mkdtempSync(join(tmpdir(), "cci-fake-s3-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const KEY = { accessKeyId: "k", secretAccessKey: "s" };
const fake = createFakeS3({
  dir,
  bucket: "b",
  ...KEY,
  allowedOrigins: ["https://cci.vegas"],
  minPartBytes: 10,
  policy: publicReadPolicy("b", "files/"),
});
const bucketUrl = "http://storage.test/b";
const s3 = s3Client({ bucketUrl, region: "us-east-1", ...KEY }, fake.fetch);
const visit = (url: string, init?: RequestInit) => fake.fetch(new Request(url, init));
const jpeg = { contentType: "image/jpeg" };

describe("the S3 stand-in", () => {
  it("refuses requests signed with the wrong key", async () => {
    const wrong = s3Client(
      { bucketUrl, region: "us-east-1", accessKeyId: "k", secretAccessKey: "x" },
      fake.fetch,
    );
    await expect(wrong.listObjects("")).rejects.toMatchObject({
      status: 403,
      code: "SignatureDoesNotMatch",
    });
    expect((await visit(`${bucketUrl}/?list-type=2`)).status).toBe(403);
  });

  it("honors a signed link only for what it was signed for, and only until it expires", async () => {
    const uploadId = await s3.createMultipartUpload("files/a.jpg", jpeg);
    const link = await s3.presign("PUT", "files/a.jpg", { partNumber: "1", uploadId }, 60);
    expect((await visit(link, { method: "PUT", body: "hello" })).status).toBe(200);
    expect(
      (await visit(link.replace("partNumber=1", "partNumber=2"), { method: "PUT", body: "x" }))
        .status,
    ).toBe(403);
    expect((await visit(link, { method: "DELETE" })).status).toBe(403);
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    try {
      const expired = await visit(link, { method: "PUT", body: "hello" });
      expect(expired.status).toBe(403);
      expect(await expired.text()).toContain("Request has expired");
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts parts together, refusing small parts but the last, and serves public files", async () => {
    const uploadId = await s3.createMultipartUpload("files/b.jpg", jpeg);
    for (const [n, body] of [
      [1, "0123456789"],
      [2, "abc"],
    ] as const) {
      const link = await s3.presign("PUT", "files/b.jpg", { partNumber: String(n), uploadId }, 60);
      expect((await visit(link, { method: "PUT", body })).status).toBe(200);
    }
    const parts = (await s3.listParts("files/b.jpg", uploadId)) ?? [];
    expect(parts.map((p) => [p.partNumber, p.size])).toEqual([
      [1, 10],
      [2, 3],
    ]);
    await expect(
      s3.completeMultipartUpload("files/b.jpg", uploadId, [...parts].reverse()),
    ).rejects.toThrow();
    await s3.completeMultipartUpload("files/b.jpg", uploadId, parts);
    expect(await s3.listParts("files/b.jpg", uploadId)).toBeNull();
    const served = await visit(`${bucketUrl}/files/b.jpg`);
    expect(await served.text()).toBe("0123456789abc");
    const range = await visit(`${bucketUrl}/files/b.jpg`, { headers: { range: "bytes=0-2" } });
    expect([range.status, await range.text()]).toEqual([206, "012"]);

    const small = await s3.createMultipartUpload("files/c.jpg", jpeg);
    for (const n of [1, 2]) {
      const link = await s3.presign(
        "PUT",
        "files/c.jpg",
        { partNumber: String(n), uploadId: small },
        60,
      );
      await visit(link, { method: "PUT", body: "tiny" });
    }
    await expect(
      s3.completeMultipartUpload(
        "files/c.jpg",
        small,
        (await s3.listParts("files/c.jpg", small)) ?? [],
      ),
    ).rejects.toMatchObject({ code: "EntityTooSmall" });
  });

  it("keeps private copies private", async () => {
    expect(
      await s3.copyObject("files/b.jpg", "trash/b.jpg", {
        contentType: "image/jpeg",
        meta: { note: "x" },
      }),
    ).toBe(true);
    expect((await visit(`${bucketUrl}/trash/b.jpg`)).status).toBe(403);
    expect((await s3.headObject("trash/b.jpg"))?.meta).toEqual({ note: "x" });
    expect(await s3.copyObject("files/nope.jpg", "trash/nope.jpg", jpeg)).toBe(false);
  });

  it("serves a presigned viewing link, and with a bucket policy, public reads", async () => {
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    const view = await s3.presign("GET", "other/x.jpg", {}, 7 * 24 * 3600, day);
    expect((await visit(`${bucketUrl}/files/b.jpg`)).status).toBe(200);
    expect((await visit(`${bucketUrl}/files/missing.jpg`)).status).toBe(403);
    const signed = await s3.presign("PUT", "other/x.jpg", {}, 60);
    expect((await visit(signed, { method: "PUT", body: "x" })).status).toBe(200);
    expect((await visit(`${bucketUrl}/other/x.jpg`)).status).toBe(403);
    expect(await (await visit(view)).text()).toBe("x");
  });

  it("refuses canned ACLs other than private, as DreamObjects does", async () => {
    const signed = await s3.presign("PUT", "files/acl.jpg", {}, 60);
    const refused = await visit(signed, {
      method: "PUT",
      headers: { "x-amz-acl": "public-read" },
      body: "x",
    });
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("Unsupported value for canned acl 'public-read'");
  });

  it("answers browsers' CORS checks for allowed origins only", async () => {
    const ask = (origin: string) =>
      visit(`${bucketUrl}/files/a.jpg`, {
        method: "OPTIONS",
        headers: { origin, "access-control-request-method": "PUT" },
      });
    expect((await ask("https://cci.vegas")).headers.get("access-control-allow-origin")).toBe(
      "https://cci.vegas",
    );
    expect((await ask("https://elsewhere.example")).status).toBe(403);
  });
});
