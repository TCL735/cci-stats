// Cloudflare Worker entry point. Handles /api/* only; everything else is the React app,
// served directly from static assets (see "assets" in wrangler.jsonc).
import { createApp } from "./app";

export default createApp();
