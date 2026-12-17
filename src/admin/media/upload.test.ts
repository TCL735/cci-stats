import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminMedia, MediaUpload } from "../../../shared/schema";
import { adminApi } from "../api";
import type { PreparedFile } from "./prepare";
import { sendChunk, uploadStatus } from "./transport";
import { UploadError, uploadMedia, uploadTiming } from "./upload";

vi.mock("./transport", () => ({ sendChunk: vi.fn(), uploadStatus: vi.fn() }));

const file: PreparedFile = {
  kind: "photo",
  contentType: "image/jpeg",
  blob: new Blob([new Uint8Array(10)]),
  width: 4,
  height: 3,
  durationSeconds: null,
  takenAt: "2026-12-08T23:41:05-08:00",
};
const ticket = (token = "t1"): MediaUpload => ({
  url: "https://media.example/upload.php",
  token,
  bytes: 10,
  chunkBytes: 4,
  expiresAt: "2026-12-09T00:00:00.000Z",
});
const media = { id: "m".repeat(22), status: "ready" } as AdminMedia;

const send = vi.mocked(sendChunk);
const status = vi.mocked(uploadStatus);
/** The media host as the tests imagine it: it has `received` bytes so far. */
let received = 0;
const accept = async ({ offset, body }: { offset: number; body: Blob }) => {
  if (offset !== received) return { status: 409, body: { received, complete: false } };
  received += body.size;
  return { status: 200, body: { received, complete: received === 10 } };
};

beforeEach(() => {
  received = 0;
  uploadTiming.retryDelaysMs = [0, 0, 0];
  vi.spyOn(adminApi, "createMedia").mockResolvedValue({ media, upload: ticket() });
  vi.spyOn(adminApi, "renewUpload").mockResolvedValue(ticket("t2"));
  vi.spyOn(adminApi, "completeMedia").mockResolvedValue(media);
  send.mockImplementation(accept);
  status.mockImplementation(async () => ({ status: 200, body: { received, complete: false } }));
});
afterEach(() => vi.restoreAllMocks());

describe("uploadMedia", () => {
  it("saves the item, sends the file in pieces, then completes it", async () => {
    const progress: number[] = [];
    const created = vi.fn();
    const result = await uploadMedia({
      sessionId: 7,
      file,
      onCreated: created,
      onProgress: (sent) => progress.push(sent),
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
    expect(send.mock.calls.map(([c]) => [c.offset, c.body.size, c.token])).toEqual([
      [0, 4, "t1"],
      [4, 4, "t1"],
      [8, 2, "t1"],
    ]);
    expect(progress.at(-1)).toBe(10);
    expect(adminApi.completeMedia).toHaveBeenCalledWith(media.id);
  });

  it("carries on from where the media host says after a dropped connection", async () => {
    send.mockImplementationOnce(accept).mockImplementationOnce(async ({ body }) => {
      received += body.size; // the piece arrived, but the reply was lost
      throw new TypeError("Network error");
    });
    await uploadMedia({ sessionId: 7, file });
    expect(send.mock.calls.map(([c]) => c.offset)).toEqual([0, 4, 8]);
    expect(status).toHaveBeenCalledTimes(1);
  });

  it("follows the media host when it reports a different offset", async () => {
    received = 4; // say an earlier attempt got this far
    await uploadMedia({ sessionId: 7, file });
    expect(send.mock.calls.map(([c]) => c.offset)).toEqual([0, 4, 8]);
  });

  it("gets a fresh ticket when the old one has expired", async () => {
    send.mockImplementationOnce(async () => ({ status: 401, body: { error: "Token expired" } }));
    await uploadMedia({ sessionId: 7, file });
    expect(adminApi.renewUpload).toHaveBeenCalledWith(media.id);
    expect(send.mock.calls.map(([c]) => c.token)).toEqual(["t1", "t2", "t2", "t2"]);
  });

  it("resumes an item saved earlier, from what already arrived", async () => {
    received = 8;
    await uploadMedia({ sessionId: 7, file, mediaId: media.id });
    expect(adminApi.createMedia).not.toHaveBeenCalled();
    expect(adminApi.renewUpload).toHaveBeenCalledWith(media.id);
    expect(send.mock.calls.map(([c]) => c.offset)).toEqual([8]);
  });

  it("gives up with a plain message when the connection keeps failing", async () => {
    send.mockRejectedValue(new TypeError("Network error"));
    await expect(uploadMedia({ sessionId: 7, file })).rejects.toThrow(
      new UploadError("Lost the connection while uploading. Try again when it's better."),
    );
    expect(send).toHaveBeenCalledTimes(4); // the first try and three retries
    expect(adminApi.completeMedia).not.toHaveBeenCalled();
  });

  it("explains a file the media host refused", async () => {
    send.mockResolvedValue({ status: 415, body: { error: "Not a valid photo or video" } });
    await expect(uploadMedia({ sessionId: 7, file })).rejects.toThrow(
      "The storage didn't accept this file as a photo or video.",
    );
  });
});
