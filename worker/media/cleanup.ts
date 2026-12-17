// Daily housekeeping for photos and videos (the Worker's cron trigger, wrangler.jsonc):
//   - uploads started over a day ago and never finished: their rows are deleted and their
//     files (whole or partial) go to the trash;
//   - the media host empties trash older than 7 days (the same window as D1 Time Travel, so
//     anything deleted can be brought back for as long as the database can) and drops
//     abandoned partial uploads.
import * as media from "../db/media";
import { type Fetcher, mediaHost } from "./host";

const DAY_SECONDS = 24 * 60 * 60;
export const TRASH_DAYS = 7;

export async function cleanUpMedia(env: Env, fetcher?: Fetcher) {
  const host = mediaHost(env, fetcher);
  if (!host) return { skipped: true as const };

  const cutoff = new Date(Date.now() - DAY_SECONDS * 1000).toISOString();
  const stale = await media.stalePending(env.DB, cutoff);
  if (stale.length > 0) {
    await host.trash(
      stale.map((row) => ({ name: media.fileName(row), meta: media.trashMeta(row, "cleanup") })),
    );
    await media.deleteMedia(
      env.DB,
      stale.map((row) => row.id),
    );
  }
  const purged = await host.purge({
    trashSeconds: TRASH_DAYS * DAY_SECONDS,
    partialSeconds: DAY_SECONDS,
  });
  const summary = { abandonedUploads: stale.length, ...purged };
  console.log("media cleanup", summary);
  return summary;
}
