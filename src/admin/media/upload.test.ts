import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminMedia, MediaUpload } from "../../../shared/schema";
import { adminApi } from "../api";
import type { PreparedFile } from "./prepare";
import { putPart } from "./transport";
import { UploadError, uploadMedia, uploadTiming } from "./upload";

vi.mock("./transport", () => ({ putPart: vi.fn() }));

const file: PreparedFile = {
  kind: "photo",
  contentType: "image/jpeg",
  blob: new Blob([new Uint8Array(10)]),
  width: 4,
  height: 3,
  durationSeconds: null,
  takenAt: "2026-12-08T23:41:05-08:00",
};
/** Links for the given parts of the 10-byte file, sent in 4-byte parts (4 + 4 + 2). */
const ticket = (parts = [1, 2, 3], link = "a"): MediaUpload => ({
  bytes: 10,
  partBytes: 4,
  parts: parts.map((number) => ({ number, url: `https://storage.example/${link}/${number}` })),
  expiresAt: "2026-12-09T00:00:00.000Z",
});
const media = { id: "m".repeat(22), status: "ready" } as AdminMedia;

const put = vi.mocked(putPart);
/** Storage as the tests imagine it: the parts it has so far. */
let stored: Set<number>;
const accept = async ({ url }: { url: string }) => {
  stored.add(Number(url.split("/").at(-1)));
  return { status: 200, text: "" };
};
const sent = () =>
  put.mock.calls.map(([c]) => [c.url.replace("https://storage.example/", ""), c.body.size]);

beforeEach(() => {
  stored = new Set();
  uploadTiming.retryDelaysMs = [0, 0, 0];
  vi.spyOn(adminApi, "createMedia").mockResolvedValue({ media, upload: ticket() });
  vi.spyOn(adminApi, "renewUpload").mockImplementation(async () =>
    ticket(
      [1, 2, 3].filter((n) => !stored.has(n)),
      "b",
    ),
  );
  vi.spyOn(adminApi, "completeMedia").mockResolvedValue(media);
  put.mockImplementation(accept);
});
afterEach(() => vi.restoreAllMocks());

describe("uploadMedia", () => {
  it("saves the item, sends the file in parts, then completes it", async () => {
    const progress: number[] = [];
    const created = vi.fn();
    const result = await uploadMedia({
      sessionId: 7,
      file,
      onCreated: created,
      onProgress: (n) => progress.push(n),
    });
    expect(result).toBe(media);
    expect(adminApi.createMedia).toHaveBeenCalledWith(7, {
      contentType: "image/jpeg",
      bytes: 10,
      width: 4,
      height: 3,
      durationSeconds: null,
      takenAt: "2026-12-08T23:41:05-08:00",
    });
    expect(created).toHaveBeenCalledWith(media.id);
    expect(sent()).toEqual([
      ["a/1", 4],
      ["a/2", 4],
      ["a/3", 2],
    ]);
    expect(progress).toEqual([0, 4, 8, 10]);
    expect(adminApi.completeMedia).toHaveBeenCalledWith(media.id);
  });

  it("sends a part again after a dropped connection", async () => {
    put.mockImplementationOnce(accept).mockRejectedValueOnce(new TypeError("Network error"));
    await uploadMedia({ sessionId: 7, file });
    expect(sent().map(([url]) => url)).toEqual(["a/1", "a/2", "a/2", "a/3"]);
  });

  it("waits out a storage hiccup (5xx) the same way", async () => {
    put.mockResolvedValueOnce({ status: 503, text: "<Error><Code>SlowDown</Code></Error>" });
    await uploadMedia({ sessionId: 7, file });
    expect(sent().map(([url]) => url)).toEqual(["a/1", "a/1", "a/2", "a/3"]);
  });

  it("gets fresh links for the missing parts when the old ones have expired", async () => {
    put
      .mockImplementationOnce(accept)
      .mockResolvedValueOnce({ status: 403, text: "<Error><Code>AccessDenied</Code></Error>" });
    await uploadMedia({ sessionId: 7, file });
    expect(adminApi.renewUpload).toHaveBeenCalledWith(media.id);
    expect(sent().map(([url]) => url)).toEqual(["a/1", "a/2", "b/2", "b/3"]);
  });

  it("resumes an item saved earlier, sending only the parts storage doesn't have", async () => {
    stored = new Set([1, 2]);
    const progress: number[] = [];
    await uploadMedia({
      sessionId: 7,
      file,
      mediaId: media.id,
      onProgress: (n) => progress.push(n),
    });
    expect(adminApi.createMedia).not.toHaveBeenCalled();
    expect(sent()).toEqual([["b/3", 2]]);
    expect(progress[0]).toBe(8);
    expect(adminApi.completeMedia).toHaveBeenCalledWith(media.id);
  });

  it("just completes an item whose parts all arrived", async () => {
    stored = new Set([1, 2, 3]);
    await uploadMedia({ sessionId: 7, file, mediaId: media.id });
    expect(put).not.toHaveBeenCalled();
    expect(adminApi.completeMedia).toHaveBeenCalledWith(media.id);
  });

  it("gives up with a plain message when the connection keeps failing", async () => {
    put.mockRejectedValue(new TypeError("Network error"));
    await expect(uploadMedia({ sessionId: 7, file })).rejects.toThrow(
      new UploadError("Lost the connection while uploading. Try again when it's better."),
    );
    expect(put).toHaveBeenCalledTimes(4); // the first try and three retries
    expect(adminApi.completeMedia).not.toHaveBeenCalled();
  });

  it("stops asking for fresh links when storage keeps refusing them", async () => {
    put.mockResolvedValue({
      status: 403,
      text: "<Error><Code>SignatureDoesNotMatch</Code></Error>",
    });
    await expect(uploadMedia({ sessionId: 7, file })).rejects.toThrow(
      "The storage refused the upload (error 403, SignatureDoesNotMatch). Try again.",
    );
    expect(adminApi.renewUpload).toHaveBeenCalledTimes(2);
  });
});
