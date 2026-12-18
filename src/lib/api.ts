// Typed client for the public API. Responses are validated against the shared schema, so a
// contract mismatch fails loudly here instead of rendering garbage.
import type { z } from "zod";
import {
  homeResponseSchema,
  type PersonaSummary,
  personaResponseSchema,
  personasResponseSchema,
  type SeasonResponse,
  seasonResponseSchema,
} from "../../shared/schema";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function getJson<S extends z.ZodType>(
  path: string,
  schema: S,
  signal?: AbortSignal,
): Promise<z.output<S>> {
  const response = await fetch(path, { signal, headers: { Accept: "application/json" } });
  if (!response.ok) {
    throw new ApiError(response.status, `GET ${path} failed with ${response.status}`);
  }
  return schema.parse(await response.json());
}

export const api = {
  /** The home page: its introduction and the public trackers. */
  home(signal?: AbortSignal): Promise<{ intro: string; personas: PersonaSummary[] }> {
    return getJson("/api/home", homeResponseSchema, signal);
  },
  async personas(signal?: AbortSignal): Promise<PersonaSummary[]> {
    return (await getJson("/api/personas", personasResponseSchema, signal)).personas;
  },
  async persona(slug: string, signal?: AbortSignal): Promise<PersonaSummary> {
    const path = `/api/personas/${encodeURIComponent(slug)}`;
    return (await getJson(path, personaResponseSchema, signal)).persona;
  },
  season(slug: string, year: number, signal?: AbortSignal): Promise<SeasonResponse> {
    const path = `/api/personas/${encodeURIComponent(slug)}/seasons/${year}`;
    return getJson(path, seasonResponseSchema, signal);
  },
};
