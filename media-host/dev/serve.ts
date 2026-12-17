// `npm run media:dev`: runs the stand-in media host on http://localhost:8790 for local
// development, storing files under .wrangler/media-dev/. It trusts the key in .dev.vars
// (MEDIA_SIGNING_KEY; `npm run media:key -- --dev` makes one), exactly as the real media host
// trusts the production Worker's key.
import { readFileSync } from "node:fs";
import { publicKeyOf } from "../../scripts/media-key.ts";
import { createReceiver } from "./receiver.ts";

const PORT = 8790;

const devVars = readFileSync(".dev.vars", "utf8");
const privateKey = /^MEDIA_SIGNING_KEY=(.+)$/m.exec(devVars)?.[1]?.trim();
if (!privateKey) {
  console.error("No MEDIA_SIGNING_KEY in .dev.vars. Run `npm run media:key -- --dev` first.");
  process.exit(1);
}

createReceiver({
  publicKey: publicKeyOf(privateKey),
  dir: ".wrangler/media-dev",
  allowedOrigins: ["http://localhost:5173", "http://127.0.0.1:5173"],
}).listen(PORT, () => {
  console.log(`Stand-in media host on http://localhost:${PORT} (files in .wrangler/media-dev)`);
});
