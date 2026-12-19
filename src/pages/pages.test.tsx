// Route-level tests: real router, real pages, with the API mocked at the fetch boundary.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicMedia, SeasonResponse } from "../../shared/schema";
import { routes } from "../router";
import { defined, season2025, tenTon } from "../test/fixtures";

// ECharts needs a real canvas; the chart has its own option-level tests.
vi.mock("../features/season/SeasonChart", () => ({
  SeasonChart: ({ label }: { label: string }) => <p>chart: {label}</p>,
}));

function mockApi(responses: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      const body = responses[path];
      return body === undefined
        ? new Response(JSON.stringify({ error: "Not found" }), { status: 404 })
        : new Response(JSON.stringify(body), { status: 200 });
    }),
  );
}

function renderAt(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("home page", () => {
  it("lists public personas with their latest season", async () => {
    mockApi({ "/api/home": { intro: "Follow all of my bankrolls.", personas: [tenTon] } });
    renderAt("/");
    const heading = await screen.findByRole("heading", { name: "Ten Ton is Number 1" });
    const card = defined(heading.closest("li"), "persona card");
    expect(within(card).getByText("+$8,525")).toHaveClass("text-win");
    expect(within(card).getByRole("link", { name: "2024" })).toHaveAttribute(
      "href",
      "/ten-ton/2024",
    );
    expect(screen.getByText("Follow all of my bankrolls.")).toBeInTheDocument();
  });

  it("shows the introduction admins wrote, a paragraph per blank line", async () => {
    mockApi({
      "/api/home": {
        intro: "First paragraph,\nwith a line break.\n\nSecond paragraph.",
        personas: [tenTon],
      },
    });
    renderAt("/");
    const first = await screen.findByText(/First paragraph,/);
    expect(first.tagName).toBe("P");
    expect(first.textContent).toBe("First paragraph,\nwith a line break.");
    expect(first).toHaveClass("whitespace-pre-line");
    expect(screen.getByText("Second paragraph.").tagName).toBe("P");
  });

  it("shows just the heading when the introduction is empty", async () => {
    mockApi({ "/api/home": { intro: "", personas: [tenTon] } });
    renderAt("/");
    const heading = await screen.findByRole("heading", { name: "Color Comin' In" });
    expect(heading.nextElementSibling).toBeNull();
  });
});

describe("site header", () => {
  it("has CCI.Vegas and Trackers (both the trackers list), then Admin", async () => {
    mockApi({ "/api/home": { intro: "Follow all of my bankrolls.", personas: [tenTon] } });
    renderAt("/");
    await screen.findByRole("heading", { name: "Ten Ton is Number 1" });
    const header = screen.getByRole("banner");
    const headerLinks = within(header)
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]);
    expect(headerLinks).toEqual([
      ["CCI.Vegas", "/"],
      ["Trackers", "/"],
      ["Admin", "/admin"],
    ]);
  });
});

describe("capitals", () => {
  it("puts the whole public site in capitals, like casinotears.vegas", async () => {
    mockApi({ "/api/home": { intro: "Follow all of my bankrolls.", personas: [tenTon] } });
    renderAt("/");
    await screen.findByRole("heading", { name: "Ten Ton is Number 1" });
    expect(screen.getByRole("banner")).toHaveClass("uppercase");
    expect(screen.getByRole("main")).toHaveClass("uppercase", "[&_button]:uppercase");
    expect(screen.getByRole("contentinfo")).toHaveClass("uppercase");
  });
});

describe("season page", () => {
  it("shows the summary, chart and every session", async () => {
    mockApi({ "/api/personas/ten-ton/seasons/2025": season2025 });
    renderAt("/ten-ton/2025");

    expect(await screen.findByRole("heading", { name: "Ten Ton is Number 1" })).toBeInTheDocument();
    expect(
      screen.getByText(/chart: Running win\/loss for 2025: \+\$8,525 over 2 trips/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "2024" })).toHaveAttribute("href", "/ten-ton/2024");

    // Notes are optional and present this season, so the column shows; unused ones don't.
    const table = screen.getByRole("table");
    expect(within(table).getByRole("columnheader", { name: "Notes" })).toBeInTheDocument();
    expect(within(table).queryByRole("columnheader", { name: "Crew" })).toBeNull();
    // User text is rendered as text, never as HTML.
    expect(within(table).getByText("<b>lukewarm</b> table")).toBeInTheDocument();
    // Newest trip first.
    const firstBody = defined(within(table).getAllByRole("rowgroup")[1], "first trip");
    expect(within(firstBody).getByText("Jan 19, 2025")).toBeInTheDocument();
  });

  it("redirects a persona link to its latest season", async () => {
    mockApi({
      "/api/personas/ten-ton": { persona: tenTon },
      "/api/personas/ten-ton/seasons/2025": season2025,
    });
    renderAt("/ten-ton");
    expect(await screen.findByRole("link", { name: "2025", current: "page" })).toBeInTheDocument();
  });

  it("shows a friendly not-found page for hidden or unknown seasons", async () => {
    mockApi({});
    renderAt("/ten-ton/2023");
    expect(await screen.findByRole("heading", { name: "Nothing to see here" })).toBeInTheDocument();
  });
});

describe("photos and videos on a season page", () => {
  const photo: PublicMedia = {
    kind: "photo",
    url: "https://s3.us-east-005.dream.io/cci-vegas-media/files/pppppppppppppppppppppp.jpg",
    width: 2560,
    height: 1920,
    durationSeconds: null,
    takenAt: "2025-01-17T23:05:00-08:00",
  };
  const video: PublicMedia = {
    kind: "video",
    url: "https://s3.us-east-005.dream.io/cci-vegas-media/files/vvvvvvvvvvvvvvvvvvvvvv.mov",
    width: 1920,
    height: 1080,
    durationSeconds: 21.5,
    takenAt: "2025-01-17T23:10:00-08:00",
  };
  const withProof: SeasonResponse = {
    ...season2025,
    sessions: season2025.sessions.map((s, i) => (i === 0 ? { ...s, media: [photo, video] } : s)),
  };

  it("opens a session's photos and videos from the Proof column", async () => {
    mockApi({ "/api/personas/ten-ton/seasons/2025": withProof });
    renderAt("/ten-ton/2025");
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("columnheader", { name: "Proof" })).toBeInTheDocument();
    const proof = within(table).getByRole("button", { name: "1 photo and 1 video" });
    fireEvent.click(proof);

    const dialog = await screen.findByRole("dialog", {
      name: "Photos and videos from Aria, Jan 17, 2025",
    });
    expect(
      within(dialog).getByRole("img", { name: "Photo 1 of 2 from Aria, Jan 17, 2025" }),
    ).toHaveAttribute("src", photo.url);
    expect(within(dialog).getByText("Taken Jan 17, 2025, 11:05 PM ·")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "← Previous" })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Next →" }));
    expect(dialog.querySelector("video")).toHaveAttribute("src", video.url);
    expect(within(dialog).getByText("0:22 ·")).toBeInTheDocument();
    expect(within(dialog).getByText("2 of 2")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(proof).toHaveFocus(); // back where they were
  });

  it("has no Proof column when no session has any", async () => {
    mockApi({ "/api/personas/ten-ton/seasons/2025": season2025 });
    renderAt("/ten-ton/2025");
    const table = await screen.findByRole("table");
    expect(within(table).queryByRole("columnheader", { name: "Proof" })).toBeNull();
  });
});
