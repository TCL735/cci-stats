import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { JWTVerifyGetKey } from "jose";
import { ValidationError } from "./http";
import { adminRoutes } from "./routes/admin";
import { publicRoutes } from "./routes/public";

/** Bindings, vars and secrets declared in wrangler.jsonc (types: `npm run cf-typegen`). */
export type AppEnv = Env;

export interface Identity {
  email: string;
  isAdmin: boolean;
}

export type AppContext = { Bindings: AppEnv; Variables: { identity: Identity } };

export interface AppOptions {
  /** Signing keys for Cloudflare Access tokens. Defaults to the team's public JWKS; tests inject their own. */
  accessKeys?: JWTVerifyGetKey;
}

export function createApp(options: AppOptions = {}) {
  const app = new Hono<AppContext>().basePath("/api");

  app.use(secureHeaders({ crossOriginResourcePolicy: "same-origin" }));

  app.get("/health", async (c) => {
    await c.env.DB.prepare("SELECT 1").first();
    return c.json({ ok: true });
  });
  app.route("/", publicRoutes);
  app.route("/admin", adminRoutes(options));

  app.notFound((c) => c.json({ error: "Not found" }, 404));

  app.onError((err, c) => {
    if (err instanceof ValidationError) {
      return c.json({ error: err.message, issues: err.issues }, 400);
    }
    if (err instanceof HTTPException) {
      return c.json({ error: err.message }, err.status);
    }
    // Unexpected: log the details for `wrangler tail` / Workers Logs, but never leak them.
    console.error(err);
    return c.json({ error: "Internal error" }, 500);
  });

  return app;
}
