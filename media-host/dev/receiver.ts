// A stand-in for the PHP media host (../web, ../cci-media), for local development and
// tests on machines without PHP. It speaks exactly the same protocol; the contract tests
// (../receiver.test.ts) run against both, so the two can't drift apart.
import { createPublicKey, type KeyObject, verify } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { appendFile, open } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";

const NAME = /^[A-Za-z0-9_-]{22}\.(jpg|mp4|mov)$/;
const PART = /^[A-Za-z0-9_-]{22}\.(jpg|mp4|mov)\.part$/;
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
const TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  mp4: "video/mp4",
  mov: "video/quicktime",
};
// DER header of an Ed25519 public key; the raw 32-byte key follows it.
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export interface ReceiverOptions {
  /** Base64 raw Ed25519 public key (the media host's config.php `public_key`). */
  publicKey: string;
  /** Holds files/, partial/ and trash/. */
  dir: string;
  allowedOrigins: string[];
}

class Failure extends Error {
  readonly status: number;
  readonly extra: Record<string, unknown>;

  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function createReceiver({ publicKey, dir, allowedOrigins }: ReceiverOptions): Server {
  const key: KeyObject = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKey, "base64")]),
    format: "der",
    type: "spki",
  });
  const folder = (name: string) => {
    const path = join(dir, name);
    mkdirSync(path, { recursive: true });
    return path;
  };
  const filePath = (name: string) => join(folder("files"), name);
  const partialPath = (name: string) => join(folder("partial"), `${name}.part`);
  const trashPath = (name: string) => join(folder("trash"), name);
  const size = (path: string) => statSync(path).size;
  // One upload request at a time per file, like the PHP version's flock.
  const locks = new Map<string, Promise<unknown>>();

  function verifyToken(token: string, act: string): Record<string, unknown> {
    const parts = token.trim().split(".");
    if (parts.length !== 2) throw new Failure(401, "Invalid token");
    const [encoded = "", encodedSignature = ""] = parts;
    const signature = Buffer.from(encodedSignature, "base64url");
    if (
      !/^[A-Za-z0-9_-]+$/.test(encoded) ||
      signature.length !== 64 ||
      !verify(null, Buffer.from(encoded, "ascii"), key, signature)
    ) {
      throw new Failure(401, "Invalid token");
    }
    let payload: Record<string, unknown> | null = null;
    try {
      payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    } catch {
      // handled below
    }
    if (payload?.v !== 1 || payload.act !== act) throw new Failure(401, "Invalid token");
    if (!Number.isInteger(payload.exp) || (payload.exp as number) < Date.now() / 1000) {
      throw new Failure(401, "Token expired");
    }
    return payload;
  }

  function validName(name: unknown): string {
    if (typeof name !== "string" || !NAME.test(name)) throw new Failure(400, "Invalid file name");
    return name;
  }

  function looksLike(path: string, ext: string): boolean {
    const head = readFileSync(path).subarray(0, 12);
    if (head.length < 12) return false;
    if (ext === "jpg") return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    const box = head.subarray(4, 8).toString("latin1");
    if (ext === "mp4") return box === "ftyp";
    return ["ftyp", "moov", "mdat", "wide", "free", "skip", "pnot"].includes(box);
  }

  async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      total += (chunk as Buffer).length;
      if (total > limit) {
        req.resume();
        return Buffer.concat([...chunks, chunk as Buffer]);
      }
      chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks);
  }

  async function upload(req: IncomingMessage, url: URL) {
    const ticket = verifyToken(String(req.headers["x-cci-token"] ?? ""), "upload");
    const name = validName(ticket.name);
    const bytes = ticket.bytes;
    if (!Number.isInteger(bytes) || (bytes as number) <= 0)
      throw new Failure(400, "Invalid ticket");
    const total = bytes as number;
    const final = filePath(name);
    const partial = partialPath(name);
    if (existsSync(final)) {
      return [
        req.method === "POST" ? 409 : 200,
        { received: size(final), complete: true },
      ] as const;
    }
    if (req.method === "GET") {
      return [200, { received: existsSync(partial) ? size(partial) : 0, complete: false }] as const;
    }
    if (req.method !== "POST") throw new Failure(405, "Method not allowed");
    const offsetText = url.searchParams.get("offset") ?? "";
    if (!/^\d+$/.test(offsetText)) throw new Failure(400, "Missing offset");
    const offset = Number(offsetText);

    const previous = locks.get(name) ?? Promise.resolve();
    const work = previous.then(async () => {
      if (!existsSync(partial)) writeFileSync(partial, "");
      let received = size(partial);
      if (received > total) {
        writeFileSync(partial, "");
        throw new Failure(409, "Upload was corrupt; start again", { received: 0, complete: false });
      }
      if (offset !== received) {
        throw new Failure(409, "Wrong offset", { received, complete: false });
      }
      const allowed = Math.min(MAX_CHUNK_BYTES, total - received);
      const body = await readBody(req, allowed);
      if (body.length > allowed) {
        throw new Failure(413, "Too much data", { received, complete: false });
      }
      await appendFile(partial, body);
      received += body.length;
      if (received < total) return [200, { received, complete: false }] as const;
      if (!looksLike(partial, name.split(".")[1] ?? "")) {
        rmSync(partial);
        throw new Failure(415, "Not a valid photo or video", { received: 0, complete: false });
      }
      renameSync(partial, final);
      return [200, { received, complete: true }] as const;
    });
    locks.set(
      name,
      work.catch(() => undefined),
    );
    return work;
  }

  function list(value: unknown, max: number): unknown[] {
    if (!Array.isArray(value) || value.length > max) throw new Failure(400, "Invalid request");
    return value;
  }

  function entries(path: string, pattern: RegExp) {
    return readdirSync(path).filter((entry) => pattern.test(entry));
  }

  function readNote(path: string): { trashedAt?: string; meta?: unknown } | null {
    try {
      return JSON.parse(readFileSync(`${path}.json`, "utf8"));
    } catch {
      return null;
    }
  }

  async function admin(req: IncomingMessage) {
    if (req.method !== "POST") throw new Failure(405, "Method not allowed");
    const body = await readBody(req, 256 * 1024);
    const request = verifyToken(body.toString("utf8"), "admin");
    switch (request.op) {
      case "stat": {
        const files: Record<string, { bytes: number } | null> = {};
        for (const raw of list(request.names, 100)) {
          const name = validName(raw);
          files[name] = existsSync(filePath(name)) ? { bytes: size(filePath(name)) } : null;
        }
        return [200, { files }] as const;
      }
      case "trash": {
        const trashed: string[] = [];
        const missing: string[] = [];
        for (const item of list(request.items, 100)) {
          const entry = (item ?? {}) as { name?: unknown; meta?: unknown };
          const name = validName(entry.name);
          const meta = entry.meta && typeof entry.meta === "object" ? entry.meta : null;
          rmSync(partialPath(name), { force: true });
          if (!existsSync(filePath(name))) {
            missing.push(name);
            continue;
          }
          const to = trashPath(name);
          renameSync(filePath(name), to);
          const now = new Date();
          utimesSync(to, now, now);
          const trashedAt = `${now.toISOString().slice(0, 19)}Z`;
          writeFileSync(`${to}.json`, JSON.stringify({ trashedAt, meta }));
          trashed.push(name);
        }
        return [200, { trashed, missing }] as const;
      }
      case "list-trash": {
        const items = entries(folder("trash"), NAME).map((name) => {
          const path = trashPath(name);
          const note = readNote(path);
          return {
            name,
            bytes: size(path),
            trashedAt: note?.trashedAt ?? `${statSync(path).mtime.toISOString().slice(0, 19)}Z`,
            meta: note?.meta ?? null,
          };
        });
        return [200, { items }] as const;
      }
      case "restore": {
        const name = validName(request.name);
        const from = trashPath(name);
        if (!existsSync(from)) throw new Failure(404, "Not in the trash");
        if (existsSync(filePath(name))) throw new Failure(409, "Already restored");
        const note = readNote(from);
        renameSync(from, filePath(name));
        rmSync(`${from}.json`, { force: true });
        return [200, { name, meta: note?.meta ?? null }] as const;
      }
      case "purge": {
        const { trashSeconds, partialSeconds } = request;
        if (
          !Number.isInteger(trashSeconds) ||
          !Number.isInteger(partialSeconds) ||
          Math.min(trashSeconds as number, partialSeconds as number) < 3600
        ) {
          throw new Failure(400, "Invalid request");
        }
        const now = Date.now() / 1000;
        const age = (path: string) => now - statSync(path).mtimeMs / 1000;
        let trashPurged = 0;
        for (const name of entries(folder("trash"), NAME)) {
          const path = trashPath(name);
          if (age(path) >= (trashSeconds as number)) {
            rmSync(path);
            rmSync(`${path}.json`, { force: true });
            trashPurged++;
          }
        }
        let partialsPurged = 0;
        for (const entry of entries(folder("partial"), PART)) {
          const path = join(folder("partial"), entry);
          if (age(path) >= (partialSeconds as number)) {
            rmSync(path);
            partialsPurged++;
          }
        }
        return [200, { trashPurged, partialsPurged }] as const;
      }
      default:
        throw new Failure(400, "Unknown operation");
    }
  }

  async function serveFile(res: ServerResponse, name: string) {
    if (!NAME.test(name) || !existsSync(filePath(name))) {
      res.writeHead(404).end();
      return;
    }
    const handle = await open(filePath(name));
    try {
      res.writeHead(200, {
        "content-type": TYPES[name.split(".")[1] ?? ""] ?? "application/octet-stream",
        "content-length": size(filePath(name)),
        "x-content-type-options": "nosniff",
      });
      res.end(await handle.readFile());
    } finally {
      await handle.close();
    }
  }

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://receiver");
    const json = (status: number, body: unknown) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      res.end(JSON.stringify(body));
    };
    try {
      if (url.pathname === "/upload.php") {
        const origin = req.headers.origin ?? "";
        res.setHeader("vary", "Origin");
        if (allowedOrigins.includes(origin)) {
          res.setHeader("access-control-allow-origin", origin);
          res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
          res.setHeader("access-control-allow-headers", "Content-Type, X-CCI-Token");
          res.setHeader("access-control-max-age", "86400");
        }
        if (req.method === "OPTIONS") {
          res.writeHead(204).end();
          return;
        }
        const [status, body] = await upload(req, url);
        json(status, body);
      } else if (url.pathname === "/admin.php") {
        const [status, body] = await admin(req);
        json(status, body);
      } else if (url.pathname.startsWith("/files/") && req.method === "GET") {
        await serveFile(res, url.pathname.slice("/files/".length));
      } else {
        res.writeHead(404).end();
      }
    } catch (err) {
      if (err instanceof Failure) json(err.status, { error: err.message, ...err.extra });
      else {
        console.error(err);
        json(500, { error: "Internal error" });
      }
    }
  });
}
