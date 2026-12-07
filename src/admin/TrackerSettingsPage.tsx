// /admin/trackers/new and /admin/trackers/:id/settings: a tracker's name, description, web
// address, chart colors, order on the home page, visibility and (admins only) managers.
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  type AdminPersona,
  managersInputSchema,
  type PersonaPatch,
  personaInputSchema,
} from "../../shared/schema";
import { colors } from "../theme";
import { NotFoundPanel, useMe } from "./AdminLayout";
import { AdminApiError, adminApi } from "./api";
import {
  ConfirmButton,
  ErrorNotice,
  Field,
  input,
  Notice,
  PageHeading,
  primaryButton,
  secondaryButton,
  smallButton,
  textLink,
} from "./ui";

interface Values {
  displayName: string;
  slug: string;
  bio: string;
  winColor: string;
  lossColor: string;
  /** Whether each color is the tracker's own, or the site default. */
  customWin: boolean;
  customLoss: boolean;
  sortOrder: string;
  isPublic: boolean;
  managers: string;
}

type Errors = Partial<Record<keyof Values, string>>;

function valuesOf(tracker: AdminPersona | null, nextOrder: number): Values {
  return {
    displayName: tracker?.displayName ?? "",
    slug: tracker?.slug ?? "",
    bio: tracker?.bio ?? "",
    winColor: tracker?.winColor ?? colors.win,
    lossColor: tracker?.lossColor ?? colors.loss,
    customWin: Boolean(tracker?.winColor),
    customLoss: Boolean(tracker?.lossColor),
    sortOrder: String(tracker?.sortOrder ?? nextOrder),
    isPublic: tracker?.isPublic ?? true,
    managers: tracker?.managers.join("\n") ?? "",
  };
}

/** A web-address-safe version of a name: "Ferret Club!" → "ferret-club". */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

function parseEmails(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter(Boolean);
}

export function TrackerSettingsPage() {
  const { id } = useParams();
  const me = useMe();
  const navigate = useNavigate();
  const creating = id === undefined;
  const tracker = creating ? null : (me.personas.find((p) => String(p.id) === id) ?? null);
  const nextOrder = Math.max(0, ...me.personas.map((p) => p.sortOrder)) + 1;
  const [values, setValues] = useState<Values>(() => valuesOf(tracker, nextOrder));
  const [slugTouched, setSlugTouched] = useState(!creating);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  function change<K extends keyof Values>(key: K, value: Values[K]) {
    setValues((v) => {
      const next = { ...v, [key]: value };
      if (key === "displayName" && !slugTouched) next.slug = slugify(String(value));
      return next;
    });
    setErrors((e) => ({ ...e, [key]: undefined }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    const fields = {
      slug: values.slug.trim(),
      displayName: values.displayName,
      bio: values.bio,
      winColor: values.customWin ? values.winColor : null,
      lossColor: values.customLoss ? values.lossColor : null,
      sortOrder: Number(values.sortOrder),
      isPublic: values.isPublic,
    };
    const parsed = personaInputSchema.safeParse(fields);
    const managers = managersInputSchema.safeParse({ emails: parseEmails(values.managers) });
    const found: Errors = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0]) as keyof Values;
        found[key] ??= key === "sortOrder" ? "Use a whole number" : issue.message;
      }
    }
    if (me.isAdmin && !managers.success) found.managers = "Check the email addresses";
    if (Object.keys(found).length > 0 || !parsed.success) {
      setErrors(found);
      return;
    }

    setBusy(true);
    try {
      let saved: AdminPersona;
      if (tracker) {
        const patch: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(parsed.data)) {
          if (value !== (tracker as Record<string, unknown>)[key]) patch[key] = value;
        }
        saved =
          Object.keys(patch).length > 0
            ? await adminApi.updatePersona(tracker.id, patch as PersonaPatch)
            : tracker;
      } else {
        saved = await adminApi.createPersona(parsed.data);
      }
      const emails = managers.success ? managers.data.emails : [];
      if (me.isAdmin && emails.join("\n") !== saved.managers.join("\n")) {
        await adminApi.setManagers(saved.id, emails);
      }
      navigate(`/admin/trackers/${saved.id}`);
    } catch (error) {
      if (error instanceof AdminApiError) {
        if (error.status === 409) setErrors({ slug: error.message });
        for (const issue of error.issues) {
          setErrors((e) => ({ ...e, [issue.path.split(".")[0] ?? ""]: issue.message }));
        }
      }
      setFailure(error);
      setBusy(false);
    }
  }

  async function remove() {
    if (!tracker) return;
    setFailure(null);
    setBusy(true);
    try {
      await adminApi.deletePersona(tracker.id);
      navigate("/admin");
    } catch (error) {
      setFailure(error);
      setBusy(false);
    }
  }

  // Only admins create trackers; anyone else only sees the trackers they manage.
  if (creating ? !me.isAdmin : !tracker) return <NotFoundPanel />;

  const back = tracker ? `/admin/trackers/${tracker.id}` : "/admin";
  const hasSessions = (tracker?.seasons.length ?? 0) > 0;

  return (
    <>
      <title>{`${tracker ? "Tracker settings" : "New tracker"} · CCI.Vegas`}</title>
      <p className="mb-3">
        <Link to={back} className={textLink}>
          ← {tracker?.displayName ?? "All trackers"}
        </Link>
      </p>
      <PageHeading>{tracker ? "Tracker settings" : "New tracker"}</PageHeading>

      <form onSubmit={save} noValidate className="max-w-xl space-y-5">
        <Field label="Name" error={errors.displayName}>
          {(a11y) => (
            <input
              {...a11y}
              required
              maxLength={80}
              className={input}
              value={values.displayName}
              onChange={(e) => change("displayName", e.target.value)}
            />
          )}
        </Field>

        <Field label="Description" error={errors.bio} hint="Shown under the name on the site.">
          {(a11y) => (
            <textarea
              {...a11y}
              rows={3}
              maxLength={1000}
              className={input}
              value={values.bio}
              onChange={(e) => change("bio", e.target.value)}
            />
          )}
        </Field>

        <Field
          label="Web address"
          error={errors.slug}
          hint={
            <>
              cci.vegas/<span className="text-white">{values.slug || "…"}</span>
              {tracker && values.slug !== tracker.slug && (
                <span className="block text-amber-300">
                  Changing this breaks links that use the old address.
                </span>
              )}
            </>
          }
        >
          {(a11y) => (
            <input
              {...a11y}
              required
              maxLength={40}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={input}
              value={values.slug}
              onChange={(e) => {
                setSlugTouched(true);
                change("slug", e.target.value.toLowerCase());
              }}
            />
          )}
        </Field>

        <fieldset className="rounded-lg border border-line p-3">
          <legend className="px-1 text-sm font-semibold text-gold">Chart colors</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <ColorField
              label="Winning trips"
              value={values.winColor}
              custom={values.customWin}
              fallback={colors.win}
              error={errors.winColor}
              onChange={(color) => {
                change("winColor", color);
                change("customWin", true);
              }}
              onReset={() => {
                change("winColor", colors.win);
                change("customWin", false);
              }}
            />
            <ColorField
              label="Losing trips"
              value={values.lossColor}
              custom={values.customLoss}
              fallback={colors.loss}
              error={errors.lossColor}
              onChange={(color) => {
                change("lossColor", color);
                change("customLoss", true);
              }}
              onReset={() => {
                change("lossColor", colors.loss);
                change("customLoss", false);
              }}
            />
          </div>
          <ColorPreview win={values.winColor} loss={values.lossColor} />
        </fieldset>

        <Field
          label="Order on the home page"
          error={errors.sortOrder}
          hint="Lower numbers come first."
          className="max-w-40"
        >
          {(a11y) => (
            <input
              {...a11y}
              inputMode="numeric"
              className={input}
              value={values.sortOrder}
              onChange={(e) => change("sortOrder", e.target.value)}
            />
          )}
        </Field>

        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            className="size-5 accent-gold"
            checked={values.isPublic}
            onChange={(e) => change("isPublic", e.target.checked)}
          />
          <span>Show this tracker on the public site</span>
        </label>

        {me.isAdmin && (
          <Field
            label="Managers (optional)"
            error={errors.managers}
            hint="Emails of people (besides admins) who may log and edit this tracker's sessions, one per line. They also need to be allowed in the site's sign-in settings."
          >
            {(a11y) => (
              <textarea
                {...a11y}
                rows={2}
                autoCapitalize="none"
                spellCheck={false}
                className={input}
                value={values.managers}
                onChange={(e) => change("managers", e.target.value)}
              />
            )}
          </Field>
        )}

        {failure !== null && <ErrorNotice error={failure} />}
        <div className="flex flex-col gap-3 sm:flex-row">
          <button type="submit" className={primaryButton} disabled={busy}>
            {busy ? "Saving…" : tracker ? "Save changes" : "Create tracker"}
          </button>
          <Link to={back} className={secondaryButton}>
            Cancel
          </Link>
        </div>
      </form>

      {tracker && me.isAdmin && (
        <section className="mt-10 max-w-xl border-t border-line pt-6">
          <h2 className="mb-2 font-bold text-gold">Delete this tracker</h2>
          {hasSessions ? (
            <Notice tone="info">
              This tracker has sessions, so it can't be deleted. Untick “Show this tracker on the
              public site” to hide it instead.
            </Notice>
          ) : (
            <ConfirmButton
              label="Delete tracker"
              confirmLabel="Yes, delete it"
              question={`Delete “${tracker.displayName}”?`}
              disabled={busy}
              onConfirm={() => void remove()}
            />
          )}
        </section>
      )}
    </>
  );
}

function ColorField({
  label,
  value,
  custom,
  fallback,
  error,
  onChange,
  onReset,
}: {
  label: string;
  value: string;
  custom: boolean;
  fallback: string;
  error?: string;
  onChange: (color: string) => void;
  onReset: () => void;
}) {
  return (
    <Field label={label} error={error} hint={custom ? null : "Site default"}>
      {(a11y) => (
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label={`${label} color picker`}
            className="h-11 w-14 shrink-0 cursor-pointer rounded border border-line bg-black"
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          <input
            {...a11y}
            className={`${input} font-mono`}
            maxLength={7}
            spellCheck={false}
            value={value}
            onChange={(e) => onChange(e.target.value.trim())}
          />
          {custom && value !== fallback && (
            <button type="button" className={smallButton} onClick={onReset}>
              Default
            </button>
          )}
        </div>
      )}
    </Field>
  );
}

/** A little up-and-down line in the chosen colors, on the site's black background. */
function ColorPreview({ win, loss }: { win: string; loss: string }) {
  const valid = (c: string) => /^#[0-9a-f]{6}$/i.test(c);
  const points = [
    [0, 50],
    [40, 30],
    [80, 42],
    [120, 15],
    [160, 35],
    [200, 55],
    [240, 25],
  ];
  return (
    <svg
      viewBox="0 0 240 70"
      className="mt-4 h-16 w-full max-w-xs rounded bg-black"
      role="img"
      aria-label="Preview of the chart line in these colors"
    >
      {points.slice(1).map(([x, y], i) => {
        const [px, py] = points[i] ?? [0, 0];
        const up = (y ?? 0) < (py ?? 0);
        const color = up ? (valid(win) ? win : colors.win) : valid(loss) ? loss : colors.loss;
        return (
          <line
            key={x}
            x1={px}
            y1={py}
            x2={x}
            y2={y}
            stroke={color}
            strokeWidth={3}
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}
