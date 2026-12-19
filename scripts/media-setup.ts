// `npm run media:setup -- --bucket-url <url> [--put]`: sets up the bucket that holds session
// photos and videos (README → Photos and videos), with the storage key typed in when asked:
//   1. creates the bucket (fine if you already own it);
//   2. lets the site's admin portal upload to it from the browser (CORS), and makes the
//      finished files (files/*) readable by anyone with a bucket policy; nothing else is;
//   3. checks the whole upload flow for real: a multipart upload through a signed link, sent
//      the way a browser sends it, put together, readable by anyone, then moved to the
//      private trash and deleted;
//   4. with --put, stores the key as the production Worker's secrets.
// Nothing is printed that would reveal the secret key.
//
// Options:
//   --bucket-url  the bucket's path-style address, e.g. https://s3.us-east-005.dream.io/cci-vegas-media
//   --region      the signing region (default us-east-1, which DreamObjects accepts)
//   --origin      a browser origin allowed to upload; repeat for more (default https://cci.vegas)
//   --put         also store the key as Worker secrets (npx wrangler secret put)
// The key can also come from MEDIA_S3_ACCESS_KEY_ID and MEDIA_S3_SECRET_ACCESS_KEY.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { AwsClient } from "aws4fetch";
import { publicReadPolicy, s3Client } from "../worker/media/s3.ts";

const { values } = parseArgs({
  options: {
    "bucket-url": { type: "string" },
    region: { type: "string", default: "us-east-1" },
    origin: { type: "string", multiple: true },
    put: { type: "boolean", default: false },
  },
});

const bucketUrl = values["bucket-url"]?.replace(/\/+$/, "");
if (!bucketUrl) {
  console.error(
    "Usage: npm run media:setup -- --bucket-url <url> [--region r] [--origin o] [--put]",
  );
  process.exit(2);
}
const region = values.region ?? "us-east-1";
const origins = values.origin?.length ? values.origin : ["https://cci.vegas"];

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

/** Reads a line without showing what's typed (or pasted). */
function askHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) return ask(question);
  process.stdout.write(question);
  return new Promise((resolve) => {
    const stdin = process.stdin;
    let value = "";
    const finish = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      process.stdout.write("\n");
      resolve(value.trim());
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return finish();
        if (ch === "\u0003") {
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    stdin.on("data", onData);
  });
}

const step = (text: string) => console.log(`  ✓ ${text}`);

async function main() {
  const accessKeyId = process.env.MEDIA_S3_ACCESS_KEY_ID || (await ask("Access key ID: "));
  const secretAccessKey =
    process.env.MEDIA_S3_SECRET_ACCESS_KEY || (await askHidden("Secret access key (hidden): "));
  if (!accessKeyId || !secretAccessKey) throw new Error("Both parts of the key are needed.");

  const aws = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region, retries: 0 });
  const s3 = s3Client({ bucketUrl: bucketUrl as string, region, accessKeyId, secretAccessKey });
  console.log(`\nSetting up ${bucketUrl}`);

  // 1. The bucket.
  const created = await aws.fetch(`${bucketUrl}/`, { method: "PUT" });
  const createdText = await created.text();
  if (created.ok || /BucketAlreadyOwnedByYou/.test(createdText)) {
    step(created.ok ? "created the bucket" : "the bucket is already yours");
  } else if (/BucketAlreadyExists/.test(createdText)) {
    throw new Error("Someone else already has a bucket with that name. Pick another name.");
  } else {
    throw new Error(`Couldn't create the bucket: ${created.status} ${createdText.slice(0, 300)}`);
  }

  // 2. Browser uploads from the admin portal.
  const cors = `<CORSConfiguration><CORSRule>${origins
    .map((o) => `<AllowedOrigin>${o}</AllowedOrigin>`)
    .join(
      "",
    )}<AllowedMethod>PUT</AllowedMethod><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><MaxAgeSeconds>3000</MaxAgeSeconds></CORSRule></CORSConfiguration>`;
  const corsSet = await aws.fetch(`${bucketUrl}/?cors`, {
    method: "PUT",
    headers: {
      "content-type": "application/xml",
      "content-md5": createHash("md5").update(cors).digest("base64"),
    },
    body: cors,
  });
  if (!corsSet.ok) {
    throw new Error(`Couldn't set CORS: ${corsSet.status} ${(await corsSet.text()).slice(0, 300)}`);
  }
  step(`browsers on ${origins.join(", ")} may upload`);

  // Finished files are public through the bucket's policy: DreamObjects refuses per-file
  // public-read ACLs. Everything outside files/ (the trash) stays private.
  const bucketName = decodeURIComponent(
    new URL(bucketUrl as string).pathname.split("/").filter(Boolean).pop() ?? "",
  );
  const policySet = await aws.fetch(`${bucketUrl}/?policy`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: publicReadPolicy(bucketName, "files/"),
  });
  if (!policySet.ok) {
    throw new Error(
      `Couldn't make finished files public (bucket policy): ${policySet.status} ${(await policySet.text()).slice(0, 300)}`,
    );
  }
  const listing = await fetch(`${bucketUrl}/?list-type=2`);
  await listing.body?.cancel();
  if (listing.ok) throw new Error("Anyone can list the bucket's files; it should be private");
  step("finished files (files/) are public; the list of files and everything else is private");

  // 3. The upload flow, for real.
  const name = `setup-check-${randomBytes(6).toString("hex")}.jpg`;
  const key = `files/${name}`;
  const data = new Uint8Array(randomBytes(64 * 1024));
  data.set([0xff, 0xd8, 0xff, 0xe0]);
  const uploadId = await s3.createMultipartUpload(key, {
    contentType: "image/jpeg",
    cacheControl: "public, max-age=31536000, immutable",
  });
  try {
    const link = await s3.presign("PUT", key, { partNumber: "1", uploadId }, 600);
    const origin = origins[0] as string;
    const preflight = await fetch(link, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "PUT" },
    });
    if (preflight.headers.get("access-control-allow-origin") !== origin) {
      throw new Error(`The browser check (CORS preflight) was refused: ${preflight.status}`);
    }
    const put = await fetch(link, { method: "PUT", headers: { origin }, body: data });
    if (!put.ok)
      throw new Error(`Uploading through a signed link failed: ${put.status} ${await put.text()}`);
    step("a browser can upload a part through a signed link");

    const parts = await s3.listParts(key, uploadId);
    if (parts?.length !== 1 || parts[0]?.size !== data.length)
      throw new Error("Storage lost the part");
    await s3.completeMultipartUpload(key, uploadId, parts);
    const head = await s3.headObject(key);
    if (head?.size !== data.length) throw new Error("The finished file is the wrong size");
    step("the parts are put together into the file");

    const pub = await fetch(s3.objectUrl(key));
    const body = new Uint8Array(await pub.arrayBuffer());
    if (
      !pub.ok ||
      body.length !== data.length ||
      pub.headers.get("content-type") !== "image/jpeg"
    ) {
      throw new Error(
        `Visitors can't load the file: ${pub.status} ${pub.headers.get("content-type")}`,
      );
    }
    step(`anyone can load it (${s3.objectUrl(key)})`);

    await s3.copyObject(key, `trash/${name}`, { contentType: "image/jpeg" });
    await s3.deleteObject(key);
    const hidden = await fetch(s3.objectUrl(`trash/${name}`));
    await hidden.body?.cancel();
    if (hidden.ok) throw new Error("Trashed files can be read by anyone; they should be private");
    step("deleted files go to a private trash");
  } finally {
    await s3.abortMultipartUpload(key, uploadId).catch(() => {});
    await s3.deleteObject(key).catch(() => {});
    await s3.deleteObject(`trash/${name}`).catch(() => {});
  }
  step("cleaned up the test file");

  // 4. The Worker's secrets.
  if (values.put) {
    for (const [secret, value] of [
      ["MEDIA_S3_ACCESS_KEY_ID", accessKeyId],
      ["MEDIA_S3_SECRET_ACCESS_KEY", secretAccessKey],
    ] as const) {
      const result = spawnSync("npx", ["wrangler", "secret", "put", secret], {
        input: value,
        stdio: ["pipe", "inherit", "inherit"],
      });
      if (result.status !== 0) throw new Error(`Storing ${secret} failed.`);
    }
    step("stored the key as the Worker's secrets");
    console.log(
      `\nLast step: set MEDIA_BUCKET_URL to ${bucketUrl} in wrangler.jsonc, and allow it in the\ncontent security policy (public/_headers). Then deploy.\n`,
    );
  } else {
    console.log("\nAll good. Run again with --put to store the key as the Worker's secrets.\n");
  }
}

main().catch((err: unknown) => {
  console.error(`\n✗ ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
