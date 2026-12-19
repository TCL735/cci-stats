// A small client for S3-compatible object storage (DreamObjects in production, the stand-in
// in fake-s3/ locally and in tests): just the calls the photo and video storage needs.
// Requests are signed with AWS Signature V4 (aws4fetch) and addressed path-style:
// <bucket url>/<key>, e.g. https://s3.us-east-005.dream.io/cci-vegas-media/files/<name>.
import { AwsClient } from "aws4fetch";

export type Fetcher = (input: Request) => Promise<Response>;

export interface S3Config {
  /** The bucket's address, path-style, with no trailing slash. */
  bucketUrl: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Storage answered with an error, or couldn't be reached (status 0). */
export class S3Error extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "S3Error";
    this.status = status;
    this.code = code;
  }
}

export interface ObjectInfo {
  size: number;
  lastModified: string;
  /** User metadata (x-amz-meta-*), keys without the prefix. */
  meta: Record<string, string>;
}

export interface ListedObject {
  key: string;
  size: number;
  lastModified: string;
}

export interface Part {
  partNumber: number;
  size: number;
  etag: string;
}

export interface MultipartUpload {
  key: string;
  uploadId: string;
  initiated: string;
}

/**
 * How a stored file is served: its type and caching. Who may read it isn't set per file:
 * DreamObjects refuses canned ACLs like public-read (and bucket policies), so everything
 * stays private and is read through presigned links (see presign).
 */
export interface ObjectHeaders {
  contentType: string;
  cacheControl?: string;
  meta?: Record<string, string>;
}

/**
 * A bucket policy that lets anyone read the objects under `prefix`, and nothing else. Not
 * used against DreamObjects, which refuses bucket policies; the stand-in understands it.
 */
export function publicReadPolicy(bucket: string, prefix: string): string {
  return JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "PublicReadFiles",
        Effect: "Allow",
        Principal: "*",
        Action: ["s3:GetObject"],
        Resource: [`arn:aws:s3:::${bucket}/${prefix}*`],
      },
    ],
  });
}

const REQUEST_TIMEOUT_MS = 20_000;

export function s3Client(config: S3Config, fetcher: Fetcher = (request) => fetch(request)) {
  const aws = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: config.region,
    retries: 0,
  });
  const bucketUrl = config.bucketUrl.replace(/\/+$/, "");
  const bucketName = decodeURIComponent(
    new URL(bucketUrl).pathname.split("/").filter(Boolean).pop() ?? "",
  );

  const url = (key: string, query: Record<string, string> = {}) => {
    const u = new URL(key ? `${bucketUrl}/${key}` : `${bucketUrl}/`);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    return u.toString();
  };

  async function send(
    method: string,
    key: string,
    {
      query,
      headers,
      body,
      allow = [],
    }: {
      query?: Record<string, string>;
      headers?: Record<string, string>;
      body?: RequestInit["body"];
      /** Error statuses the caller handles itself (the response comes back as is). */
      allow?: number[];
    } = {},
  ): Promise<Response> {
    const request = await aws.sign(url(key, query), {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    let response: Response;
    try {
      response = await fetcher(request);
    } catch (err) {
      throw new S3Error(0, "Unreachable", `${method} ${key || "/"}: ${String(err)}`);
    }
    if (response.ok || allow.includes(response.status)) return response;
    throw await errorFrom(response, `${method} ${key || "/"}`);
  }

  /** Some calls (complete, copy) can fail after answering 200: the error is in the body. */
  async function xmlOk(response: Response, what: string): Promise<string> {
    const text = await response.text();
    if (/^\s*(<\?xml[^>]*>)?\s*<Error>/.test(text)) {
      throw new S3Error(
        500,
        tag(text, "Code") ?? "InternalError",
        `${what}: ${tag(text, "Message") ?? text.slice(0, 200)}`,
      );
    }
    return text;
  }

  function objectHeaders(h: ObjectHeaders): Record<string, string> {
    const headers: Record<string, string> = { "content-type": h.contentType };
    if (h.cacheControl) headers["cache-control"] = h.cacheControl;
    for (const [k, v] of Object.entries(h.meta ?? {})) headers[`x-amz-meta-${k}`] = v;
    return headers;
  }

  return {
    /** Where anyone can read a public-read object. */
    objectUrl: (key: string) => url(key),

    /**
     * A link that lets whoever holds it do one request (e.g. PUT one part) until it expires.
     * `signedAt` (default now) fixes the signing time, so the same link comes out all day.
     */
    async presign(
      method: string,
      key: string,
      query: Record<string, string>,
      expiresSeconds: number,
      signedAt?: Date,
    ) {
      const datetime = signedAt?.toISOString().replace(/[:-]|\.\d{3}/g, "");
      const signed = await aws.sign(
        url(key, { ...query, "X-Amz-Expires": String(expiresSeconds) }),
        { method, aws: { signQuery: true, datetime } },
      );
      return signed.url;
    },

    async createMultipartUpload(key: string, headers: ObjectHeaders): Promise<string> {
      const response = await send("POST", key, {
        query: { uploads: "" },
        headers: objectHeaders(headers),
      });
      const uploadId = tag(await response.text(), "UploadId");
      if (!uploadId) throw new S3Error(500, "BadResponse", `start upload ${key}: no UploadId`);
      return uploadId;
    },

    /** The parts uploaded so far, or null when there's no such upload (finished or aborted). */
    async listParts(key: string, uploadId: string): Promise<Part[] | null> {
      const parts: Part[] = [];
      let marker = "";
      for (;;) {
        const query: Record<string, string> = { uploadId };
        if (marker) query["part-number-marker"] = marker;
        const response = await send("GET", key, { query, allow: [404] });
        if (response.status === 404) {
          await response.body?.cancel();
          return null;
        }
        const xml = await response.text();
        for (const block of blocks(xml, "Part")) {
          parts.push({
            partNumber: Number(tag(block, "PartNumber")),
            size: Number(tag(block, "Size")),
            etag: tag(block, "ETag") ?? "",
          });
        }
        if (tag(xml, "IsTruncated") !== "true") return parts;
        marker = tag(xml, "NextPartNumberMarker") ?? "";
        if (!marker) return parts;
      }
    },

    async completeMultipartUpload(key: string, uploadId: string, parts: Part[]) {
      const body = `<CompleteMultipartUpload>${parts
        .map(
          (p) =>
            `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escapeXml(p.etag)}</ETag></Part>`,
        )
        .join("")}</CompleteMultipartUpload>`;
      const response = await send("POST", key, {
        query: { uploadId },
        headers: { "content-type": "application/xml" },
        body,
      });
      await xmlOk(response, `complete ${key}`);
    },

    async abortMultipartUpload(key: string, uploadId: string) {
      const response = await send("DELETE", key, { query: { uploadId }, allow: [404] });
      await response.body?.cancel();
    },

    async listMultipartUploads(): Promise<MultipartUpload[]> {
      const uploads: MultipartUpload[] = [];
      let keyMarker = "";
      let idMarker = "";
      for (;;) {
        const query: Record<string, string> = { uploads: "" };
        if (keyMarker) query["key-marker"] = keyMarker;
        if (idMarker) query["upload-id-marker"] = idMarker;
        const xml = await (await send("GET", "", { query })).text();
        for (const block of blocks(xml, "Upload")) {
          uploads.push({
            key: tag(block, "Key") ?? "",
            uploadId: tag(block, "UploadId") ?? "",
            initiated: tag(block, "Initiated") ?? "",
          });
        }
        if (tag(xml, "IsTruncated") !== "true") return uploads;
        keyMarker = tag(xml, "NextKeyMarker") ?? "";
        idMarker = tag(xml, "NextUploadIdMarker") ?? "";
        if (!keyMarker) return uploads;
      }
    },

    /** The object's size, date and metadata, or null if there's no such object. */
    async headObject(key: string): Promise<ObjectInfo | null> {
      const response = await send("HEAD", key, { allow: [404] });
      if (response.status === 404) return null;
      const meta: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        if (name.toLowerCase().startsWith("x-amz-meta-"))
          meta[name.slice(11).toLowerCase()] = value;
      });
      return {
        size: Number(response.headers.get("content-length") ?? 0),
        lastModified: new Date(response.headers.get("last-modified") ?? 0).toISOString(),
        meta,
      };
    },

    /** The first `length` bytes of an object. */
    async readStart(key: string, length: number): Promise<Uint8Array> {
      const response = await send("GET", key, { headers: { range: `bytes=0-${length - 1}` } });
      return new Uint8Array(await response.arrayBuffer()).subarray(0, length);
    },

    /** Copies an object within the bucket, with new headers. False if the source is missing. */
    async copyObject(fromKey: string, toKey: string, headers: ObjectHeaders): Promise<boolean> {
      const response = await send("PUT", toKey, {
        headers: {
          ...objectHeaders(headers),
          "x-amz-copy-source": `/${bucketName}/${fromKey}`,
          "x-amz-metadata-directive": "REPLACE",
        },
        allow: [404],
      });
      if (response.status === 404) {
        await response.body?.cancel();
        return false;
      }
      await xmlOk(response, `copy ${fromKey}`);
      return true;
    },

    /** Deleting something that isn't there is fine. */
    async deleteObject(key: string) {
      const response = await send("DELETE", key, { allow: [404] });
      await response.body?.cancel();
    },

    async listObjects(prefix: string): Promise<ListedObject[]> {
      const objects: ListedObject[] = [];
      let token = "";
      for (;;) {
        const query: Record<string, string> = { "list-type": "2", prefix };
        if (token) query["continuation-token"] = token;
        const xml = await (await send("GET", "", { query })).text();
        for (const block of blocks(xml, "Contents")) {
          objects.push({
            key: tag(block, "Key") ?? "",
            size: Number(tag(block, "Size")),
            lastModified: tag(block, "LastModified") ?? "",
          });
        }
        if (tag(xml, "IsTruncated") !== "true") return objects;
        token = tag(xml, "NextContinuationToken") ?? "";
        if (!token) return objects;
      }
    },
  };
}

export type S3Client = ReturnType<typeof s3Client>;

async function errorFrom(response: Response, what: string): Promise<S3Error> {
  const text = await response.text().catch(() => "");
  const code = tag(text, "Code") ?? `HTTP${response.status}`;
  return new S3Error(
    response.status,
    code,
    `${what}: ${response.status} ${tag(text, "Message") ?? code}`,
  );
}

// S3 answers in XML. These are only ever S3's own simple documents, so a couple of regular
// expressions read them fine (Workers have no XML parser built in).

/** The text of the first <name> element, entities decoded; undefined if there is none. */
export function tag(xml: string, name: string): string | undefined {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);
  return match ? decodeXml(match[1] as string) : undefined;
}

/** The inner XML of every <name> element. */
export function blocks(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g"))].map(
    (m) => m[1] as string,
  );
}

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity: string) => {
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (entity[0] !== "#") return named[entity.toLowerCase()] ?? "";
    return String.fromCodePoint(
      entity[1]?.toLowerCase() === "x"
        ? Number.parseInt(entity.slice(2), 16)
        : Number(entity.slice(1)),
    );
  });
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
