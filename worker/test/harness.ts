// Test harness: a fresh local D1 database per test file, migrated with the same
// `wrangler d1 migrations apply` command used in production, plus helpers to call the API
// and to mint Cloudflare Access tokens signed by a test key.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { getPlatformProxy } from "wrangler";
import { type AppEnv, type AppOptions, createApp } from "../app";

export const TEAM = "cci-test.cloudflareaccess.com";
export const AUD = "test-audience";
export const ADMIN = "admin@example.com";

export async function startHarness(
  options: { env?: Partial<AppEnv>; app?: Omit<AppOptions, "accessKeys"> } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "cci-d1-"));
  execFileSync(
    "npx",
    ["wrangler", "d1", "migrations", "apply", "DB", "--local", "--persist-to", dir],
    {
      stdio: "ignore",
      env: { ...process.env, CI: "1" },
    },
  );
  const proxy = await getPlatformProxy<Env>({
    configPath: "wrangler.jsonc",
    persist: { path: join(dir, "v3") },
    remoteBindings: false,
    envFiles: [],
  });

  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" };
  const app = createApp({ ...options.app, accessKeys: createLocalJWKSet({ keys: [jwk] }) });

  const env: AppEnv = {
    ...proxy.env,
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    ADMIN_EMAILS: ADMIN,
    // Media uploads are off unless a test file turns them on (media-api.test.ts).
    MEDIA_BUCKET_URL: "",
    MEDIA_S3_ACCESS_KEY_ID: "",
    MEDIA_S3_SECRET_ACCESS_KEY: "",
    ...options.env,
  };

  /** A token as Cloudflare Access would issue it. Override claims to forge bad ones. */
  async function token(email: string, claims: { iss?: string; aud?: string; exp?: string } = {}) {
    return new SignJWT({ email })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuer(claims.iss ?? `https://${TEAM}`)
      .setAudience(claims.aud ?? AUD)
      .setIssuedAt()
      .setExpirationTime(claims.exp ?? "5m")
      .sign(privateKey);
  }

  /** Calls the API. `as` signs the request in as that email via an Access token. */
  async function call(
    path: string,
    {
      method = "GET",
      body,
      as,
      headers = {},
      host = "cci.vegas",
      envOverrides = {},
    }: {
      method?: string;
      body?: unknown;
      as?: string;
      headers?: Record<string, string>;
      host?: string;
      envOverrides?: Partial<AppEnv>;
    } = {},
  ) {
    const h = new Headers(headers);
    if (as) h.set("cf-access-jwt-assertion", await token(as));
    if (body !== undefined && !h.has("content-type")) h.set("content-type", "application/json");
    const response = await app.request(
      `https://${host}${path}`,
      { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) },
      { ...env, ...envOverrides },
    );
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      json: text ? JSON.parse(text) : null,
    };
  }

  async function stop() {
    await proxy.dispose();
    rmSync(dir, { recursive: true, force: true });
  }

  return { env, db: env.DB, call, token, stop };
}

export type Harness = Awaited<ReturnType<typeof startHarness>>;
