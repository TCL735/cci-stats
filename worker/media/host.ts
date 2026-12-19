// Where the photo and video files live: a bucket in S3-compatible object storage
// (DreamObjects, on DreamHost). The Worker holds the storage key; browsers never see it.
//   files/<name>  the finished files;
//   trash/<name>  deleted files, kept 7 days so a delete can be undone.
// Everything in the bucket is private (DreamObjects can't make files public). Pages show a
// file through a presigned viewing link the Worker hands out (see fileUrls), valid for a week.
// A browser uploads a file itself, straight to the bucket, as a multipart upload: the API
// starts the upload and hands out a signed link for each part (see uploadTicket).
import { HTTPException } from "hono/http-exception";
import { MEDIA_PART_BYTES, type MediaUpload } from "../../shared/schema";
import { type Fetcher, type ObjectHeaders, type S3Config, S3Error, s3Client } from "./s3";

export type { Fetcher } from "./s3";

/** How long a browser has to finish (or resume) one upload with the links it was given. */
const UPLOAD_TICKET_SECONDS = 6 * 60 * 60;
/**
 * Viewing links are signed as of the start of the current UTC day and last 7 days (the most
 * S3 signatures allow), so a link is the same all day (browsers cache the file) and has at
 * least 6 days left whenever it's handed out. Public responses are cached per day to match
 * (see cache.ts).
 */
const VIEW_LINK_SECONDS = 7 * 24 * 60 * 60;
/** A finished file's name and contents never change, so it can be cached for good. */
const FILE_CACHE_CONTROL = "public, max-age=31536000, immutable";
/** The metadata on a trashed file that holds the details needed to restore it. */
const TRASH_META = "cci-trash";
/**
 * The free Workers plan allows 50 outgoing requests per run, and each file is one or two.
 * Whatever is left over waits for the next night (cleanup) or shows the newest (trash list).
 */
const MAX_FILES_PER_RUN = 30;

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

export interface TrashItem {
  name: string;
  /** Saved with the file in the trash, so it can be restored with its details. */
  meta: Record<string, unknown>;
  /** Set while the file is still uploading: that upload is cancelled. */
  uploadId?: string | null;
}

export interface TrashedFile {
  name: string;
  bytes: number;
  trashedAt: string;
  meta: Record<string, unknown> | null;
}

/** done: the whole file is stored. incomplete: parts are missing. rejected: it isn't usable. */
export type FinishResult = "done" | "incomplete" | "rejected";

/** Storage couldn't be reached or refused a request it should have accepted. */
export class MediaHostError extends HTTPException {
  constructor(detail: string) {
    super(502, {
      message: "Couldn't reach the photo and video storage. Try again.",
      cause: detail,
    });
  }
}

export interface MediaHost {
  /** Viewing links for these files; the result looks a link up by file name. */
  fileUrls(names: string[]): Promise<(name: string) => string>;
  /** Starts the multipart upload for a new file; returns its upload id. */
  startUpload(name: string): Promise<string>;
  /**
   * Signed links for the parts storage doesn't have yet. `fresh` skips asking storage which
   * parts it has (a brand-new upload has none).
   */
  uploadTicket(
    name: string,
    uploadId: string | null,
    bytes: number,
    options?: { fresh?: boolean },
  ): Promise<MediaUpload>;
  /** Joins the parts into the finished file, then checks it's the right size and kind. */
  finishUpload(name: string, uploadId: string | null, bytes: number): Promise<FinishResult>;
  /** Deletes a file for good, and cancels its upload if it was still uploading. */
  discard(name: string, uploadId: string | null): Promise<void>;
  trash(items: TrashItem[]): Promise<void>;
  listTrash(): Promise<TrashedFile[]>;
  /** Moves a file back out of the trash; returns the details saved when it was trashed. */
  restore(name: string): Promise<Record<string, unknown> | null>;
  purge(limits: {
    trashSeconds: number;
    partialSeconds: number;
  }): Promise<{ trashPurged: number; partialsPurged: number }>;
}

/** The parts a file of `bytes` is sent in: all MEDIA_PART_BYTES except the last. */
export function partPlan(bytes: number): { number: number; size: number }[] {
  const count = Math.max(1, Math.ceil(bytes / MEDIA_PART_BYTES));
  return Array.from({ length: count }, (_, i) => ({
    number: i + 1,
    size: i < count - 1 ? MEDIA_PART_BYTES : bytes - MEDIA_PART_BYTES * (count - 1),
  }));
}

/** Whether a file starts the way a JPEG, MP4 or QuickTime file does. */
export function looksLike(ext: string, head: Uint8Array): boolean {
  if (ext === "jpg") return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const box = String.fromCharCode(...head.subarray(4, 8));
  if (ext === "mp4") return box === "ftyp";
  if (ext === "mov") return ["ftyp", "moov", "mdat", "wide", "free", "skip", "pnot"].includes(box);
  return false;
}

const fileKey = (name: string) => `files/${name}`;
const trashKey = (name: string) => `trash/${name}`;
const extOf = (name: string) => name.slice(name.lastIndexOf(".") + 1);

function publicFile(name: string): ObjectHeaders {
  return {
    contentType: CONTENT_TYPES[extOf(name)] ?? "application/octet-stream",
    cacheControl: FILE_CACHE_CONTROL,
  };
}

function encodeMeta(meta: Record<string, unknown>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(meta));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeMeta(value: string | undefined): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    const parsed = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))),
    ) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The storage settings. The key is a pair of optional secrets (wrangler.jsonc can only list
 * required ones, and the site must deploy before storage is set up), so it's typed here.
 */
export interface MediaEnv {
  MEDIA_BUCKET_URL?: string;
  MEDIA_S3_REGION?: string;
  MEDIA_S3_ACCESS_KEY_ID?: string;
  MEDIA_S3_SECRET_ACCESS_KEY?: string;
}

/**
 * The bucket and key, or null when uploads aren't set up. The key can also be given in the
 * bucket URL (http://<id>:<secret>@localhost:8790/cci-media): local dev only loads the
 * secrets wrangler.jsonc lists as required, which these aren't, so .dev.vars does that for
 * the stand-in's key. Never put a real key there; production uses the secrets.
 */
export function mediaConfig(env: MediaEnv): S3Config | null {
  const raw = env.MEDIA_BUCKET_URL?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const accessKeyId = env.MEDIA_S3_ACCESS_KEY_ID?.trim() || decodeURIComponent(url.username);
  const secretAccessKey =
    env.MEDIA_S3_SECRET_ACCESS_KEY?.trim() || decodeURIComponent(url.password);
  if (!accessKeyId || !secretAccessKey) return null;
  url.username = "";
  url.password = "";
  return {
    bucketUrl: url.toString().replace(/\/+$/, ""),
    region: env.MEDIA_S3_REGION?.trim() || "us-east-1",
    accessKeyId,
    secretAccessKey,
  };
}

/** Whether uploads are set up: a bucket and a key to use it. */
export function mediaConfigured(env: MediaEnv): boolean {
  return mediaConfig(env) !== null;
}

/**
 * The photo and video storage for this environment, or null when uploads aren't set up (see
 * mediaConfig). Callers turn null into a 503 (see requireMediaHost).
 */
export function mediaHost(env: MediaEnv, fetcher?: Fetcher): MediaHost | null {
  const config = mediaConfig(env);
  if (!config) return null;
  const s3 = s3Client(config, fetcher);

  async function moveToTrash(name: string, meta: Record<string, unknown>) {
    const copied = await s3.copyObject(fileKey(name), trashKey(name), {
      contentType: CONTENT_TYPES[extOf(name)] ?? "application/octet-stream",
      meta: { [TRASH_META]: encodeMeta(meta) },
    });
    if (copied) await s3.deleteObject(fileKey(name));
  }

  const host: MediaHost = {
    async fileUrls(names) {
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const links = new Map(
        await Promise.all(
          [...new Set(names)].map(
            async (name) =>
              [name, await s3.presign("GET", fileKey(name), {}, VIEW_LINK_SECONDS, today)] as const,
          ),
        ),
      );
      return (name) => links.get(name) ?? "";
    },

    startUpload: (name) => s3.createMultipartUpload(fileKey(name), publicFile(name)),

    async uploadTicket(name, uploadId, bytes, { fresh = false } = {}) {
      const plan = partPlan(bytes);
      const have = new Set<number>();
      if (!fresh) {
        const parts = uploadId ? await s3.listParts(fileKey(name), uploadId) : null;
        if (parts === null) {
          // The upload is over: either the file was put together already (nothing left to
          // send; completing it marks it ready) or the upload was cancelled.
          if (!(await s3.headObject(fileKey(name)))) {
            throw new HTTPException(409, {
              message: "This upload ran out of time. Remove it and add the file again.",
            });
          }
          plan.length = 0;
        } else {
          for (const part of parts) {
            if (plan[part.partNumber - 1]?.size === part.size) have.add(part.partNumber);
          }
        }
      }
      const parts = await Promise.all(
        plan
          .filter((part) => !have.has(part.number))
          .map(async (part) => ({
            number: part.number,
            url: await s3.presign(
              "PUT",
              fileKey(name),
              { partNumber: String(part.number), uploadId: uploadId ?? "" },
              UPLOAD_TICKET_SECONDS,
            ),
          })),
      );
      return {
        bytes,
        partBytes: MEDIA_PART_BYTES,
        parts,
        expiresAt: new Date(Date.now() + UPLOAD_TICKET_SECONDS * 1000).toISOString(),
      };
    },

    async finishUpload(name, uploadId, bytes) {
      const key = fileKey(name);
      let stored = await s3.headObject(key);
      if (!stored) {
        const parts = uploadId ? await s3.listParts(key, uploadId) : null;
        if (!parts) return "incomplete";
        const byNumber = new Map(parts.map((part) => [part.partNumber, part]));
        const chosen = partPlan(bytes).map((want) => {
          const part = byNumber.get(want.number);
          return part?.size === want.size ? part : null;
        });
        if (chosen.some((part) => part === null)) return "incomplete";
        await s3.completeMultipartUpload(
          key,
          uploadId as string,
          chosen as NonNullable<(typeof chosen)[number]>[],
        );
        stored = await s3.headObject(key);
      }
      if (stored?.size !== bytes || !looksLike(extOf(name), await s3.readStart(key, 12))) {
        return "rejected";
      }
      return "done";
    },

    async discard(name, uploadId) {
      if (uploadId) await s3.abortMultipartUpload(fileKey(name), uploadId);
      await s3.deleteObject(fileKey(name));
    },

    async trash(items) {
      await Promise.all(
        items.map(async (item) => {
          if (item.uploadId) await s3.abortMultipartUpload(fileKey(item.name), item.uploadId);
          await moveToTrash(item.name, item.meta);
        }),
      );
    },

    async listTrash() {
      const objects = (await s3.listObjects("trash/"))
        .sort((a, b) => b.lastModified.localeCompare(a.lastModified))
        .slice(0, MAX_FILES_PER_RUN);
      return Promise.all(
        objects.map(async (object) => {
          const info = await s3.headObject(object.key);
          return {
            name: object.key.slice("trash/".length),
            bytes: object.size,
            trashedAt: new Date(object.lastModified).toISOString(),
            meta: decodeMeta(info?.meta[TRASH_META]),
          };
        }),
      );
    },

    async restore(name) {
      const info = await s3.headObject(trashKey(name));
      if (!info) throw new HTTPException(404, { message: "That file isn't in the trash" });
      await s3.copyObject(trashKey(name), fileKey(name), publicFile(name));
      await s3.deleteObject(trashKey(name));
      return decodeMeta(info.meta[TRASH_META]);
    },

    async purge({ trashSeconds, partialSeconds }) {
      const now = Date.now();
      const oldTrash = (await s3.listObjects("trash/"))
        .filter((object) => now - Date.parse(object.lastModified) > trashSeconds * 1000)
        .slice(0, MAX_FILES_PER_RUN / 2);
      const oldUploads = (await s3.listMultipartUploads())
        .filter(
          (upload) =>
            upload.key.startsWith("files/") &&
            now - Date.parse(upload.initiated) > partialSeconds * 1000,
        )
        .slice(0, MAX_FILES_PER_RUN / 2);
      await Promise.all([
        ...oldTrash.map((object) => s3.deleteObject(object.key)),
        ...oldUploads.map((upload) => s3.abortMultipartUpload(upload.key, upload.uploadId)),
      ]);
      return { trashPurged: oldTrash.length, partialsPurged: oldUploads.length };
    },
  };

  // Storage trouble becomes a 502 with a plain message; the detail goes to the logs.
  const wrapped = {} as MediaHost;
  for (const [key, value] of Object.entries(host)) {
    (wrapped as unknown as Record<string, unknown>)[key] =
      typeof value === "function"
        ? async (...args: unknown[]) => {
            try {
              return await (value as (...a: unknown[]) => Promise<unknown>)(...args);
            } catch (err) {
              if (err instanceof S3Error) throw new MediaHostError(err.message);
              throw err;
            }
          }
        : value;
  }
  return wrapped;
}
