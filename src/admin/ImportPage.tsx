// /admin/import?tracker=ID: bring sessions in from a spreadsheet.
//
// 1. Choose a CSV file (Google Sheets: File → Download → Comma-separated values), or paste
//    cells copied straight out of a sheet.
// 2. Every row is checked like the "log a session" form, and rows already saved are marked.
// 3. Either add the new rows, or replace a whole season with the sheet. Both are all-or-
//    nothing on the server: a failed import changes nothing.
import { useState } from "react";
import { Link, useRevalidator, useSearchParams } from "react-router";
import { formatDate, yearOf } from "../../shared/dates";
import { formatMoney } from "../../shared/money";
import { type AdminSession, type ImportResponse, MAX_IMPORT_ROWS } from "../../shared/schema";
import { Money } from "../components/Money";
import { useMe } from "./AdminLayout";
import { adminApi } from "./api";
import { downloadText, parseDelimited } from "./csv";
import { type ImportRow, readSheet, type SheetReading, TEMPLATE_CSV } from "./spreadsheet";
import {
  ConfirmButton,
  ErrorNotice,
  Field,
  input,
  Notice,
  PageHeading,
  primaryButton,
  secondaryButton,
  textLink,
} from "./ui";

type Mode = "add" | "replace";

interface Preview {
  reading: SheetReading;
  existing: AdminSession[];
  source: string;
}

export function ImportPage() {
  const me = useMe();
  const revalidator = useRevalidator();
  const [searchParams] = useSearchParams();
  const asked = Number(searchParams.get("tracker"));
  const [trackerId, setTrackerId] = useState<number | null>(
    me.personas.find((p) => p.id === asked)?.id ?? me.personas[0]?.id ?? null,
  );
  const [pasted, setPasted] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mode, setMode] = useState<Mode>("add");
  const [skipProblems, setSkipProblems] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<(ImportResponse & { year: number | null }) | null>(null);

  const tracker = me.personas.find((p) => p.id === trackerId) ?? null;

  async function read(text: string, source: string) {
    if (trackerId === null) return;
    setFailure(null);
    setDone(null);
    setBusy(true);
    try {
      const existing = await adminApi.sessions(trackerId, null);
      setPreview({ reading: readSheet(parseDelimited(text), existing), existing, source });
      setMode("add");
      setSkipProblems(false);
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }

  function chooseTracker(id: number) {
    setTrackerId(id);
    setPreview(null); // duplicates depend on the tracker, so read the sheet again
    setDone(null);
  }

  const rows = preview?.reading.rows ?? [];
  const valid = rows.filter((r) => r.input !== null);
  const problems = rows.filter((r) => r.input === null);
  const duplicates = valid.filter((r) => r.duplicate);
  const years = [...new Set(valid.map((r) => yearOf(r.input?.date ?? "")))];
  const replaceYear = years.length === 1 ? (years[0] ?? null) : null;
  const toSend = (mode === "add" ? valid.filter((r) => !r.duplicate) : valid).flatMap((r) =>
    r.input ? [r.input] : [],
  );
  const replacing =
    replaceYear === null
      ? 0
      : (preview?.existing.filter((s) => yearOf(s.date) === replaceYear).length ?? 0);
  const blocked =
    toSend.length === 0 ||
    toSend.length > MAX_IMPORT_ROWS ||
    (problems.length > 0 && !skipProblems) ||
    (mode === "replace" && replaceYear === null);

  async function submit() {
    if (!tracker || blocked) return;
    setFailure(null);
    setBusy(true);
    try {
      const year = mode === "replace" ? replaceYear : null;
      const result = await adminApi.importSessions(tracker.id, toSend, {
        replaceYear: year ?? undefined,
      });
      setDone({ ...result, year: year ?? yearOf(toSend[toSend.length - 1]?.date ?? "") });
      setPreview(null);
      setPasted("");
      await revalidator.revalidate();
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }

  if (!tracker) {
    return (
      <>
        <PageHeading>Import a spreadsheet</PageHeading>
        <Notice tone="info">There's no tracker to import into yet.</Notice>
      </>
    );
  }

  return (
    <>
      <title>Import · CCI.Vegas</title>
      <PageHeading
        sub={
          <>
            Upload a CSV file (in Google Sheets: File → Download → Comma-separated values), or copy
            the cells in your sheet and paste them below. The first row must name the columns, like
            the{" "}
            <button
              type="button"
              className={textLink}
              onClick={() => downloadText("cci-sessions-template.csv", TEMPLATE_CSV)}
            >
              template
            </button>
            . Nothing is saved until you press Import.
          </>
        }
      >
        Import a spreadsheet
      </PageHeading>

      {done && (
        <div className="mb-6">
          <Notice tone="success">
            <p className="font-semibold text-white">
              Imported {done.created} {done.created === 1 ? "session" : "sessions"} into{" "}
              {tracker.displayName}
              {done.deleted > 0 && `, replacing ${done.deleted} saved before`}.
            </p>
            <p className="mt-1">
              <Link
                to={`/admin/trackers/${tracker.id}${done.year ? `?year=${done.year}` : ""}`}
                className={textLink}
              >
                See the sessions
              </Link>
            </p>
          </Notice>
        </div>
      )}

      <div className="max-w-xl space-y-4">
        <Field label="Tracker">
          {(a11y) => (
            <select
              {...a11y}
              className={input}
              value={tracker.id}
              onChange={(e) => chooseTracker(Number(e.target.value))}
            >
              {me.personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}
                </option>
              ))}
            </select>
          )}
        </Field>

        <Field label="CSV file">
          {(a11y) => (
            <input
              {...a11y}
              type="file"
              accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
              disabled={busy}
              className="block w-full text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-gold file:bg-black file:px-4 file:font-semibold file:text-gold"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = ""; // choosing the same file again re-reads it
                if (file) await read(await file.text(), file.name);
              }}
            />
          )}
        </Field>

        <Field label="…or paste cells from a spreadsheet">
          {(a11y) => (
            <textarea
              {...a11y}
              rows={4}
              className={`${input} font-mono text-sm`}
              placeholder={
                "Date\tLocation\tGame\tBuy-in\tColor up\n12/6/2026\tAria\t$25 Craps\t500\t750"
              }
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
            />
          )}
        </Field>
        <button
          type="button"
          className={secondaryButton}
          disabled={busy || pasted.trim() === ""}
          onClick={() => read(pasted, "pasted cells")}
        >
          Check pasted cells
        </button>
      </div>

      {failure !== null && (
        <div className="mt-6 max-w-xl">
          <ErrorNotice error={failure} />
        </div>
      )}

      {preview && (
        <section aria-labelledby="preview-heading" className="mt-8">
          <h2 id="preview-heading" className="text-lg font-bold text-gold">
            Check before importing
          </h2>
          <p className="mt-1 text-sm">From {preview.source}.</p>

          {preview.reading.problems.length > 0 ? (
            <div className="mt-3 max-w-xl">
              <Notice tone="error">
                {preview.reading.problems.map((p) => (
                  <p key={p}>{p}</p>
                ))}
              </Notice>
            </div>
          ) : (
            <>
              <ul className="mt-3 list-inside list-disc space-y-1">
                <li>
                  {rows.length} {rows.length === 1 ? "row" : "rows"}:{" "}
                  {valid.length - duplicates.length} new, {duplicates.length} already saved,{" "}
                  {problems.length} with problems.
                </li>
                <li>Columns used: {preview.reading.used.join(", ")}.</li>
                {preview.reading.ignored.length > 0 && (
                  <li>Columns ignored: {preview.reading.ignored.join(", ")}.</li>
                )}
              </ul>

              {problems.length > 0 && (
                <div className="mt-4 max-w-2xl">
                  <Notice tone="error">
                    <p className="font-semibold text-white">Rows with problems</p>
                    <ul className="mt-1 space-y-1 text-sm">
                      {problems.slice(0, 50).map((r) => (
                        <li key={r.line}>
                          Row {r.line}: {r.errors.join("; ")}
                        </li>
                      ))}
                      {problems.length > 50 && <li>…and {problems.length - 50} more.</li>}
                    </ul>
                    <p className="mt-2 text-sm">
                      Fix them in the sheet and read it again, or skip them.
                    </p>
                  </Notice>
                  <label className="mt-2 flex min-h-11 items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-5 accent-gold"
                      checked={skipProblems}
                      onChange={(e) => setSkipProblems(e.target.checked)}
                    />
                    <span>
                      Skip the {problems.length === 1 ? "row" : `${problems.length} rows`} with
                      problems
                    </span>
                  </label>
                </div>
              )}

              <fieldset className="mt-4 max-w-2xl space-y-2">
                <legend className="mb-1 font-semibold text-gold">How to import</legend>
                <label className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="mode"
                    className="mt-1 size-5 accent-gold"
                    checked={mode === "add"}
                    onChange={() => setMode("add")}
                  />
                  <span>
                    <span className="font-semibold text-white">Add the new sessions</span>
                    <span className="block text-sm">
                      Sessions already saved (same date, location, game, buy-in and color up) are
                      skipped.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="mode"
                    className="mt-1 size-5 accent-gold"
                    disabled={replaceYear === null}
                    checked={mode === "replace"}
                    onChange={() => setMode("replace")}
                  />
                  <span>
                    <span className="font-semibold text-white">
                      Replace {replaceYear ? `the whole ${replaceYear} season` : "a whole season"}
                    </span>
                    <span className="block text-sm">
                      {replaceYear
                        ? `Deletes the ${replacing} ${replacing === 1 ? "session" : "sessions"} saved for ${replaceYear} and saves this sheet's instead. Use this when the sheet is the full, corrected season.`
                        : "Only when every row is in the same year."}
                    </span>
                  </span>
                </label>
              </fieldset>

              <PreviewTable rows={rows} mode={mode} />

              {toSend.length > MAX_IMPORT_ROWS && (
                <div className="mt-4 max-w-xl">
                  <Notice tone="error">
                    That's {toSend.length} sessions; one import takes up to {MAX_IMPORT_ROWS}. Split
                    the sheet (for example, one season at a time).
                  </Notice>
                </div>
              )}

              <div className="mt-6">
                {mode === "replace" && replaceYear !== null ? (
                  <ConfirmButton
                    label={`Replace ${replaceYear} with ${toSend.length} sessions`}
                    confirmLabel={`Yes, replace ${replaceYear}`}
                    question={`Delete ${replacing} saved ${replaceYear} sessions and import ${toSend.length}?`}
                    disabled={busy || blocked}
                    onConfirm={() => void submit()}
                  />
                ) : (
                  <button
                    type="button"
                    className={primaryButton}
                    disabled={busy || blocked}
                    onClick={() => void submit()}
                  >
                    {busy
                      ? "Importing…"
                      : toSend.length === 0
                        ? "Nothing new to import"
                        : `Import ${toSend.length} ${toSend.length === 1 ? "session" : "sessions"}`}
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}

function PreviewTable({ rows, mode }: { rows: ImportRow[]; mode: Mode }) {
  const status = (row: ImportRow) => {
    if (!row.input) return <span className="font-semibold text-red-400">Problem</span>;
    if (row.duplicate && mode === "add") return <span className="text-muted">Already saved</span>;
    return <span className="font-semibold text-white">Import</span>;
  };
  const cell = "px-2 py-1.5 align-top whitespace-nowrap";
  return (
    <div className="mt-6 max-h-[32rem] overflow-auto rounded-lg border border-line">
      <table className="w-full border-collapse text-sm">
        <thead className="sticky top-0 bg-panel text-left text-gold">
          <tr>
            <th scope="col" className={cell}>
              Row
            </th>
            <th scope="col" className={cell}>
              Status
            </th>
            <th scope="col" className={cell}>
              Date
            </th>
            <th scope="col" className={cell}>
              Location
            </th>
            <th scope="col" className={cell}>
              Game
            </th>
            <th scope="col" className={`${cell} text-right`}>
              Buy-in
            </th>
            <th scope="col" className={`${cell} text-right`}>
              Color up
            </th>
            <th scope="col" className={`${cell} text-right`}>
              W/L
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.line} className="border-t border-line">
              <td className={cell}>{row.line}</td>
              <td className={cell}>{status(row)}</td>
              {row.input ? (
                <>
                  <td className={cell}>{formatDate(row.input.date)}</td>
                  <td className={cell}>{row.input.venue}</td>
                  <td className={cell}>{row.input.game}</td>
                  <td className={`${cell} text-right`}>{formatMoney(row.input.buyInCents)}</td>
                  <td className={`${cell} text-right`}>{formatMoney(row.input.colorUpCents)}</td>
                  <td className={`${cell} text-right`}>
                    <Money cents={row.input.colorUpCents - row.input.buyInCents} signed />
                  </td>
                </>
              ) : (
                <td colSpan={6} className="px-2 py-1.5 text-red-400">
                  {row.errors.join("; ")}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
