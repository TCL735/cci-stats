// A stand-in for S3-compatible object storage (DreamObjects), for local development
// (`npm run media:dev`) and the tests. It stores objects on disk and does just what the
// photo and video uploads use, the way S3 does it:
//   - every request must be signed with AWS Signature V4, in a header or a presigned link
//     (checked with the same library the Worker signs with), except reading a public file;
//   - multipart uploads (start, upload part, list parts, complete, abort, list uploads), with
//     S3's 5 MiB minimum for every part but the last;
//   - put, copy (with new metadata), head, get (with ranges), delete and list objects;
//   - who may read without the key comes only from the bucket policy (PUT ?policy), and
//     canned ACLs other than private are refused, as DreamObjects does;
//   - CORS for browsers, from the allowed origins (PUT ?cors replaces them).
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { AwsV4Signer } from "aws4fetch";

export interface FakeS3Options {
  /** Where objects and unfinished uploads are kept. */
  dir: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  /** Browser origins allowed to use the bucket (CORS). */
  allowedOrigins?: string[];
  /** S3 refuses smaller parts, except the last. */
  minPartBytes?: number;
  /** The bucket policy to start with (JSON), e.g. publicReadPolicy from worker/media/s3.ts. */
  policy?: string;
}

interface StoredHeaders {
  contentType: string;
  cacheControl?: string;
  meta: Record<string, string>;
}

interface PolicyStatement {
  Effect?: string;
  Principal?: unknown;
  Action?: string | string[];
  Resource?: string | string[];
}

interface ObjectRecord extends StoredHeaders {
  etag: string;
}

const MIN_PART_BYTES = 5 * 1024 * 1024;

export function createFakeS3(options: FakeS3Options) {
  const region = options.region ?? "us-east-1";
  const minPartBytes = options.minPartBytes ?? MIN_PART_BYTES;
  let allowedOrigins = options.allowedOrigins ?? [];
  let policy: { Statement?: PolicyStatement[] } | null = options.policy
    ? JSON.parse(options.policy)
    : null;

  /** Whether the bucket policy lets anyone read this object. */
  function publicReadable(key: string): boolean {
    const arn = `arn:aws:s3:::${options.bucket}/${key}`;
    const list = <T>(v: T | T[] | undefined): T[] =>
      v === undefined ? [] : Array.isArray(v) ? v : [v];
    return (policy?.Statement ?? []).some((statement) => {
      const principal = statement.Principal;
      const anyone =
        principal === "*" ||
        (typeof principal === "object" &&
          principal !== null &&
          list((principal as { AWS?: string | string[] }).AWS).includes("*"));
      const actions = list(statement.Action);
      return (
        statement.Effect === "Allow" &&
        anyone &&
        (actions.includes("s3:GetObject") || actions.includes("s3:*")) &&
        list(statement.Resource).some((resource) =>
          new RegExp(
            `^${resource.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
          ).test(arn),
        )
      );
    });
  }
  const objectsDir = join(options.dir, "objects");
  const metaDir = join(options.dir, "meta");
  const uploadsDir = join(options.dir, "uploads");
  for (const d of [objectsDir, metaDir, uploadsDir]) mkdirSync(d, { recursive: true });

  const enc = (key: string) => encodeURIComponent(key);
  const objectPath = (key: string) => join(objectsDir, enc(key));
  const metaPath = (key: string) => join(metaDir, `${enc(key)}.json`);
  const uploadDir = (uploadId: string) => join(uploadsDir, uploadId.replace(/[^A-Za-z0-9_-]/g, ""));

  function readObject(key: string): { data: Buffer; record: ObjectRecord; mtime: Date } | null {
    if (!existsSync(objectPath(key))) return null;
    return {
      data: readFileSync(objectPath(key)),
      record: JSON.parse(readFileSync(metaPath(key), "utf8")) as ObjectRecord,
      mtime: statSync(objectPath(key)).mtime,
    };
  }

  function writeObject(key: string, data: Buffer, headers: StoredHeaders, etag: string) {
    writeFileSync(objectPath(key), data);
    writeFileSync(metaPath(key), JSON.stringify({ ...headers, etag } satisfies ObjectRecord));
  }

  function headersFrom(request: Request): StoredHeaders {
    const meta: Record<string, string> = {};
    request.headers.forEach((value, name) => {
      if (name.startsWith("x-amz-meta-")) meta[name.slice(11)] = value;
    });
    return {
      contentType: request.headers.get("content-type") ?? "binary/octet-stream",
      cacheControl: request.headers.get("cache-control") ?? undefined,
      meta,
    };
  }

  // ---------------------------------------------------------------- signatures

  async function checkSignature(request: Request, url: URL): Promise<"ok" | "anonymous" | string> {
    const query = url.searchParams;
    if (query.has("X-Amz-Signature")) {
      const datetime = query.get("X-Amz-Date") ?? "";
      const credential = query.get("X-Amz-Credential") ?? "";
      if (!credential.startsWith(`${options.accessKeyId}/`)) return "InvalidAccessKeyId";
      const signedAt = Date.parse(
        datetime.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, "$1-$2-$3T$4:$5:$6Z"),
      );
      if (!(signedAt + Number(query.get("X-Amz-Expires")) * 1000 > Date.now())) {
        return "AccessDenied: Request has expired";
      }
      const unsigned = new URL(url);
      unsigned.searchParams.delete("X-Amz-Signature");
      const signer = new AwsV4Signer({
        method: request.method,
        url: unsigned.toString(),
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
        service: "s3",
        region,
        datetime,
        signQuery: true,
      });
      return (await signer.signature()) === query.get("X-Amz-Signature")
        ? "ok"
        : "SignatureDoesNotMatch";
    }
    const authorization = request.headers.get("authorization");
    if (!authorization) return "anonymous";
    const signed = /Credential=([^/]+)\/[^,]+, SignedHeaders=([^,]+), Signature=([0-9a-f]+)/.exec(
      authorization,
    );
    if (!signed) return "AccessDenied: Bad Authorization header";
    if (signed[1] !== options.accessKeyId) return "InvalidAccessKeyId";
    const headers = new Headers();
    for (const name of (signed[2] as string).split(";")) {
      if (name !== "host") headers.set(name, request.headers.get(name) ?? "");
    }
    const signer = new AwsV4Signer({
      method: request.method,
      url: url.toString(),
      headers,
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
      service: "s3",
      region,
      datetime: request.headers.get("x-amz-date") ?? "",
    });
    return (await signer.authHeader()) === authorization ? "ok" : "SignatureDoesNotMatch";
  }

  // ---------------------------------------------------------------- responses

  function cors(request: Request, headers: Headers) {
    const origin = request.headers.get("origin");
    if (origin && allowedOrigins.includes(origin)) {
      headers.set("access-control-allow-origin", origin);
      headers.set("access-control-expose-headers", "ETag");
      headers.append("vary", "Origin");
    }
  }

  const xml = (status: number, body: string, headers: Record<string, string> = {}) =>
    new Response(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`, {
      status,
      headers: { "content-type": "application/xml", ...headers },
    });
  const error = (status: number, code: string, message = code) =>
    xml(status, `<Error><Code>${code}</Code><Message>${message}</Message></Error>`);
  const md5 = (data: Buffer | Uint8Array) => createHash("md5").update(data).digest("hex");

  // ---------------------------------------------------------------- requests

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const [, bucket = "", ...rest] = url.pathname.split("/");
    const key = decodeURIComponent(rest.join("/"));
    const q = url.searchParams;
    const method = request.method;

    if (method === "OPTIONS") {
      const origin = request.headers.get("origin") ?? "";
      const wanted = request.headers.get("access-control-request-method") ?? "";
      if (!allowedOrigins.includes(origin) || !["GET", "HEAD", "PUT"].includes(wanted)) {
        return error(403, "AccessForbidden", "CORSResponse: This CORS request is not allowed.");
      }
      return new Response(null, {
        status: 200,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET, HEAD, PUT",
          "access-control-allow-headers":
            request.headers.get("access-control-request-headers") ?? "",
          "access-control-max-age": "3000",
          vary: "Origin",
        },
      });
    }
    if (decodeURIComponent(bucket) !== options.bucket) return error(404, "NoSuchBucket");

    const auth = await checkSignature(request, url);
    const signedIn = auth === "ok";
    if (!signedIn && auth !== "anonymous") {
      const [code = "AccessDenied", message] = auth.split(": ");
      return error(403, code, message ?? code);
    }

    // Anyone may read what the bucket policy makes public; everything else needs the key.
    // (A missing object is 403 too: without list permission, S3 won't say it's missing.)
    if (!signedIn) {
      const found = key && publicReadable(key) ? readObject(key) : null;
      if ((method === "GET" || method === "HEAD") && found && !q.has("uploadId")) {
        return serveObject(request, found);
      }
      return error(403, "AccessDenied");
    }

    const acl = request.headers.get("x-amz-acl");
    if (acl !== null && acl !== "private") {
      return error(400, "InvalidArgument", `Unsupported value for canned acl '${acl}'`);
    }

    if (!key) return bucketRequest(request, q);

    // Multipart uploads.
    if (method === "POST" && q.has("uploads")) {
      const uploadId = randomBytes(18).toString("base64url");
      mkdirSync(uploadDir(uploadId));
      writeFileSync(
        join(uploadDir(uploadId), "info.json"),
        JSON.stringify({ key, headers: headersFrom(request) }),
      );
      return xml(
        200,
        `<InitiateMultipartUploadResult><Bucket>${options.bucket}</Bucket><Key>${key}</Key><UploadId>${uploadId}</UploadId></InitiateMultipartUploadResult>`,
      );
    }
    const uploadId = q.get("uploadId");
    if (uploadId !== null) {
      const dir = uploadDir(uploadId);
      const info = existsSync(join(dir, "info.json"))
        ? (JSON.parse(readFileSync(join(dir, "info.json"), "utf8")) as {
            key: string;
            headers: StoredHeaders;
          })
        : null;
      if (!info || info.key !== key)
        return error(404, "NoSuchUpload", "The specified upload does not exist.");
      const partsOf = () =>
        readdirSync(dir)
          .filter((f) => f.startsWith("part-"))
          .map((f) => {
            const data = readFileSync(join(dir, f));
            return { number: Number(f.slice(5)), size: data.length, etag: `"${md5(data)}"`, data };
          })
          .sort((a, b) => a.number - b.number);

      if (method === "PUT" && q.has("partNumber")) {
        const number = Number(q.get("partNumber"));
        if (!Number.isInteger(number) || number < 1 || number > 10_000) {
          return error(
            400,
            "InvalidArgument",
            "Part number must be an integer between 1 and 10000",
          );
        }
        const data = Buffer.from(await request.arrayBuffer());
        writeFileSync(join(dir, `part-${number}`), data);
        const headers = new Headers({ etag: `"${md5(data)}"` });
        cors(request, headers);
        return new Response(null, { status: 200, headers });
      }
      if (method === "GET") {
        const parts = partsOf()
          .map(
            (p) =>
              `<Part><PartNumber>${p.number}</PartNumber><ETag>&quot;${p.etag.slice(1, -1)}&quot;</ETag><Size>${p.size}</Size></Part>`,
          )
          .join("");
        return xml(
          200,
          `<ListPartsResult><Bucket>${options.bucket}</Bucket><Key>${key}</Key><UploadId>${uploadId}</UploadId><IsTruncated>false</IsTruncated>${parts}</ListPartsResult>`,
        );
      }
      if (method === "POST") {
        const body = await request.text();
        const wanted = [...body.matchAll(/<Part>([\s\S]*?)<\/Part>/g)].map((m) => ({
          number: Number(/<PartNumber>(\d+)<\/PartNumber>/.exec(m[1] as string)?.[1]),
          etag: (/<ETag>([\s\S]*?)<\/ETag>/.exec(m[1] as string)?.[1] ?? "").replace(
            /&quot;/g,
            '"',
          ),
        }));
        const have = new Map(partsOf().map((p) => [p.number, p]));
        if (wanted.length === 0) return error(400, "MalformedXML");
        const chosen = [];
        for (const [i, want] of wanted.entries()) {
          const part = have.get(want.number);
          if (!part || part.etag !== want.etag) return error(400, "InvalidPart");
          if (i > 0 && want.number <= (wanted[i - 1] as { number: number }).number) {
            return error(400, "InvalidPartOrder");
          }
          if (i < wanted.length - 1 && part.size < minPartBytes) {
            return error(
              400,
              "EntityTooSmall",
              "Your proposed upload is smaller than the minimum allowed object size.",
            );
          }
          chosen.push(part);
        }
        const data = Buffer.concat(chosen.map((p) => p.data));
        const etag = `"${md5(Buffer.concat(chosen.map((p) => Buffer.from(p.etag.slice(1, -1), "hex"))))}-${chosen.length}"`;
        writeObject(key, data, info.headers, etag);
        rmSync(dir, { recursive: true, force: true });
        return xml(
          200,
          `<CompleteMultipartUploadResult><Bucket>${options.bucket}</Bucket><Key>${key}</Key><ETag>&quot;${etag.slice(1, -1)}&quot;</ETag></CompleteMultipartUploadResult>`,
        );
      }
      if (method === "DELETE") {
        rmSync(dir, { recursive: true, force: true });
        return new Response(null, { status: 204 });
      }
      return error(405, "MethodNotAllowed");
    }

    // Single objects.
    if (method === "PUT") {
      const source = request.headers.get("x-amz-copy-source");
      if (source) {
        const [sourceBucket, ...sourceKey] = decodeURIComponent(source)
          .replace(/^\//, "")
          .split("/");
        const found = sourceBucket === options.bucket ? readObject(sourceKey.join("/")) : null;
        if (!found) return error(404, "NoSuchKey", "The specified key does not exist.");
        const replace = request.headers.get("x-amz-metadata-directive") === "REPLACE";
        writeObject(
          key,
          found.data,
          replace ? headersFrom(request) : found.record,
          found.record.etag,
        );
        return xml(
          200,
          `<CopyObjectResult><LastModified>${new Date().toISOString()}</LastModified><ETag>&quot;${found.record.etag.slice(1, -1)}&quot;</ETag></CopyObjectResult>`,
        );
      }
      const data = Buffer.from(await request.arrayBuffer());
      const etag = `"${md5(data)}"`;
      writeObject(key, data, headersFrom(request), etag);
      const headers = new Headers({ etag });
      cors(request, headers);
      return new Response(null, { status: 200, headers });
    }
    if (method === "GET" || method === "HEAD") {
      const found = readObject(key);
      if (!found) {
        return method === "HEAD"
          ? new Response(null, { status: 404 })
          : error(404, "NoSuchKey", "The specified key does not exist.");
      }
      return serveObject(request, found);
    }
    if (method === "DELETE") {
      rmSync(objectPath(key), { force: true });
      rmSync(metaPath(key), { force: true });
      return new Response(null, { status: 204 });
    }
    return error(405, "MethodNotAllowed");
  }

  function serveObject(
    request: Request,
    { data, record, mtime }: { data: Buffer; record: ObjectRecord; mtime: Date },
  ) {
    const headers = new Headers({
      "content-type": record.contentType,
      "last-modified": mtime.toUTCString(),
      etag: record.etag,
      "accept-ranges": "bytes",
    });
    if (record.cacheControl) headers.set("cache-control", record.cacheControl);
    for (const [k, v] of Object.entries(record.meta)) headers.set(`x-amz-meta-${k}`, v);
    cors(request, headers);
    let body: Uint8Array = data;
    let status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, data.length - Number(range[2]));
      const end =
        range[1] && range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
      if (start >= data.length) return error(416, "InvalidRange");
      body = data.subarray(start, end + 1);
      status = 206;
      headers.set("content-range", `bytes ${start}-${end}/${data.length}`);
    }
    headers.set("content-length", String(body.length));
    return new Response(request.method === "HEAD" ? null : body, { status, headers });
  }

  async function bucketRequest(request: Request, q: URLSearchParams): Promise<Response> {
    if (q.has("policy")) {
      if (request.method === "PUT") {
        try {
          policy = JSON.parse(await request.text());
        } catch {
          return error(400, "MalformedPolicy", "Policies must be valid JSON");
        }
        return new Response(null, { status: 204 });
      }
      if (request.method === "GET") {
        return policy
          ? new Response(JSON.stringify(policy), {
              headers: { "content-type": "application/json" },
            })
          : error(404, "NoSuchBucketPolicy", "The bucket policy does not exist");
      }
      if (request.method === "DELETE") {
        policy = null;
        return new Response(null, { status: 204 });
      }
    }
    if (request.method === "PUT" && q.has("cors")) {
      allowedOrigins = [
        ...(await request.text()).matchAll(/<AllowedOrigin>([^<]*)<\/AllowedOrigin>/g),
      ].map((m) => m[1] as string);
      return new Response(null, { status: 200 });
    }
    if (request.method === "PUT" || request.method === "HEAD")
      return new Response(null, { status: 200 });
    if (request.method === "GET" && q.has("uploads")) {
      const uploads = readdirSync(uploadsDir)
        .filter((id) => existsSync(join(uploadsDir, id, "info.json")))
        .map((id) => {
          const infoPath = join(uploadsDir, id, "info.json");
          const { key } = JSON.parse(readFileSync(infoPath, "utf8")) as { key: string };
          return `<Upload><Key>${key}</Key><UploadId>${id}</UploadId><Initiated>${statSync(infoPath).mtime.toISOString()}</Initiated></Upload>`;
        })
        .join("");
      return xml(
        200,
        `<ListMultipartUploadsResult><Bucket>${options.bucket}</Bucket><IsTruncated>false</IsTruncated>${uploads}</ListMultipartUploadsResult>`,
      );
    }
    if (request.method === "GET" && q.get("list-type") === "2") {
      const prefix = q.get("prefix") ?? "";
      const contents = readdirSync(objectsDir)
        .map((f) => decodeURIComponent(f))
        .filter((key) => key.startsWith(prefix))
        .sort()
        .map((key) => {
          const stat = statSync(objectPath(key));
          return `<Contents><Key>${key}</Key><LastModified>${stat.mtime.toISOString()}</LastModified><Size>${stat.size}</Size></Contents>`;
        })
        .join("");
      return xml(
        200,
        `<ListBucketResult><Name>${options.bucket}</Name><Prefix>${prefix}</Prefix><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`,
      );
    }
    return error(400, "InvalidRequest");
  }

  /** Makes an object look `seconds` older (its last-modified date), for tests. */
  function ageObject(key: string, seconds: number) {
    const when = new Date(Date.now() - seconds * 1000);
    utimesSync(objectPath(key), when, when);
  }

  /** Makes unfinished uploads (all, or just those of `key`) look `seconds` older, for tests. */
  function ageUploads(seconds: number, key?: string) {
    const when = new Date(Date.now() - seconds * 1000);
    for (const id of readdirSync(uploadsDir)) {
      const infoPath = join(uploadsDir, id, "info.json");
      const info = JSON.parse(readFileSync(infoPath, "utf8")) as { key: string };
      if (key === undefined || info.key === key) utimesSync(infoPath, when, when);
    }
  }

  const has = (key: string) => existsSync(objectPath(key));
  const uploadCount = () => readdirSync(uploadsDir).length;

  return { fetch: handle, ageObject, ageUploads, has, uploadCount };
}

export type FakeS3 = ReturnType<typeof createFakeS3>;

/** Serves a fake bucket over HTTP (for browsers and anything else outside the process). */
export function serveFakeS3(fake: FakeS3): Server {
  return createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === "string") headers.set(name, value);
        else if (Array.isArray(value)) headers.set(name, value.join(", "));
      }
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const response = await fake.fetch(
        new Request(`http://${req.headers.host}${req.url}`, {
          method: req.method,
          headers,
          body: hasBody ? Buffer.concat(chunks) : undefined,
        }),
      );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (err) {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end(String(err));
    }
  });
}
