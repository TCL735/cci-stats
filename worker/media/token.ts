// Signed tokens for the media host (media-host/).
//
// The Worker holds an Ed25519 private key (the MEDIA_SIGNING_KEY secret). The media host
// has only the matching public key: it can check that a request really comes from
// cci.vegas, but it can't make tokens itself. Nothing secret is ever copied to that server.
//
// Format: base64url(JSON payload) "." base64url(Ed25519 signature of the first part)
// The signature covers the first part exactly as sent (its ASCII bytes), so the receiver
// never has to re-encode anything before checking it.

const keys = new Map<string, Promise<CryptoKey>>();

/** base64url without padding. */
export function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The private key is stored as base64 PKCS#8 (what `npm run media:key` prints). */
function signingKey(pkcs8Base64: string): Promise<CryptoKey> {
  let key = keys.get(pkcs8Base64);
  if (!key) {
    key = crypto.subtle.importKey("pkcs8", fromBase64(pkcs8Base64), { name: "Ed25519" }, false, [
      "sign",
    ]);
    keys.set(pkcs8Base64, key);
  }
  return key;
}

export interface TokenPayload {
  /** "upload" (a browser sending one file) or "admin" (the Worker managing files). */
  act: "upload" | "admin";
  /** Unix time (seconds) after which the media host refuses the token. */
  exp: number;
  [field: string]: unknown;
}

export async function signToken(privateKey: string, payload: TokenPayload): Promise<string> {
  const encoded = base64url(new TextEncoder().encode(JSON.stringify({ v: 1, ...payload })));
  const signature = await crypto.subtle.sign(
    { name: "Ed25519" },
    await signingKey(privateKey),
    new TextEncoder().encode(encoded),
  );
  return `${encoded}.${base64url(new Uint8Array(signature))}`;
}
