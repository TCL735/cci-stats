// The Home page editor: admins change the text under the home page's heading.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HomeText } from "../../shared/schema";
import { fakeApi, field, me, renderAt } from "./test-helpers";

const ORIGINAL: HomeText = {
  intro: "Follow all of my bankrolls.",
  updatedAt: "2026-12-01T05:46:39.852Z",
  updatedBy: null,
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

function api(overrides: Record<string, (body: unknown) => unknown> = {}, isAdmin = true) {
  return fakeApi({
    "GET /me": () => me({ isAdmin }),
    "GET /home-text": () => ORIGINAL,
    "PUT /home-text": (body) => ({
      intro: (body as { intro: string }).intro.trim(),
      updatedAt: "2026-12-18T01:00:00.000Z",
      updatedBy: "admin@example.com",
    }),
    ...overrides,
  });
}

const box = () => field("Text under the heading") as HTMLTextAreaElement;
const preview = () =>
  screen.getByRole("heading", { name: "Preview" }).nextElementSibling as HTMLElement;

describe("the Home page editor", () => {
  it("is in the menu for admins only", async () => {
    api();
    renderAt("/admin");
    expect(await screen.findByRole("link", { name: "Home page" })).toHaveAttribute(
      "href",
      "/admin/home-page",
    );
  });

  it("isn't in the menu for tracker managers, who can only read the text", async () => {
    api({}, false);
    renderAt("/admin/home-page");
    expect(await screen.findByText("Only admins can change this text.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Home page" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(preview()).getByText("Follow all of my bankrolls.")).toBeInTheDocument();
  });

  it("shows the current text with room to grow, a counter and a preview in capitals", async () => {
    api();
    renderAt("/admin/home-page");
    await screen.findByRole("heading", { name: "Home page" });
    expect(box().value).toBe("Follow all of my bankrolls.");
    expect(box()).toHaveAttribute("maxLength", "2000");
    expect(box()).toHaveClass("min-h-[18rem]", "text-base");
    expect(screen.getByText("27 / 2,000 characters")).toBeInTheDocument();
    expect(screen.getByText("This is the text the site started with.")).toBeInTheDocument();
    expect(preview()).toHaveClass("uppercase");
    expect(within(preview()).getByText("Color Comin' In")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(box(), { target: { value: "New first line.\n\nA second paragraph." } });
    expect(within(preview()).getByText("New first line.").tagName).toBe("P");
    expect(within(preview()).getByText("A second paragraph.").tagName).toBe("P");
    expect(screen.getByText("36 / 2,000 characters")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Not saved yet.");

    fireEvent.click(screen.getByRole("button", { name: "Undo changes" }));
    expect(box().value).toBe("Follow all of my bankrolls.");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("saves, and says the home page shows it now", async () => {
    let current = ORIGINAL;
    const calls = api({
      "GET /home-text": () => current,
      "PUT /home-text": (body) => {
        current = {
          intro: (body as { intro: string }).intro.trim(),
          updatedAt: "2026-12-18T01:00:00.000Z",
          updatedBy: "admin@example.com",
        };
        return current;
      },
    });
    renderAt("/admin/home-page");
    await screen.findByRole("heading", { name: "Home page" });
    fireEvent.change(box(), { target: { value: "Don’t let the casinos make you cry.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Saved. It's on the home page now."),
    );
    expect(calls.filter((c) => c.method === "PUT")).toEqual([
      {
        method: "PUT",
        path: "/home-text",
        body: { intro: "Don’t let the casinos make you cry.  " },
      },
    ]);
    expect(box().value).toBe("Don’t let the casinos make you cry.");
    expect(
      await screen.findByText("Last saved Dec 17, 2026, 5:00 PM by admin@example.com."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("keeps the text when saving fails, and says why", async () => {
    api({
      "PUT /home-text": () =>
        new Response(JSON.stringify({ error: "Admins only" }), {
          status: 403,
          headers: { "content-type": "application/json" },
        }),
    });
    renderAt("/admin/home-page");
    await screen.findByRole("heading", { name: "Home page" });
    fireEvent.change(box(), { target: { value: "Something new." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Admins only/)).toBeInTheDocument();
    expect(box().value).toBe("Something new.");
  });

  it("asks before leaving with unsaved changes", async () => {
    api();
    renderAt("/admin/home-page");
    await screen.findByRole("heading", { name: "Home page" });
    fireEvent.change(box(), { target: { value: "Half-written" } });

    const menu = screen.getByRole("navigation", { name: "Admin" });
    fireEvent.click(within(menu).getByRole("link", { name: "Locations" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Leave without saving your changes?");
    fireEvent.click(within(alert).getByRole("button", { name: "Keep editing" }));
    expect(box().value).toBe("Half-written");

    fireEvent.click(within(menu).getByRole("link", { name: "Trackers" }));
    fireEvent.click(
      within(await screen.findByRole("alert")).getByRole("button", { name: "Leave" }),
    );
    await waitFor(() => expect(screen.queryByLabelText("Text under the heading")).toBeNull());
  });

  it("lifts the Save bar above a phone's on-screen keyboard", async () => {
    const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 });
    vi.stubGlobal("visualViewport", viewport);
    vi.stubGlobal("innerHeight", 800);
    api();
    renderAt("/admin/home-page");
    await screen.findByRole("heading", { name: "Home page" });
    const bar = () => screen.getByRole("button", { name: "Save" }).closest(".fixed") as HTMLElement;
    expect(bar().style.bottom).toBe("");

    act(() => {
      viewport.height = 460; // the keyboard takes the bottom 340px
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(bar().style.bottom).toBe("340px");
  });
});
