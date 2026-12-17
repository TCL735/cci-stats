// `npm run media:key`: makes the Ed25519 key pair that lets the media host trust cci.vegas.
// The Worker keeps the private key (secret MEDIA_SIGNING_KEY) and signs upload tickets with
// it; the media host's config.php gets the public key, which can only check signatures.
//
//   npm run media:key -- --put   production: stores a new private key as the Worker's
//                                MEDIA_SIGNING_KEY secret (it is never shown or written to
//                                disk) and prints the public key for the media host
//   npm run media:key -- --dev   local development: writes a new key into .dev.vars
//
// Running --put again replaces the key: the media host's config.php then needs the new
// public key, and uploads fail until it has it.
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** A new key pair: the private key as base64 PKCS#8, the public key as base64 raw bytes. */
export function generateMediaKey(): { privateKey: string; publicKey: string } {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  return { privateKey: pkcs8, publicKey: publicKeyOf(pkcs8) };
}

/** The public half of a base64 PKCS#8 Ed25519 private key, as base64 raw bytes. */
export function publicKeyOf(privateKey: string): string {
  const key = createPrivateKey({
    key: Buffer.from(privateKey, "base64"),
    format: "der",
    type: "pkcs8",
  });
  const spki = createPublicKey(key).export({ format: "der", type: "spki" });
  return spki.subarray(spki.length - 32).toString("base64");
}

/** Sets KEY=value in a .dev.vars-style file, replacing an existing line or appending one. */
function setVar(text: string, key: string, value: string, { replace = true } = {}): string {
  const line = new RegExp(`^${key}=.*$`, "m");
  if (line.test(text)) return replace ? text.replace(line, `${key}=${value}`) : text;
  return `${text.replace(/\n*$/, "\n")}${key}=${value}\n`;
}

function main(mode: string | undefined) {
  const { privateKey, publicKey } = generateMediaKey();
  if (mode === "--dev") {
    const path = ".dev.vars";
    let text = existsSync(path) ? readFileSync(path, "utf8") : "";
    text = setVar(text, "MEDIA_ORIGIN", "http://localhost:8790", { replace: false });
    text = setVar(text, "MEDIA_SIGNING_KEY", privateKey);
    writeFileSync(path, text);
    console.log("Wrote a local-only MEDIA_SIGNING_KEY to .dev.vars. Now: npm run media:dev");
    return;
  }
  if (mode === "--put") {
    const result = spawnSync("npx", ["wrangler", "secret", "put", "MEDIA_SIGNING_KEY"], {
      input: privateKey,
      stdio: ["pipe", "inherit", "inherit"],
    });
    if (result.status !== 0) {
      console.error("Storing the secret failed; nothing was changed on the media host side.");
      process.exit(result.status ?? 1);
    }
    console.log(
      `\nStored. Put this public key in the media host's config.php:\n\n  ${publicKey}\n`,
    );
    return;
  }
  console.error("Usage: npm run media:key -- --put | --dev");
  process.exit(2);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2]);
