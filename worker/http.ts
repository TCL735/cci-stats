// Small request helpers: strict JSON bodies validated with Zod, and safe path params.
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { z } from "zod";
import { slugSchema, yearSchema } from "../shared/schema";

export class ValidationError extends HTTPException {
  readonly issues: { path: string; message: string }[];

  constructor(error: z.ZodError) {
    super(400, { message: "Invalid request body" });
    this.issues = error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
  }
}

/**
 * Reads and validates a JSON body. Requiring `application/json` also means browsers must
 * send a CORS preflight for any cross-site write, which this API never approves (CSRF guard).
 */
export async function readJson<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  const type = c.req.header("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new HTTPException(415, { message: "Expected Content-Type: application/json" });
  }
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: "Body is not valid JSON" });
  }
  const result = schema.safeParse(body);
  if (!result.success) throw new ValidationError(result.error);
  return result.data;
}

export function notFound(what = "Not found"): never {
  throw new HTTPException(404, { message: what });
}

/** Positive integer id from the URL, or 404. */
export function idParam(c: Context, name = "id"): number {
  const raw = c.req.param(name) ?? "";
  const value = Number(raw);
  if (!/^\d{1,15}$/.test(raw) || !Number.isSafeInteger(value) || value <= 0) notFound();
  return value;
}

export function slugParam(c: Context, name = "slug"): string {
  const result = slugSchema.safeParse(c.req.param(name));
  if (!result.success) notFound();
  return result.data;
}

export function yearParam(c: Context, name = "year"): number {
  const raw = c.req.param(name) ?? "";
  const result = yearSchema.safeParse(Number(raw));
  if (!/^\d{4}$/.test(raw) || !result.success) notFound();
  return result.data;
}
