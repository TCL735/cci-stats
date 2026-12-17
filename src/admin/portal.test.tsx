// Admin portal tests: the real router and pages, with the admin API faked at fetch.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminPersona, AdminSession, MeResponse } from "../../shared/schema";
import { routes } from "../router";

const loneWolf: AdminPersona = {
  id: 1,
  slug: "ten-ton",
  displayName: "Lone Wolf",
  bio: "Solo play.",
  winColor: "#00ff00",
  lossColor: "#ff00ff",
  isPublic: true,
  sortOrder: 1,
  seasons: [{ year: 2026, sessions: 1, trips: 1, netCents: 50_000 }],
  hiddenSeasons: [],
  managers: [],
};
const slots: AdminPersona = {
  ...loneWolf,
  id: 4,
  slug: "slots",
  displayName: "Slots",
  isPublic: false,
  seasons: [],
};

function savedSession(overrides: Partial<AdminSession> = {}): AdminSession {
  return {
    id: 100,
    personaId: 1,
    date: "2026-12-05",
    venue: "Aria",
    rewardsProgram: "MGM",
    game: "$25 Craps",
    featureBet: null,
    buyInCents: 100_000,
    colorUpCents: 150_000,
    durationMinutes: null,
    crew: null,
    dealerGrade: null,
    floorGrade: null,
    bonus: null,
    notes: null,
    isPublic: true,
    ...overrides,
  };
}

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/**
 * A fake admin API. `routes` maps "METHOD /path" to a handler returning a Response
 * (or a JSON body for 200). Every call is recorded.
 */
function fakeApi(handlers: Record<string, (body: unknown) => Response | unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      const path = url.replace(/^\/api\/admin/, "");
      const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, path, body });
      const handler = handlers[`${method} ${path}`];
      if (!handler) {
        return new Response(JSON.stringify({ error: "Not found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      const result = handler(body);
      return result instanceof Response
        ? result
        : new Response(JSON.stringify(result), {
            status: method === "POST" ? 201 : 200,
            headers: { "content-type": "application/json" },
          });
    }),
  );
  return calls;
}

const me = (overrides: Partial<MeResponse> = {}): MeResponse => ({
  email: "admin@example.com",
  isAdmin: true,
  personas: [loneWolf, slots],
  ...overrides,
});

const venues = [
  { id: 1, name: "Aria", rewardsProgram: "MGM" },
  { id: 2, name: "Caesars Palace", rewardsProgram: "CET" },
];

function renderAt(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

const field = (name: string | RegExp) => screen.getByLabelText(name);
const type = (name: string | RegExp, value: string) =>
  fireEvent.change(field(name), { target: { value } });

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("signing in", () => {
  it("asks to sign in when the API says the sign-in is missing", async () => {
    fakeApi({
      "GET /me": () =>
        new Response(JSON.stringify({ error: "Sign in required" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
    });
    renderAt("/admin");
    expect(
      await screen.findByRole("heading", { name: "Sign in to manage the trackers" }),
    ).toBeInTheDocument();
    // A plain link: a full page load, which is what lets Cloudflare Access sign you in.
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/");
  });

  it("treats Cloudflare Access's redirect to its login page as signed out", async () => {
    fakeApi({
      "GET /me": () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://team.cloudflareaccess.com/login" },
        }),
    });
    renderAt("/admin/log");
    expect(
      await screen.findByRole("heading", { name: "Sign in to manage the trackers" }),
    ).toBeInTheDocument();
  });
});

describe("admin home", () => {
  it("shows who's signed in, a big Log button and every tracker", async () => {
    fakeApi({ "GET /me": () => me() });
    renderAt("/admin");
    expect(await screen.findByRole("link", { name: "＋ Log a session" })).toHaveAttribute(
      "href",
      "/admin/log",
    );
    expect(screen.getByText("admin@example.com")).toBeInTheDocument();
    const wolf = screen.getByRole("link", { name: /Lone Wolf/ });
    expect(wolf).toHaveAttribute("href", "/admin/trackers/1");
    expect(within(wolf).getByText("+$500")).toBeInTheDocument();
    const slotsCard = screen.getByRole("link", { name: /Slots/ });
    expect(within(slotsCard).getByText("Hidden from the site")).toBeInTheDocument();
    expect(within(slotsCard).getByText("No sessions yet")).toBeInTheDocument();
  });

  it("keeps normal case, unlike the public site, under the same capitalized menu bar", async () => {
    fakeApi({ "GET /me": () => me() });
    renderAt("/admin");
    await screen.findByRole("link", { name: "＋ Log a session" });
    expect(screen.getByRole("main")).not.toHaveClass("uppercase");
    expect(screen.getByRole("banner")).toHaveClass("uppercase");
  });

  it("tells someone with no trackers what to do", async () => {
    fakeApi({ "GET /me": () => me({ isAdmin: false, personas: [], email: "new@example.com" }) });
    renderAt("/admin");
    expect(await screen.findByText(/isn't linked to a tracker yet/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "New tracker" })).toBeNull();
  });
});

describe("logging a session", () => {
  function sessionApi(overrides: Record<string, (body: unknown) => unknown> = {}) {
    const stored: AdminSession[] = [savedSession()];
    const calls = fakeApi({
      "GET /me": () => me(),
      "GET /venues": () => venues,
      "GET /personas/1/sessions": () => stored,
      "POST /personas/1/sessions": (body) => {
        const created = savedSession({ ...(body as object), id: 101 });
        stored.push(created);
        return created;
      },
      ...overrides,
    });
    return calls;
  }

  it("sends dollars as cents, then shows the day's and the season's totals", async () => {
    const calls = sessionApi();
    renderAt("/admin/log?tracker=1");
    await screen.findByRole("heading", { name: "Log a session" });
    expect(field("Tracker")).toHaveValue("1");

    type("Date", "2026-12-05");
    type("Location", "Caesars Palace");
    type("Game", "$25 Crapless");
    type("Buy-in ($)", "1,000");
    type("Color up ($)", "$1250.50");
    expect(screen.getByText("+$250.50")).toBeInTheDocument(); // live win/loss
    fireEvent.click(screen.getByRole("button", { name: "Save session" }));

    expect(await screen.findByRole("heading", { name: "Saved" })).toBeInTheDocument();
    const post = calls.find((c) => c.method === "POST");
    expect(post?.body).toMatchObject({
      date: "2026-12-05",
      venue: "Caesars Palace",
      game: "$25 Crapless",
      buyInCents: 100_000,
      colorUpCents: 125_050,
      isPublic: true,
    });
    // That day: the earlier +$500 session plus this +$250.50 one.
    const dayTotal = await screen.findByText("That day");
    expect(dayTotal.nextElementSibling).toHaveTextContent("+$750.50 over 2 sessions");
    expect(sessionStorage.getItem("cci-admin:log-draft")).toBeNull();
  });

  it("points out every missing or wrong field instead of saving", async () => {
    const calls = sessionApi();
    renderAt("/admin/log");
    await screen.findByRole("heading", { name: "Log a session" });
    type("Buy-in ($)", "lots");
    fireEvent.click(screen.getByRole("button", { name: "Save session" }));

    expect(await screen.findByText("Where did you play?")).toBeInTheDocument();
    expect(screen.getByText("What did you play?")).toBeInTheDocument();
    expect(screen.getByText(/Enter the buy-in in dollars/)).toBeInTheDocument();
    expect(field("Location")).toHaveAttribute("aria-invalid", "true");
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("warns about a likely typo in a location name", async () => {
    sessionApi();
    renderAt("/admin/log");
    await screen.findByRole("heading", { name: "Log a session" });
    type("Location", "Ceasars Palace");
    fireEvent.click(screen.getByRole("button", { name: "Caesars Palace" }));
    expect(field("Location")).toHaveValue("Caesars Palace");
  });

  it("keeps the entry on the device when the sign-in has expired", async () => {
    sessionApi({
      "POST /personas/1/sessions": () => new Response(null, { status: 302 }),
    });
    renderAt("/admin/log");
    await screen.findByRole("heading", { name: "Log a session" });
    type("Location", "Aria");
    type("Game", "$25 Craps");
    type("Buy-in ($)", "500");
    type("Color up ($)", "0");
    fireEvent.click(screen.getByRole("button", { name: "Save session" }));

    expect(await screen.findByText("Your sign-in has expired.")).toBeInTheDocument();
    expect(screen.getByText(/What you typed is kept on this device/)).toBeInTheDocument();
    const draft = JSON.parse(sessionStorage.getItem("cci-admin:log-draft") ?? "{}");
    expect(draft.values).toMatchObject({ venue: "Aria", buyIn: "500", colorUp: "0" });
  });
});

describe("a tracker's sessions", () => {
  it("lists a season's trips and hides a session", async () => {
    const calls = fakeApi({
      "GET /me": () => me(),
      "GET /personas/1/sessions": () => [savedSession({ notes: "hot table" })],
      "PATCH /sessions/100": () => savedSession({ isPublic: false }),
    });
    renderAt("/admin/trackers/1?year=2026");
    expect(await screen.findByRole("heading", { name: /Lone Wolf/ })).toBeInTheDocument();
    expect(screen.getByText("hot table")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute(
      "href",
      "/admin/sessions/100",
    );

    fireEvent.click(screen.getByRole("button", { name: "Hide the Aria session" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ isPublic: false }),
    );
  });

  it("shows a friendly page for a tracker that isn't yours", async () => {
    fakeApi({ "GET /me": () => me(), "GET /personas/9/sessions": () => [] });
    renderAt("/admin/trackers/9");
    expect(await screen.findByRole("heading", { name: "Not found" })).toBeInTheDocument();
    // The portal's own menu is still there.
    expect(screen.getByRole("navigation", { name: "Admin" })).toBeInTheDocument();
  });
});

describe("importing a spreadsheet", () => {
  it("previews pasted cells, skips sessions already saved, and imports the rest", async () => {
    const calls = fakeApi({
      "GET /me": () => me(),
      "GET /personas/1/sessions": () => [savedSession()],
      "POST /personas/1/sessions/import": (body) => ({
        created: (body as { sessions: unknown[] }).sessions.length,
        deleted: 0,
        ids: [200],
      }),
    });
    renderAt("/admin/import?tracker=1");
    await screen.findByRole("heading", { name: "Import a spreadsheet" });
    type(
      "…or paste cells from a spreadsheet",
      [
        "Date\tLocation\tGame\tBuy-in\tColor up",
        "12/5/2026\tAria\t$25 Craps\t1000\t1500", // already saved
        "12/6/2026\tWynn\t$15 Craps\t$300\t$0",
      ].join("\n"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Check pasted cells" }));

    expect(
      await screen.findByText(/2 rows: 1 new, 1 already saved, 0 with problems/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Import 1 session" }));

    expect(await screen.findByText(/Imported 1 session into Lone Wolf/)).toBeInTheDocument();
    const post = calls.find((c) => c.method === "POST");
    expect(post?.body).toEqual({
      sessions: [
        expect.objectContaining({ date: "2026-12-06", venue: "Wynn", buyInCents: 30_000 }),
      ],
    });
  });
});

describe("tracker settings", () => {
  it("creates a tracker with its own colors and a web address made from its name", async () => {
    const calls = fakeApi({
      "GET /me": () => me(),
      "POST /personas": (body) => ({ ...slots, ...(body as object), id: 7, managers: [] }),
      "GET /personas/7/sessions": () => [],
    });
    renderAt("/admin/trackers/new");
    await screen.findByRole("heading", { name: "New tracker" });
    type("Name", "Ferret Club!");
    expect(field("Web address")).toHaveValue("ferret-club");
    type("Winning trips", "#A65E2E");
    fireEvent.click(screen.getByRole("button", { name: "Create tracker" }));

    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      slug: "ferret-club",
      displayName: "Ferret Club!",
      bio: null,
      winColor: "#a65e2e",
      lossColor: null,
      sortOrder: 2,
      isPublic: true,
    });
  });
});
