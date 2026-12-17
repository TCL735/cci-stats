// Contract tests for the media host. The same tests run against the real PHP receiver
// (web/, cci-media/) whenever PHP is installed (always in CI) and against the Node stand-in
// (dev/receiver.ts), and drive both with the Worker's own client (worker/media/host.ts): a
// token the Worker signs is one the server accepts, and the two receivers behave alike.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateMediaKey } from "../scripts/media-key.ts";
import { type MediaHost, mediaHost } from "../worker/media/host";
import { signToken } from "../worker/media/token";
import { createReceiver } from "./dev/receiver.ts";

const SITE = "https://cci.vegas";
const { privateKey, publicKey } = generateMediaKey();
const later = () => Math.floor(Date.now() / 1000) + 600;

interface Target {
  origin: string;
  /** Where finished files, unfinished uploads and the trash end up. */
  files: string;
  partial: string;
  trash: string;
  stop(): Promise<void>;
}

async function startNode(): Promise<Target> {
  const dir = mkdtempSync(join(tmpdir(), "cci-media-node-"));
  const server = createReceiver({ publicKey, dir, allowedOrigins: [SITE] });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    files: join(dir, "files"),
    partial: join(dir, "partial"),
    trash: join(dir, "trash"),
    async stop() {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** The PHP receiver, laid out as on the server: web root and cci-media side by side. */
async function startPhp(): Promise<Target> {
  const root = mkdtempSync(join(tmpdir(), "cci-media-php-"));
  const web = join(root, "media.cci.vegas");
  const home = join(root, "cci-media");
  cpSync(join(import.meta.dirname, "web"), web, { recursive: true });
  cpSync(join(import.meta.dirname, "cci-media"), home, { recursive: true });
  const config = {
    public_key: publicKey,
    files_dir: join(web, "files"),
    partial_dir: join(home, "partial"),
    trash_dir: join(home, "trash"),
    allowed_origins: [SITE],
  };
  const php = (value: unknown): string =>
    Array.isArray(value)
      ? `[${value.map(php).join(", ")}]`
      : value && typeof value === "object"
        ? `[${Object.entries(value)
            .map(([k, v]) => `${php(k)} => ${php(v)}`)
            .join(", ")}]`
        : `'${String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  writeFileSync(join(home, "config.php"), `<?php\nreturn ${php(config)};\n`);

  const port = await freePort();
  const server: ChildProcess = spawn("php", ["-S", `127.0.0.1:${port}`, "-t", web], {
    stdio: "ignore",
  });
  const origin = `http://127.0.0.1:${port}`;
  let probe = "";
  for (let i = 0; i < 50 && !probe; i++) {
    try {
      probe = await (await fetch(`${origin}/upload.php`)).text();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  // Without a ticket the receiver must refuse in JSON. Anything else (a PHP warning or error
  // printed into the page) would break every test below, so show it in full instead.
  if (probe !== '{"error":"Invalid token"}') {
    server.kill();
    throw new Error(`The PHP receiver answered unexpectedly:\n${probe.slice(0, 2000)}`);
  }
  return {
    origin,
    files: config.files_dir,
    partial: config.partial_dir,
    trash: config.trash_dir,
    async stop() {
      server.kill();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

// PHP with sodium (for Ed25519). CI must have it, so the PHP receiver is never silently skipped.
const php = spawnSync("php", ["-r", "exit(extension_loaded('sodium') ? 0 : 3);"]);
const phpReady = !php.error && php.status === 0;
if (!phpReady && process.env.CI) {
  throw new Error("CI needs PHP 8.1+ with the sodium extension to test the media host");
}
const targets: [string, () => Promise<Target>][] = [["Node stand-in", startNode]];
if (phpReady) targets.push(["PHP receiver", startPhp]);

function randomName(ext: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `${Buffer.from(bytes).toString("base64url")}.${ext}`;
}

/** Bytes that start like a real file of that type. */
function fakeFile(ext: "jpg" | "mp4" | "mov", size: number): Uint8Array {
  const data = new Uint8Array(randomBytes(size));
  const head =
    ext === "jpg"
      ? [0xff, 0xd8, 0xff, 0xe1]
      : [0, 0, 0, 0x14, ...Buffer.from("ftyp"), ...Buffer.from(ext === "mp4" ? "isom" : "qt  ")];
  data.set(head);
  return data;
}

describe.each(targets)("media host (%s)", (_label, start) => {
  let target: Target;
  let host: MediaHost;

  beforeAll(async () => {
    target = await start();
    const configured = mediaHost({ MEDIA_ORIGIN: target.origin, MEDIA_SIGNING_KEY: privateKey });
    if (!configured) throw new Error("media host not configured");
    host = configured;
  }, 20_000);
  afterAll(() => target?.stop());

  const send = (ticket: { url: string; token: string }, body: Uint8Array, offset: number) =>
    fetch(`${ticket.url}?offset=${offset}`, {
      method: "POST",
      headers: { "x-cci-token": ticket.token, "content-type": "application/octet-stream" },
      body,
    });

  async function upload(name: string, data: Uint8Array) {
    const ticket = await host.uploadTicket(name, data.length);
    const response = await send(ticket, data, 0);
    expect(await response.json()).toEqual({ received: data.length, complete: true });
  }

  it("receives a photo in pieces, tells where to resume, and serves it once whole", async () => {
    const data = fakeFile("jpg", 300_000);
    const name = randomName("jpg");
    const ticket = await host.uploadTicket(name, data.length);

    let response = await send(ticket, data.subarray(0, 100_000), 0);
    expect(await response.json()).toEqual({ received: 100_000, complete: false });
    // The same piece again (say the reply was lost): refused, with where to carry on.
    response = await send(ticket, data.subarray(0, 100_000), 0);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ received: 100_000, complete: false });
    response = await fetch(ticket.url, { headers: { "x-cci-token": ticket.token } });
    expect(await response.json()).toEqual({ received: 100_000, complete: false });
    expect(await host.stat([name])).toEqual({ [name]: null }); // not served while partial

    response = await send(ticket, data.subarray(100_000), 100_000);
    expect(await response.json()).toEqual({ received: 300_000, complete: true });
    const served = await fetch(host.fileUrl(name));
    expect(served.status).toBe(200);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(data);
    expect(await host.stat([name])).toEqual({ [name]: { bytes: 300_000 } });

    // A finished file is never written again.
    response = await send(ticket, data.subarray(0, 10), 0);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ complete: true });
  });

  it("accepts MP4 and QuickTime videos", async () => {
    for (const ext of ["mp4", "mov"] as const) {
      const name = randomName(ext);
      await upload(name, fakeFile(ext, 5000));
      expect(await host.stat([name])).toEqual({ [name]: { bytes: 5000 } });
    }
  });

  it("refuses a file that isn't what its name says, leaving nothing behind", async () => {
    const name = randomName("jpg");
    const ticket = await host.uploadTicket(name, 2000);
    const response = await send(ticket, fakeFile("mp4", 2000), 0);
    expect(response.status).toBe(415);
    expect(await host.stat([name])).toEqual({ [name]: null });
    expect(existsSync(join(target.partial, `${name}.part`))).toBe(false);
  });

  it("refuses more data than the ticket allows, and pieces over 8 MB", async () => {
    const name = randomName("jpg");
    const small = await host.uploadTicket(name, 1000);
    let response = await send(small, fakeFile("jpg", 1001), 0);
    expect(response.status).toBe(413);
    response = await fetch(small.url, { headers: { "x-cci-token": small.token } });
    expect(await response.json()).toEqual({ received: 0, complete: false });

    const big = await host.uploadTicket(randomName("mp4"), 9 * 1024 * 1024);
    response = await send(big, fakeFile("mp4", 8 * 1024 * 1024 + 1), 0);
    expect(response.status).toBe(413);
  });

  it("refuses requests without a valid ticket", async () => {
    const name = randomName("jpg");
    const ticket = await host.uploadTicket(name, 100);
    const [payload = "", signature = ""] = ticket.token.split(".");
    const flipped = signature[10] === "A" ? "B" : "A";
    const other = generateMediaKey().privateKey;
    const bad = {
      "no ticket": "",
      "a tampered signature": `${payload}.${signature.slice(0, 10)}${flipped}${signature.slice(11)}`,
      "a tampered payload": `${payload.slice(0, -2)}xx.${signature}`,
      "another key's ticket": await signToken(other, {
        act: "upload",
        name,
        bytes: 100,
        exp: later(),
      }),
      "an expired ticket": await signToken(privateKey, {
        act: "upload",
        name,
        bytes: 100,
        exp: Math.floor(Date.now() / 1000) - 5,
      }),
      "an admin token": await signToken(privateKey, {
        act: "admin",
        op: "stat",
        names: [name],
        exp: later(),
      }),
    };
    for (const [label, token] of Object.entries(bad)) {
      const response = await send({ url: ticket.url, token }, fakeFile("jpg", 100), 0);
      expect(response.status, label).toBe(401);
    }
    // ...and an upload ticket is no good for housekeeping.
    const response = await fetch(`${target.origin}/admin.php`, {
      method: "POST",
      body: ticket.token,
    });
    expect(response.status).toBe(401);
  });

  it("only ever writes files with names it would produce", async () => {
    const names = ["../../evil.jpg", "shell.php", `${"a".repeat(22)}.php`, `${"a".repeat(21)}.jpg`];
    for (const name of names) {
      const token = await signToken(privateKey, { act: "upload", name, bytes: 10, exp: later() });
      const response = await send(
        { url: `${target.origin}/upload.php`, token },
        fakeFile("jpg", 10),
        0,
      );
      expect(response.status, name).toBe(400);
    }
  });

  it("lets only cci.vegas upload from a browser", async () => {
    const preflight = (origin: string) =>
      fetch(`${target.origin}/upload.php`, {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type,x-cci-token",
        },
      });
    const allowed = await preflight(SITE);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(allowed.headers.get("access-control-allow-headers")).toMatch(/x-cci-token/i);
    const other = await preflight("https://evil.example");
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("trashes, lists and restores files, keeping a note to restore each by", async () => {
    const kept = randomName("jpg");
    await upload(kept, fakeFile("jpg", 1234));
    const unfinished = randomName("mp4");
    const ticket = await host.uploadTicket(unfinished, 5000);
    await send(ticket, fakeFile("mp4", 5000).subarray(0, 100), 0);
    const neverStarted = randomName("mov");

    const result = await host.trash([
      { name: kept, meta: { session_id: 7, kind: "photo" } },
      { name: unfinished, meta: {} },
      { name: neverStarted, meta: {} },
    ]);
    expect(result).toEqual({ trashed: [kept], missing: [unfinished, neverStarted] });
    expect(existsSync(join(target.partial, `${unfinished}.part`))).toBe(false);
    expect((await fetch(host.fileUrl(kept))).status).toBe(404);
    expect(await host.listTrash()).toContainEqual({
      name: kept,
      bytes: 1234,
      trashedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
      meta: { session_id: 7, kind: "photo" },
    });

    expect(await host.restore(kept)).toEqual({ session_id: 7, kind: "photo" });
    expect((await fetch(host.fileUrl(kept))).status).toBe(200);
    expect((await host.listTrash()).map((item) => item.name)).not.toContain(kept);
    await expect(host.restore(kept)).rejects.toMatchObject({ status: 404 });
  });

  it("purges trash and unfinished uploads once they're old enough", async () => {
    const old = randomName("jpg");
    await upload(old, fakeFile("jpg", 500));
    await host.trash([{ name: old, meta: {} }]);
    const recent = randomName("jpg");
    await upload(recent, fakeFile("jpg", 500));
    await host.trash([{ name: recent, meta: {} }]);
    const stuck = randomName("mp4");
    await send(await host.uploadTicket(stuck, 5000), fakeFile("mp4", 5000).subarray(0, 100), 0);

    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    utimesSync(join(target.trash, old), eightDaysAgo, eightDaysAgo);
    utimesSync(join(target.partial, `${stuck}.part`), eightDaysAgo, eightDaysAgo);

    const purged = await host.purge({ trashSeconds: 7 * 24 * 3600, partialSeconds: 24 * 3600 });
    expect(purged.trashPurged).toBeGreaterThanOrEqual(1);
    expect(purged.partialsPurged).toBeGreaterThanOrEqual(1);
    const left = (await host.listTrash()).map((item) => item.name);
    expect(left).not.toContain(old);
    expect(left).toContain(recent);
    expect(existsSync(join(target.partial, `${stuck}.part`))).toBe(false);

    // Never anything younger than an hour, whatever the request says.
    await expect(host.purge({ trashSeconds: 60, partialSeconds: 60 })).rejects.toMatchObject({
      status: 502,
    });
  });
});
