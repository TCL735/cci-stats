// Route-level tests: real router, real pages, with the API mocked at the fetch boundary.
import { render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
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
    mockApi({ "/api/personas": { personas: [tenTon] } });
    renderAt("/");
    const heading = await screen.findByRole("heading", { name: "Ten Ton is Number 1" });
    const card = defined(heading.closest("li"), "persona card");
    expect(within(card).getByText("+$8,525")).toHaveClass("text-win");
    expect(within(card).getByRole("link", { name: "2024" })).toHaveAttribute(
      "href",
      "/ten-ton/2024",
    );
  });
});

describe("site header", () => {
  it("has CCI.Vegas and Trackers (both the trackers list), then Admin", async () => {
    mockApi({ "/api/personas": { personas: [tenTon] } });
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
    mockApi({ "/api/personas": { personas: [tenTon] } });
    renderAt("/");
    await screen.findByRole("heading", { name: "Ten Ton is Number 1" });
    expect(screen.getByRole("banner")).toHaveClass("uppercase");
    expect(screen.getByRole("main")).toHaveClass("uppercase");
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
