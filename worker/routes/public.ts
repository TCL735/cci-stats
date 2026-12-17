// Read-only endpoints for the public site. Only public data is ever returned.
//   GET /api/personas                        public personas + season totals
//   GET /api/personas/:slug                  one persona + season totals
//   GET /api/personas/:slug/seasons/:year    one season's sessions, with their photos and videos
import { Hono } from "hono";
import type { AppContext } from "../app";
import { withPublicCache } from "../cache";
import { publicPersonaSummaries, publicSeason } from "../db/public";
import { slugParam, yearParam } from "../http";
import { mediaHost } from "../media/host";

export const publicRoutes = new Hono<AppContext>()
  .get("/personas", (c) =>
    withPublicCache(c, async () => c.json({ personas: await publicPersonaSummaries(c.env.DB) })),
  )
  .get("/personas/:slug", (c) => {
    const slug = slugParam(c);
    return withPublicCache(c, async () => {
      const [persona] = await publicPersonaSummaries(c.env.DB, slug);
      return persona ? c.json({ persona }) : c.json({ error: "Not found" }, 404);
    });
  })
  .get("/personas/:slug/seasons/:year", (c) => {
    const slug = slugParam(c);
    const year = yearParam(c);
    return withPublicCache(c, async () => {
      const season = await publicSeason(c.env.DB, slug, year, mediaHost(c.env)?.fileUrl ?? null);
      return season ? c.json(season) : c.json({ error: "Not found" }, 404);
    });
  });
