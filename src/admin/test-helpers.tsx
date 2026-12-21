// Shared fixtures for the admin portal's tests: sample trackers and sessions, a fake admin
// API (faked at fetch), and rendering the real router at a path.
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { vi } from "vitest";
import type { AdminMedia, AdminPersona, AdminSession, MeResponse } from "../../shared/schema";
import { routes } from "../router";

export const loneWolf: AdminPersona = {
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
export const slots: AdminPersona = {
  ...loneWolf,
  id: 4,
  slug: "slots",
  displayName: "Slots",
  isPublic: false,
  seasons: [],
};

export function savedSession(overrides: Partial<AdminSession> = {}): AdminSession {
  return {
    id: 100,
    personaId: 1,
    date: "2026-12-05",
    venue: "Aria",
    rewardsProgram: "MGM",
    game: "$25 Craps",
    tableNumber: null,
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

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

/**
 * A fake admin API. `routes` maps "METHOD /path" to a handler returning a Response
 * (or a JSON body for 200). Every call is recorded.
 */
export function fakeApi(handlers: Record<string, (body: unknown) => Response | unknown>) {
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

export const me = (overrides: Partial<MeResponse> = {}): MeResponse => ({
  email: "admin@example.com",
  isAdmin: true,
  personas: [loneWolf, slots],
  mediaUploads: false,
  ...overrides,
});

export const venues = [
  { id: 1, name: "Aria", rewardsProgram: "MGM" },
  { id: 2, name: "Caesars Palace", rewardsProgram: "CET" },
];

export function renderAt(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

export const field = (name: string | RegExp) => screen.getByLabelText(name);
export const type = (name: string | RegExp, value: string) =>
  fireEvent.change(field(name), { target: { value } });

export function savedMedia(overrides: Partial<AdminMedia> = {}): AdminMedia {
  const id = overrides.id ?? "a".repeat(22);
  return {
    id,
    sessionId: 100,
    kind: "photo",
    url: `https://s3.us-east-005.dream.io/cci-vegas-media/files/${id}.jpg`,
    bytes: 1000,
    width: 100,
    height: 80,
    durationSeconds: null,
    takenAt: "2026-12-05T22:10:00-08:00",
    status: "ready",
    sortOrder: 0,
    uploadedBy: "admin@example.com",
    createdAt: "2026-12-06T06:10:00.000Z",
    ...overrides,
  };
}
