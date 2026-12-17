// Cloudflare Worker entry point. Handles /api/* only; everything else is the React app,
// served directly from static assets (see "assets" in wrangler.jsonc). Once a day, the cron
// trigger (also in wrangler.jsonc) tidies up photo and video storage.
import { createApp } from "./app";
import { cleanUpMedia } from "./media/cleanup";

const app = createApp();

export default {
  fetch: app.fetch,
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(cleanUpMedia(env));
  },
} satisfies ExportedHandler<Env>;
