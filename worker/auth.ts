// Who is calling the admin API?
//
// Production: Cloudflare Access sits in front of /api/admin/* and only lets allowed people
// through (they sign in with a one-time code emailed to them). Access then attaches a signed
// token (JWT) to the request. We verify that token ourselves, so that the API stays locked
// even if Access is ever misconfigured: no valid token means no access.
//
// Local development: `.dev.vars` can set DEV_AUTH_EMAIL, which is honored only for requests
// addressed to localhost and is never set in production.
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { AppEnv } from "./app";

const TEAM_DOMAIN = /^[a-z0-9-]+\.cloudflareaccess\.com$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const keySets = new Map<string, JWTVerifyGetKey>();

function remoteKeys(teamDomain: string): JWTVerifyGetKey {
  let keys = keySets.get(teamDomain);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`));
    keySets.set(teamDomain, keys);
  }
  return keys;
}

/** Returns the caller's verified, lowercased email, or null if they are not signed in. */
export async function authenticate(
  request: Request,
  env: AppEnv,
  keys?: JWTVerifyGetKey,
): Promise<string | null> {
  if (env.DEV_AUTH_EMAIL && LOCAL_HOSTS.has(new URL(request.url).hostname)) {
    return env.DEV_AUTH_EMAIL.trim().toLowerCase();
  }

  const teamDomain = env.ACCESS_TEAM_DOMAIN?.trim().toLowerCase();
  const audience = env.ACCESS_AUD?.trim();
  if (!teamDomain || !audience || !TEAM_DOMAIN.test(teamDomain)) return null; // fail closed

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, keys ?? remoteKeys(teamDomain), {
      issuer: `https://${teamDomain}`,
      audience,
      algorithms: ["RS256"],
    });
    return typeof payload.email === "string" ? payload.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Admins (the ADMIN_EMAILS secret) can manage every persona, venue and manager list. */
export function isAdmin(email: string, env: AppEnv): boolean {
  return (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .includes(email);
}
