// Small building blocks for the admin portal. Mobile-first: big touch targets, and inputs
// with 16px text so phones don't zoom in when a field is focused.
import { type ReactNode, useId, useState } from "react";
import { colors } from "../theme";
import { errorMessage, SignedOutError } from "./api";

export const input =
  "block w-full rounded-md border border-line bg-black px-3 py-2.5 text-base text-white " +
  "placeholder:text-muted/50 focus:border-gold focus:outline-none aria-invalid:border-red-400";
export const primaryButton =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-gold px-5 py-2.5 font-bold " +
  "text-black hover:bg-white disabled:opacity-50";
export const secondaryButton =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-gold px-4 py-2 " +
  "font-semibold text-gold hover:border-white hover:text-white disabled:opacity-50";
export const smallButton =
  "inline-flex min-h-9 items-center rounded border border-line px-3 text-sm font-semibold " +
  "text-gold hover:border-gold hover:text-white disabled:opacity-50";
export const dangerButton =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-red-400 px-4 " +
  "py-2 font-semibold text-red-400 hover:bg-red-400 hover:text-black disabled:opacity-50";
export const textLink = "text-gold underline-offset-2 hover:text-white hover:underline";

export function PageHeading({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-5">
      <h1 className="text-2xl font-extrabold text-gold sm:text-3xl">{children}</h1>
      {sub && <p className="mt-1 max-w-2xl">{sub}</p>}
    </div>
  );
}

/** A labeled form field. `children` receives the props that wire up its label and messages. */
export function Field({
  label,
  hint,
  error,
  children,
  className = "",
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  className?: string;
  children: (props: {
    id: string;
    "aria-invalid": boolean;
    "aria-describedby": string | undefined;
  }) => ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : "";
  const errorId = error ? `${id}-error` : "";
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold text-gold">
        {label}
      </label>
      {children({
        id,
        "aria-invalid": Boolean(error),
        "aria-describedby": [hintId, errorId].filter(Boolean).join(" ") || undefined,
      })}
      {hint && (
        <div id={hintId} className="mt-1 text-sm">
          {hint}
        </div>
      )}
      {error && (
        <p id={errorId} className="mt-1 text-sm font-semibold text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

export function Badge({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?: "muted" | "warn";
}) {
  const style = tone === "warn" ? "border-amber-400 text-amber-300" : "border-line text-muted";
  return (
    <span className={`rounded border px-1.5 py-0.5 text-xs font-semibold uppercase ${style}`}>
      {children}
    </span>
  );
}

/** A tracker's two chart colors, side by side. */
export function Swatches({
  winColor,
  lossColor,
}: {
  winColor: string | null;
  lossColor: string | null;
}) {
  const win = winColor ?? colors.win;
  const loss = lossColor ?? colors.loss;
  return (
    <span
      className="inline-flex shrink-0 overflow-hidden rounded-sm border border-line"
      aria-hidden="true"
    >
      <span className="h-4 w-4" style={{ backgroundColor: win }} />
      <span className="h-4 w-4" style={{ backgroundColor: loss }} />
    </span>
  );
}

/** A success or problem message, announced to screen readers. */
export function Notice({
  tone,
  children,
}: {
  tone: "success" | "error" | "info";
  children: ReactNode;
}) {
  const style = {
    success: "border-green-500/60 bg-green-950/40",
    error: "border-red-400/70 bg-red-950/40",
    info: "border-line bg-panel",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-lg border p-3 ${style}`}>
      {children}
    </div>
  );
}

/** Explains a failed save. A lapsed sign-in gets a link that signs in again and comes back. */
export function ErrorNotice({
  error,
  draftSaved = false,
}: {
  error: unknown;
  draftSaved?: boolean;
}) {
  if (error instanceof SignedOutError) {
    return (
      <Notice tone="error">
        <p className="font-semibold text-white">Your sign-in has expired.</p>
        <p className="mt-1">
          {draftSaved ? "What you typed is kept on this device. " : ""}
          <a href={window.location.pathname + window.location.search} className={textLink}>
            Sign in again
          </a>
          , then try once more.
        </p>
      </Notice>
    );
  }
  return (
    <Notice tone="error">
      <p className="font-semibold text-white">{errorMessage(error)}</p>
    </Notice>
  );
}

/** A destructive button that asks "are you sure?" inline instead of with a browser dialog. */
export function ConfirmButton({
  label,
  confirmLabel,
  question,
  onConfirm,
  disabled = false,
}: {
  label: string;
  confirmLabel: string;
  question: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button
        type="button"
        className={dangerButton}
        disabled={disabled}
        onClick={() => setAsking(true)}
      >
        {label}
      </button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-red-400/70 p-3">
      <span className="font-semibold text-white">{question}</span>
      <button
        type="button"
        className={dangerButton}
        disabled={disabled}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" className={secondaryButton} onClick={() => setAsking(false)}>
        Cancel
      </button>
    </div>
  );
}
