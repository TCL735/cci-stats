import { ApiError } from "./api";

/** Runs an API call; a 404 from the API becomes a 404 route error (the "not found" page). */
export async function notFoundOn404<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      throw new Response("Not found", { status: 404 });
    }
    throw error;
  }
}

/** A 4-digit year from the URL, or a 404. */
export function yearFromParam(value: string | undefined): number {
  if (!value || !/^\d{4}$/.test(value)) throw new Response("Not found", { status: 404 });
  return Number(value);
}
