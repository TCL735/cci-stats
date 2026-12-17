// Talks to the media host (media-host/, on DreamHost at https://media.cci.vegas), where the
// photo and video files live:
//   - signs upload tickets that let a browser send one file straight there, and
//   - asks it, server to server, to check, trash, restore and clean up files.
import { HTTPException } from "hono/http-exception";
import { MEDIA_CHUNK_BYTES } from "../../shared/schema";
import { signToken } from "./token";

/** How long a browser has to finish (or resume) one upload. */
const UPLOAD_TICKET_SECONDS = 6 * 60 * 60;
/** Server-to-server requests are used at once. */
const ADMIN_TOKEN_SECONDS = 60;
const REQUEST_TIMEOUT_MS = 20_000;

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface TrashItem {
  name: string;
  /** Saved next to the file in the trash, so it can be restored with its details. */
  meta: Record<string, unknown>;
}

export interface TrashedFile {
  name: string;
  bytes: number;
  trashedAt: string;
  meta: Record<string, unknown> | null;
}

/** The media host couldn't be reached or refused a request it should have accepted. */
export class MediaHostError extends HTTPException {
  constructor(detail: string) {
    super(502, {
      message: "Couldn't reach the photo and video storage. Try again.",
      cause: detail,
    });
  }
}

export interface MediaHost {
  fileUrl(name: string): string;
  uploadTicket(
    name: string,
    bytes: number,
  ): Promise<{ url: string; token: string; bytes: number; chunkBytes: number; expiresAt: string }>;
  stat(names: string[]): Promise<Record<string, { bytes: number } | null>>;
  trash(items: TrashItem[]): Promise<{ trashed: string[]; missing: string[] }>;
  listTrash(): Promise<TrashedFile[]>;
  /** Moves a file back out of the trash; returns the details saved when it was trashed. */
  restore(name: string): Promise<Record<string, unknown> | null>;
  purge(limits: {
    trashSeconds: number;
    partialSeconds: number;
  }): Promise<{ trashPurged: number; partialsPurged: number }>;
}

const now = () => Math.floor(Date.now() / 1000);

/**
 * The media host for this environment, or null when uploads aren't set up (no MEDIA_ORIGIN
 * or no MEDIA_SIGNING_KEY). Callers turn null into a 503 (see requireMediaHost).
 */
export function mediaHost(
  env: Pick<Env, "MEDIA_ORIGIN" | "MEDIA_SIGNING_KEY">,
  fetcher: Fetcher = (input, init) => fetch(input, init),
): MediaHost | null {
  const origin = env.MEDIA_ORIGIN?.trim().replace(/\/+$/, "");
  const privateKey = env.MEDIA_SIGNING_KEY?.trim();
  if (!origin || !privateKey) return null;

  async function admin<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
    const token = await signToken(privateKey as string, {
      act: "admin",
      op,
      ...args,
      exp: now() + ADMIN_TOKEN_SECONDS,
    });
    let response: Response;
    try {
      response = await fetcher(`${origin}/admin.php`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: token,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new MediaHostError(`${op}: ${String(err)}`);
    }
    const text = await response.text();
    if (!response.ok) {
      if (response.status === 404 || response.status === 409) {
        throw new HTTPException(response.status, { message: errorText(text) });
      }
      throw new MediaHostError(`${op}: HTTP ${response.status} ${text.slice(0, 200)}`);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new MediaHostError(`${op}: response is not JSON`);
    }
  }

  return {
    fileUrl: (name) => `${origin}/files/${name}`,

    async uploadTicket(name, bytes) {
      const exp = now() + UPLOAD_TICKET_SECONDS;
      return {
        url: `${origin}/upload.php`,
        token: await signToken(privateKey, { act: "upload", name, bytes, exp }),
        bytes,
        chunkBytes: MEDIA_CHUNK_BYTES,
        expiresAt: new Date(exp * 1000).toISOString(),
      };
    },

    async stat(names) {
      return (await admin<{ files: Record<string, { bytes: number } | null> }>("stat", { names }))
        .files;
    },
    trash: (items) => admin("trash", { items }),
    async listTrash() {
      return (await admin<{ items: TrashedFile[] }>("list-trash")).items;
    },
    async restore(name) {
      return (await admin<{ meta: Record<string, unknown> | null }>("restore", { name })).meta;
    },
    purge: (limits) => admin("purge", limits),
  };
}

function errorText(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    if (typeof parsed.error === "string") return parsed.error;
  } catch {
    // not JSON; fall through
  }
  return "The photo and video storage refused the request";
}
