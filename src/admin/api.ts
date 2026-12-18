// Typed client for the admin API (/api/admin/*). Responses are validated with the shared
// Zod schemas, like the public client in src/lib/api.ts.
//
// Signing in is Cloudflare Access's job, not ours. In production Access sits in front of
// /admin and /api/admin: once the browser has its sign-in cookie, our fetches just work.
// When that cookie expires, Access answers an API call with a redirect to its login page
// (on another domain), which fetch can't follow. We ask fetch not to follow redirects at
// all and treat one as "signed out"; the page then offers a full reload, which Access turns
// into a fresh sign-in that comes back to the same page.
import type { z } from "zod";
import {
  type AdminMedia,
  type AdminPersona,
  type AdminSession,
  adminMediaSchema,
  adminPersonaSchema,
  adminSessionSchema,
  adminSessionsResponseSchema,
  type HomeText,
  homeTextSchema,
  type ImportResponse,
  importResponseSchema,
  type MediaInput,
  type MediaUpload,
  type MeResponse,
  mediaCreatedResponseSchema,
  mediaListResponseSchema,
  mediaUploadSchema,
  meResponseSchema,
  type PersonaInput,
  type PersonaPatch,
  type SessionInput,
  type SessionPatch,
  type Venue,
  type VenueInput,
  type VenuePatch,
  venueSchema,
  venuesResponseSchema,
} from "../../shared/schema";

/** The Access sign-in is missing or has expired. */
export class SignedOutError extends Error {
  constructor() {
    super("You're signed out.");
    this.name = "SignedOutError";
  }
}

/** The API refused the request. `issues` points at the fields that were wrong, if any. */
export class AdminApiError extends Error {
  readonly status: number;
  readonly issues: { path: string; message: string }[];

  constructor(status: number, message: string, issues: { path: string; message: string }[] = []) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    this.issues = issues;
  }
}

/** A friendly sentence for any error an admin call can throw. */
export function errorMessage(error: unknown): string {
  if (error instanceof SignedOutError || error instanceof AdminApiError) return error.message;
  if (error instanceof TypeError) {
    return "Couldn't reach the server. Check your connection and try again.";
  }
  return "Something went wrong. Please try again.";
}

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

async function call(method: Method, path: string, body?: unknown, signal?: AbortSignal) {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`/api/admin${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
    redirect: "manual",
    signal,
  });

  // Access redirects to its login page (browsers report an "opaqueredirect" with status 0).
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    throw new SignedOutError();
  }
  if (response.status === 401) throw new SignedOutError();

  const isJson = (response.headers.get("content-type") ?? "").includes("application/json");
  if (!response.ok) {
    // Our API always answers in JSON. Anything else came from Access itself (e.g. its
    // "you don't have access" page), which means the sign-in isn't valid for this site.
    if (!isJson) {
      if (response.status === 403) throw new SignedOutError();
      throw new AdminApiError(response.status, `The server answered ${response.status}.`);
    }
    const data = (await response.json()) as { error?: string; issues?: AdminApiError["issues"] };
    throw new AdminApiError(response.status, data.error ?? "Request failed", data.issues ?? []);
  }
  return response.status === 204 ? null : await response.json();
}

async function get<S extends z.ZodType>(
  path: string,
  schema: S,
  signal?: AbortSignal,
): Promise<z.output<S>> {
  return schema.parse(await call("GET", path, undefined, signal));
}

async function send<S extends z.ZodType>(
  method: Exclude<Method, "GET">,
  path: string,
  body: unknown,
  schema: S,
): Promise<z.output<S>> {
  return schema.parse(await call(method, path, body));
}

export const adminApi = {
  me(signal?: AbortSignal): Promise<MeResponse> {
    return get("/me", meResponseSchema, signal);
  },

  // ---------------------------------------------------------------- trackers (personas)
  createPersona(input: PersonaInput): Promise<AdminPersona> {
    return send("POST", "/personas", input, adminPersonaSchema);
  },
  updatePersona(id: number, patch: PersonaPatch): Promise<AdminPersona> {
    return send("PATCH", `/personas/${id}`, patch, adminPersonaSchema);
  },
  async deletePersona(id: number): Promise<void> {
    await call("DELETE", `/personas/${id}`);
  },
  setManagers(id: number, emails: string[]): Promise<AdminPersona> {
    return send("PUT", `/personas/${id}/managers`, { emails }, adminPersonaSchema);
  },
  setSeasonVisibility(id: number, year: number, isPublic: boolean): Promise<AdminPersona> {
    const path = `/personas/${id}/seasons/${year}/visibility`;
    return send("PUT", path, { isPublic }, adminPersonaSchema);
  },

  // ---------------------------------------------------------------- sessions
  /** A tracker's sessions, oldest first: one season, or every season when `year` is null. */
  sessions(personaId: number, year: number | null, signal?: AbortSignal): Promise<AdminSession[]> {
    const query = year === null ? "" : `?year=${year}`;
    return get(`/personas/${personaId}/sessions${query}`, adminSessionsResponseSchema, signal);
  },
  session(id: number, signal?: AbortSignal): Promise<AdminSession> {
    return get(`/sessions/${id}`, adminSessionSchema, signal);
  },
  createSession(personaId: number, input: SessionInput): Promise<AdminSession> {
    return send("POST", `/personas/${personaId}/sessions`, input, adminSessionSchema);
  },
  importSessions(
    personaId: number,
    sessions: SessionInput[],
    { replaceYear }: { replaceYear?: number } = {},
  ): Promise<ImportResponse> {
    const path = `/personas/${personaId}/sessions/import`;
    return send("POST", path, { sessions, replaceYear }, importResponseSchema);
  },
  updateSession(id: number, patch: SessionPatch): Promise<AdminSession> {
    return send("PATCH", `/sessions/${id}`, patch, adminSessionSchema);
  },
  async deleteSession(id: number): Promise<void> {
    await call("DELETE", `/sessions/${id}`);
  },

  // ---------------------------------------------------------------- photos and videos
  // The files go straight to storage (see media/upload.ts); these manage the list.
  media(sessionId: number, signal?: AbortSignal): Promise<AdminMedia[]> {
    return get(`/sessions/${sessionId}/media`, mediaListResponseSchema, signal);
  },
  createMedia(
    sessionId: number,
    input: MediaInput,
  ): Promise<{ media: AdminMedia; upload: MediaUpload }> {
    return send("POST", `/sessions/${sessionId}/media`, input, mediaCreatedResponseSchema);
  },
  renewUpload(mediaId: string): Promise<MediaUpload> {
    return get(`/media/${mediaId}/upload`, mediaUploadSchema);
  },
  async completeMedia(mediaId: string): Promise<AdminMedia> {
    return adminMediaSchema.parse(await call("POST", `/media/${mediaId}/complete`));
  },
  async deleteMedia(mediaId: string): Promise<void> {
    await call("DELETE", `/media/${mediaId}`);
  },
  reorderMedia(sessionId: number, ids: string[]): Promise<AdminMedia[]> {
    return send("PUT", `/sessions/${sessionId}/media/order`, { ids }, mediaListResponseSchema);
  },

  // ---------------------------------------------------------------- venues
  venues(signal?: AbortSignal): Promise<Venue[]> {
    return get("/venues", venuesResponseSchema, signal);
  },
  createVenue(input: VenueInput): Promise<Venue> {
    return send("POST", "/venues", input, venueSchema);
  },
  updateVenue(id: number, patch: VenuePatch): Promise<Venue> {
    return send("PATCH", `/venues/${id}`, patch, venueSchema);
  },

  // ---------------------------------------------------------------- site text
  homeText(signal?: AbortSignal): Promise<HomeText> {
    return get("/home-text", homeTextSchema, signal);
  },
  saveHomeText(intro: string): Promise<HomeText> {
    return send("PUT", "/home-text", { intro }, homeTextSchema);
  },
};
