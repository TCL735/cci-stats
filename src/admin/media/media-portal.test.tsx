// The portal's photo and video screens, through the real router and pages. The admin API is
// faked at fetch; preparing files (canvas, video decoding) and the media host are faked too.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminMedia } from "../../../shared/schema";
import { fakeApi, me, renderAt, savedMedia, savedSession, type, venues } from "../test-helpers";

vi.mock("./prepare", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./prepare")>();
  return {
    ...actual,
    prepareFile: vi.fn(async (file: File) => {
      if (file.name.endsWith(".txt"))
        throw new actual.PrepareError("Only photos and videos can be added.");
      const video = file.type.startsWith("video/");
      return {
        kind: video ? "video" : "photo",
        contentType: video ? "video/quicktime" : "image/jpeg",
        blob: file,
        width: 100,
        height: 80,
        durationSeconds: video ? 21.5 : null,
        takenAt: "2026-12-05T22:10:00-08:00",
      };
    }),
  };
});
// The media host accepts every piece and the file is whole after one.
vi.mock("./transport", () => ({
  sendChunk: vi.fn(async ({ offset, body }: { offset: number; body: Blob }) => ({
    status: 200,
    body: { received: offset + body.size, complete: true },
  })),
  uploadStatus: vi.fn(),
}));

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

const photoFile = (name = "rack.jpg") =>
  new File([new Uint8Array(500)], name, { type: "image/jpeg" });
/** Picks files with the Add button, once it's there (after the list has loaded). */
async function pick(files: File[]) {
  const input = await screen.findByLabelText("＋ Add photos or videos");
  fireEvent.change(input, { target: { files } });
}

/** A fake media list for session `sessionId`, with the calls to add, finish and order it. */
function mediaApi(sessionId: number, stored: AdminMedia[], { failComplete = 0 } = {}) {
  let created = 0;
  let failures = failComplete;
  return {
    [`GET /sessions/${sessionId}/media`]: () => stored,
    [`POST /sessions/${sessionId}/media`]: (body: unknown) => {
      const id = `new${created++}`.padEnd(22, "x");
      const item = savedMedia({ id, sessionId, status: "pending", sortOrder: stored.length });
      stored.push(item);
      const bytes = (body as { bytes: number }).bytes;
      return {
        media: item,
        upload: {
          url: "https://media.cci.vegas/upload.php",
          token: "t",
          bytes,
          chunkBytes: 4_194_304,
          expiresAt: "2026-12-06T12:00:00.000Z",
        },
      };
    },
    ...Object.fromEntries(
      Array.from({ length: 5 }, (_, n) => {
        const id = `new${n}`.padEnd(22, "x");
        return [
          `POST /media/${id}/complete`,
          () => {
            if (failures-- > 0) {
              return new Response(JSON.stringify({ error: "The upload isn't finished yet" }), {
                status: 409,
                headers: { "content-type": "application/json" },
              });
            }
            const item = stored.find((m) => m.id === id);
            if (item) item.status = "ready";
            return item;
          },
        ];
      }),
    ),
    [`GET /media/${"new0".padEnd(22, "x")}/upload`]: () => ({
      url: "https://media.cci.vegas/upload.php",
      token: "t2",
      bytes: 500,
      chunkBytes: 4_194_304,
      expiresAt: "2026-12-06T12:00:00.000Z",
    }),
  };
}

describe("a saved session's photos and videos", () => {
  function editApi(stored: AdminMedia[], extra: Record<string, (body: unknown) => unknown> = {}) {
    return fakeApi({
      "GET /me": () => me({ mediaUploads: true }),
      "GET /sessions/100": () => savedSession(),
      "GET /venues": () => venues,
      ...mediaApi(100, stored),
      ...extra,
    });
  }

  it("shows them, and uploads new ones straight away", async () => {
    const stored = [
      savedMedia(),
      savedMedia({ id: "b".repeat(22), kind: "video", durationSeconds: 21.5, sortOrder: 1 }),
    ];
    const calls = editApi(stored);
    renderAt("/admin/sessions/100");

    const section = (await screen.findByRole("heading", { name: "Photos and videos" }))
      .parentElement as HTMLElement;
    expect(
      await within(section).findByAltText("photo, taken Dec 5, 2026, 10:10 PM"),
    ).toHaveAttribute("src", stored[0]?.url);
    expect(within(section).getByText("▶ Video 0:22")).toBeInTheDocument();
    expect(within(section).getAllByText("Taken Dec 5, 2026, 10:10 PM")).toHaveLength(2);

    await pick([photoFile()]);
    await waitFor(() =>
      expect(within(section).getAllByRole("button", { name: "Remove" })).toHaveLength(3),
    );
    const post = calls.find((c) => c.method === "POST" && c.path === "/sessions/100/media");
    expect(post?.body).toEqual({
      contentType: "image/jpeg",
      bytes: 500,
      width: 100,
      height: 80,
      durationSeconds: null,
      takenAt: "2026-12-05T22:10:00-08:00",
    });
    expect(calls.some((c) => c.path === `/media/${"new0".padEnd(22, "x")}/complete`)).toBe(true);
    expect(stored[2]?.status).toBe("ready");
  });

  it("removes one after asking, and reorders them", async () => {
    const stored = [savedMedia(), savedMedia({ id: "b".repeat(22), kind: "video", sortOrder: 1 })];
    const calls = editApi(stored, {
      [`DELETE /media/${"a".repeat(22)}`]: () => new Response(null, { status: 204 }),
      "PUT /sessions/100/media/order": (body) => {
        const ids = (body as { ids: string[] }).ids;
        return ids.map((id, i) => ({ ...stored.find((m) => m.id === id), sortOrder: i }));
      },
    });
    renderAt("/admin/sessions/100");
    await screen.findByRole("heading", { name: "Photos and videos" });

    fireEvent.click(await screen.findByRole("button", { name: "Move this video earlier" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        ids: ["b".repeat(22), "a".repeat(22)],
      }),
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[1] as HTMLElement);
    expect(screen.getByText("Remove this photo?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    expect(calls.find((c) => c.method === "DELETE")?.path).toBe(`/media/${"a".repeat(22)}`);
  });

  it("explains files it can't take", async () => {
    editApi([]);
    renderAt("/admin/sessions/100");
    await screen.findByRole("heading", { name: "Photos and videos" });
    await pick([new File(["hello"], "notes.txt", { type: "text/plain" })]);
    expect(await screen.findByText("Only photos and videos can be added.")).toBeInTheDocument();
  });

  it("isn't there until uploads are set up", async () => {
    const calls = fakeApi({
      "GET /me": () => me(),
      "GET /sessions/100": () => savedSession(),
      "GET /venues": () => venues,
    });
    renderAt("/admin/sessions/100");
    await screen.findByRole("heading", { name: "Edit session" });
    expect(screen.queryByRole("heading", { name: "Photos and videos" })).toBeNull();
    expect(calls.some((c) => c.path.includes("/media"))).toBe(false);
  });
});

describe("photos and videos when logging a session", () => {
  function logApi(stored: AdminMedia[], options: { failComplete?: number } = {}) {
    return fakeApi({
      "GET /me": () => me({ mediaUploads: true }),
      "GET /venues": () => venues,
      "GET /personas/1/sessions": () => [savedSession()],
      "POST /personas/1/sessions": (body) => savedSession({ ...(body as object), id: 101 }),
      ...mediaApi(101, stored, options),
    });
  }

  async function fillAndSave() {
    type("Date", "2026-12-05");
    type("Location", "Aria");
    type("Game", "$25 Craps");
    type("Buy-in ($)", "1000");
    type("Color up ($)", "2400");
    fireEvent.click(screen.getByRole("button", { name: "Save session" }));
    await screen.findByRole("heading", { name: "Saved" });
  }

  it("takes them with the form and uploads them once the session is saved", async () => {
    const stored: AdminMedia[] = [];
    const calls = logApi(stored);
    renderAt("/admin/log?tracker=1");
    await screen.findByRole("heading", { name: "Log a session" });
    await pick([
      photoFile("rack.jpg"),
      new File([new Uint8Array(900)], "colorup.mov", { type: "video/quicktime" }),
    ]);
    expect(await screen.findAllByText("Ready to upload")).toHaveLength(2);
    expect(calls.some((c) => c.path.includes("/media"))).toBe(false); // nothing sent before Save

    await fillAndSave();
    expect(await screen.findByText("All uploaded.")).toBeInTheDocument();
    const posts = calls.filter((c) => c.method === "POST" && c.path === "/sessions/101/media");
    expect(posts.map((c) => (c.body as { contentType: string }).contentType)).toEqual([
      "image/jpeg",
      "video/quicktime",
    ]);
    expect(stored.map((m) => m.status)).toEqual(["ready", "ready"]);
    expect(screen.getByRole("button", { name: "Log another session" })).toBeEnabled();
  });

  it("offers to try again when an upload doesn't finish", async () => {
    const stored: AdminMedia[] = [];
    logApi(stored, { failComplete: 1 });
    renderAt("/admin/log?tracker=1");
    await screen.findByRole("heading", { name: "Log a session" });
    await pick([photoFile()]);
    await screen.findByText("Ready to upload");
    await fillAndSave();

    expect(await screen.findByText(/1 didn't upload/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("All uploaded.")).toBeInTheDocument();
    expect(stored).toHaveLength(1); // the same item, resumed, not a second copy
  });

  it("isn't offered until uploads are set up", async () => {
    fakeApi({
      "GET /me": () => me(),
      "GET /venues": () => venues,
      "GET /personas/1/sessions": () => [],
    });
    renderAt("/admin/log?tracker=1");
    await screen.findByRole("heading", { name: "Log a session" });
    expect(screen.queryByLabelText("＋ Add photos or videos")).toBeNull();
  });
});
