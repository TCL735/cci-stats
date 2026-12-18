// Uploads one prepared photo or video for a session:
//   1. the API saves a pending item, starts the upload in storage, and hands out a signed
//      link for each part (or, to resume, fresh links for the parts storage doesn't have);
//   2. each part goes straight to storage. A part that fails is retried a few times; links
//      that ran out are swapped for fresh ones;
//   3. the API puts the file together, checks it, and marks the item ready.
import type { AdminMedia, MediaUpload } from "../../../shared/schema";
import { adminApi } from "../api";
import type { PreparedFile } from "./prepare";
import { type PartResult, putPart } from "./transport";

/** Waits before each retry of a failed part (tests shorten them). */
export const uploadTiming = { retryDelaysMs: [1000, 3000, 8000] };

/** An upload that can't go on; the message says why, in plain words. */
export class UploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadError";
  }
}

export interface UploadOptions {
  sessionId: number;
  file: PreparedFile;
  /** Set to resume an item the API already knows about. */
  mediaId?: string;
  /** Called as soon as the API has saved the item, with its id. */
  onCreated?: (mediaId: string) => void;
  /** Bytes sent so far, out of the file's size. */
  onProgress?: (sent: number) => void;
  signal?: AbortSignal;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function uploadMedia({
  sessionId,
  file,
  mediaId,
  onCreated,
  onProgress,
  signal,
}: UploadOptions): Promise<AdminMedia> {
  let id = mediaId;
  let ticket: MediaUpload;
  if (id) {
    ticket = await adminApi.renewUpload(id);
  } else {
    const created = await adminApi.createMedia(sessionId, {
      contentType: file.contentType,
      bytes: file.blob.size,
      width: file.width,
      height: file.height,
      durationSeconds: file.durationSeconds,
      takenAt: file.takenAt,
    });
    id = created.media.id;
    ticket = created.upload;
    onCreated?.(id);
  }
  const mediaIdNow = id;
  await sendParts(file.blob, ticket, () => adminApi.renewUpload(mediaIdNow), {
    onProgress,
    signal,
  });
  return adminApi.completeMedia(id);
}

async function sendParts(
  blob: Blob,
  firstTicket: MediaUpload,
  renew: () => Promise<MediaUpload>,
  { onProgress, signal }: { onProgress?: (sent: number) => void; signal?: AbortSignal },
) {
  let ticket = firstTicket;
  let failures = 0;
  let renewals = 0;
  const range = (number: number) => {
    const start = (number - 1) * ticket.partBytes;
    return { start, end: Math.min(start + ticket.partBytes, blob.size) };
  };
  const sizeOf = (number: number) => range(number).end - range(number).start;
  let queue = [...ticket.parts];
  // What storage already has (resuming) counts as sent.
  let sent = blob.size - queue.reduce((sum, part) => sum + sizeOf(part.number), 0);

  while (queue.length > 0) {
    signal?.throwIfAborted();
    const part = queue[0] as MediaUpload["parts"][number];
    const { start, end } = range(part.number);
    onProgress?.(sent);
    let result: PartResult | null = null;
    try {
      result = await putPart({
        url: part.url,
        body: blob.slice(start, end),
        onProgress: (loaded) => onProgress?.(sent + loaded),
        signal,
      });
    } catch (error) {
      if (!(error instanceof TypeError)) throw error; // aborted
    }

    if (result && result.status >= 200 && result.status < 300) {
      queue.shift();
      sent += end - start;
      failures = 0;
      continue;
    }
    if (result?.status === 403 && renewals++ < 2) {
      // The links ran out (they last hours): get fresh ones for whatever is still missing.
      ticket = await renew();
      queue = [...ticket.parts];
      sent = blob.size - queue.reduce((sum, p) => sum + sizeOf(p.number), 0);
      continue;
    }
    if (result === null || result.status >= 500) {
      // The connection dropped, or storage had a hiccup: wait, then send the part again.
      const delay = uploadTiming.retryDelaysMs[failures++];
      if (delay === undefined) {
        throw new UploadError(
          result === null
            ? "Lost the connection while uploading. Try again when it's better."
            : `The storage isn't responding (error ${result.status}). Try again later.`,
        );
      }
      await wait(delay);
      continue;
    }
    throw new UploadError(
      `The storage refused the upload (error ${result.status}${storageCode(result.text)}). Try again.`,
    );
  }
  onProgress?.(blob.size);
}

/** S3 explains a refusal with a code (e.g. AccessDenied); worth showing for support. */
function storageCode(text: string): string {
  const code = /<Code>([^<]{1,64})<\/Code>/.exec(text)?.[1];
  return code ? `, ${code}` : "";
}
