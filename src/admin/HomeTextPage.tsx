// /admin/home-page: the text under the home page's heading. Admins edit it here, mostly
// from a phone: one big box that grows with the text, a live preview in the site's capitals,
// and a Save bar pinned to the bottom of the screen, just above the keyboard while typing.
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Link,
  type LoaderFunctionArgs,
  useBlocker,
  useLoaderData,
  useRevalidator,
} from "react-router";
import { HOME_INTRO_MAX, type HomeText, tidyText } from "../../shared/schema";
import { HomeIntro } from "../components/HomeIntro";
import { useMe } from "./AdminLayout";
import { adminApi } from "./api";
import { ErrorNotice, input, PageHeading, primaryButton, secondaryButton, textLink } from "./ui";

export function homeTextLoader({ request }: LoaderFunctionArgs) {
  return adminApi.homeText(request.signal);
}

const savedAt = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Los_Angeles",
});

/**
 * How far the on-screen keyboard covers the bottom of the page. Phones shrink only the
 * visible part of the page when the keyboard opens, so a bar pinned to the bottom would
 * sit behind it; lifting the bar by this much keeps it just above the keyboard.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () =>
      setInset(Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)));
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return inset;
}

export function HomeTextPage() {
  const saved = useLoaderData<HomeText>();
  const { isAdmin } = useMe();

  return (
    <>
      <title>Home page · CCI.Vegas</title>
      <PageHeading sub="The text under “Color Comin' In” at the top of the home page.">
        Home page
      </PageHeading>
      {isAdmin ? (
        <HomeTextEditor saved={saved} />
      ) : (
        <>
          <p className="mb-4">Only admins can change this text.</p>
          <Preview text={saved.intro} />
        </>
      )}
    </>
  );
}

function HomeTextEditor({ saved }: { saved: HomeText }) {
  const revalidator = useRevalidator();
  const [draft, setDraft] = useState(saved.intro);
  const [busy, setBusy] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const keyboard = useKeyboardInset();
  const changed = tidyText(draft) !== tidyText(saved.intro);

  // The box grows with the text, so the whole thing is visible without scrolling inside it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure whenever the text changes
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [draft]);

  // Unsaved changes: ask before leaving for another page in the portal, and let the
  // browser warn before closing or reloading the tab.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      changed && !busy && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (!changed) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!changed || busy) return;
    setFailure(null);
    setBusy(true);
    try {
      const result = await adminApi.saveHomeText(draft);
      setDraft(result.intro);
      setJustSaved(true);
      await revalidator.revalidate();
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }

  function edit(value: string) {
    setDraft(value);
    setJustSaved(false);
  }

  const lastSaved = saved.updatedBy
    ? `Last saved ${savedAt.format(new Date(saved.updatedAt))} by ${saved.updatedBy}.`
    : "This is the text the site started with.";

  return (
    <form onSubmit={save} className="max-w-3xl pb-40">
      <label htmlFor="home-intro" className="mb-1 block text-sm font-semibold text-gold">
        Text under the heading
      </label>
      <p id="home-intro-hint" className="mb-2 text-sm">
        Type it however you like: the site shows it in capitals. Leave a blank line to start a new
        paragraph. Leave it empty to show just the heading.
      </p>
      <textarea
        ref={box}
        id="home-intro"
        aria-describedby="home-intro-hint home-intro-count"
        className={`${input} min-h-[18rem] resize-none leading-relaxed`}
        maxLength={HOME_INTRO_MAX}
        value={draft}
        onChange={(e) => edit(e.target.value)}
        spellCheck
        autoCapitalize="sentences"
      />
      <p id="home-intro-count" className="mt-1 text-right text-sm">
        {draft.length.toLocaleString("en-US")} / {HOME_INTRO_MAX.toLocaleString("en-US")} characters
      </p>
      <p className="mt-1 text-sm">{lastSaved}</p>

      <div className="mt-6">
        <Preview text={draft} />
      </div>

      <div
        className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-black px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        style={keyboard ? { bottom: keyboard } : undefined}
      >
        <div className="mx-auto max-w-5xl">
          {blocker.state === "blocked" ? (
            <div role="alert" className="flex flex-wrap items-center gap-2">
              <p className="mr-auto font-semibold text-white">Leave without saving your changes?</p>
              <button type="button" className={secondaryButton} onClick={() => blocker.reset()}>
                Keep editing
              </button>
              <button type="button" className={primaryButton} onClick={() => blocker.proceed()}>
                Leave
              </button>
            </div>
          ) : (
            <>
              {failure !== null && (
                <div className="mb-2">
                  <ErrorNotice error={failure} />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" className={primaryButton} disabled={!changed || busy}>
                  {busy ? "Saving…" : "Save"}
                </button>
                {changed && !busy && (
                  <button
                    type="button"
                    className={secondaryButton}
                    onClick={() => {
                      edit(saved.intro);
                      setFailure(null);
                    }}
                  >
                    Undo changes
                  </button>
                )}
                <p role="status" className="text-sm">
                  {justSaved && !changed ? (
                    <>
                      Saved. It's on the{" "}
                      <Link to="/" className={textLink}>
                        home page
                      </Link>{" "}
                      now.
                    </>
                  ) : changed ? (
                    "Not saved yet."
                  ) : (
                    ""
                  )}
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </form>
  );
}

/** The top of the home page as visitors will see it: same heading, capitals and colors. */
function Preview({ text }: { text: string }) {
  return (
    <section aria-labelledby="home-preview">
      <h2 id="home-preview" className="mb-2 text-sm font-semibold text-gold">
        Preview
      </h2>
      <div className="rounded-lg border border-line p-4 uppercase">
        <p className="text-3xl font-extrabold text-gold">Color Comin' In</p>
        <HomeIntro text={text} />
      </div>
    </section>
  );
}
