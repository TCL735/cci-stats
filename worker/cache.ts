// Edge caching for public GET responses.
//
// Each response is cached under the database's current data version (see data_version in
// migrations/0001_init.sql). A cache hit costs one tiny D1 read instead of scanning every
// session, which keeps us comfortably inside D1's free daily limits even if the site goes
// viral. Any write bumps the version, so visitors never see stale data.
import type { Context } from "hono";
import type { AppContext } from "./app";
import { mediaConfig } from "./media/host";

const BROWSER_MAX_AGE = 60; // seconds a visitor's browser may reuse a response
const EDGE_MAX_AGE = 7 * 24 * 60 * 60; // old versions simply age out
/**
 * Bump this whenever a public response changes shape (a field added, renamed or removed).
 * During a deploy the old Worker can still cache responses under the latest data version,
 * and without this the new code would keep serving them until the next data change.
 * 2: personas gained winColor/lossColor.
 * 3: season sessions gained media (photos and videos).
 * 4: GET /api/home added (the home page's editable introduction).
 * 5: sessions gained tableNumber.
 */
const RESPONSE_SHAPE = 5;

export async function dataVersion(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT version FROM data_version WHERE id = 1").first<{
    version: number;
  }>();
  return row?.version ?? 0;
}

export async function withPublicCache(
  c: Context<AppContext>,
  load: () => Promise<Response>,
): Promise<Response> {
  // caches.default exists in the Workers runtime; it's absent in plain Node (unit tests).
  const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  if (!cache) return forBrowser(await load());

  const key = new URL(c.req.url);
  key.searchParams.set("v", `${RESPONSE_SHAPE}.${await dataVersion(c.env.DB)}`);
  // Media links are built from MEDIA_BUCKET_URL, and only shown once uploads are set up, so a
  // change to either must not serve old responses. They're signed per day and last a week
  // (media/host.ts), so responses carrying them are cached per day too.
  const media = mediaConfig(c.env);
  key.searchParams.set("m", media?.bucketUrl ?? "");
  if (media) key.searchParams.set("d", new Date().toISOString().slice(0, 10));

  const hit = await cache.match(key.toString());
  if (hit) return forBrowser(hit);

  const response = await load();
  if (response.status === 200 || response.status === 404) {
    const stored = new Response(response.clone().body, response);
    stored.headers.set("Cache-Control", `public, max-age=${EDGE_MAX_AGE}`);
    c.executionCtx.waitUntil(cache.put(key.toString(), stored));
  }
  return forBrowser(response);
}

function forBrowser(response: Response): Response {
  const copy = new Response(response.body, response);
  copy.headers.set("Cache-Control", `public, max-age=${BROWSER_MAX_AGE}`);
  return copy;
}
