// Uploads one prepared photo or video for a session:
//   1. the API saves a pending item and hands out a ticket (or, to resume, a fresh ticket);
//   2. the file goes straight to the media host in pieces. A piece that fails is retried a
//      few times, each time asking the media host where to carry on from;
//   3. the API confirms the whole file arrived and marks the item ready.
import type { AdminMedia, MediaUpload } from "../../../shared/schema";
import { adminApi } from "../api";
import type { PreparedFile } from "./prepare";
import { type ChunkResult, sendChunk, uploadStatus } from "./transport";

/** Waits before each retry of a failed piece (tests shorten them). */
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
  await sendAll(file.blob, ticket, () => adminApi.renewUpload(mediaIdNow), {
    resume: Boolean(mediaId),
    onProgress,
    signal,
  });
  return adminApi.completeMedia(id);
}

async function sendAll(
  blob: Blob,
  firstTicket: MediaUpload,
  renew: () => Promise<MediaUpload>,
  {
    resume,
    onProgress,
    signal,
  }: { resume: boolean; onProgress?: (sent: number) => void; signal?: AbortSignal },
) {
  let ticket = firstTicket;
  let offset = 0;
  let failures = 0;
  let renewals = 0;
  let conflicts = 0;

  if (resume) {
    const state = await uploadStatus(ticket.url, ticket.token);
    if (state.body.complete) return onProgress?.(blob.size);
    offset = state.body.received ?? 0;
  }

  for (;;) {
    signal?.throwIfAborted();
    onProgress?.(offset);
    let result: ChunkResult;
    try {
      result = await sendChunk({
        url: ticket.url,
        token: ticket.token,
        offset,
        body: blob.slice(offset, offset + ticket.chunkBytes),
        onProgress: (loaded) => onProgress?.(offset + loaded),
        signal,
      });
    } catch (error) {
      if (!(error instanceof TypeError)) throw error; // aborted
      const delay = uploadTiming.retryDelaysMs[failures++];
      if (delay === undefined) {
        throw new UploadError("Lost the connection while uploading. Try again when it's better.");
      }
      await wait(delay);
      try {
        const state = await uploadStatus(ticket.url, ticket.token);
        if (typeof state.body.received === "number") offset = state.body.received;
      } catch {
        // still offline: the next attempt finds out
      }
      continue;
    }

    const { status, body } = result;
    if ((status === 200 || status === 409) && body.complete) {
      onProgress?.(blob.size);
      return;
    }
    if ((status === 200 || status === 409) && typeof body.received === "number") {
      if (status === 200) {
        failures = 0;
        conflicts = 0;
      } else if (++conflicts > 5) {
        throw new UploadError("The upload got out of step. Try again.");
      }
      offset = body.received;
      if (offset >= blob.size) throw new UploadError("The upload didn't finish. Try again.");
      continue;
    }
    if (status === 401 && renewals++ < 2) {
      ticket = await renew(); // the ticket ran out (they last hours): get a fresh one
      continue;
    }
    throw new UploadError(
      status === 415
        ? "The storage didn't accept this file as a photo or video."
        : (body.error ?? `The upload failed (error ${status}). Try again.`),
    );
  }
}
