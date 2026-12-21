// The session form's fields, shared by "log a session" and "edit session". The essentials
// come first; the optional details sit behind "More details" so logging at the table is
// quick on a phone.
import { useId } from "react";
import { parseDollars } from "../../shared/money";
import { TABLE_NUMBER_MAX } from "../../shared/schema";
import { Money } from "../components/Money";
import {
  type FieldErrors,
  matchVenue,
  type SessionField,
  type SessionFormValues,
} from "./sessionForm";
import { Field, input } from "./ui";

const OPTIONAL: SessionField[] = [
  "featureBet",
  "hours",
  "crew",
  "dealerGrade",
  "floorGrade",
  "bonus",
  "notes",
];

interface Props {
  values: SessionFormValues;
  errors: FieldErrors;
  onChange: <F extends SessionField>(field: F, value: SessionFormValues[F]) => void;
  /** Saved location names, for suggestions and typo warnings. */
  venues: readonly string[];
  /** This tracker's past games, most recent first, for suggestions. */
  games: readonly string[];
}

export function SessionFields({ values, errors, onChange, venues, games }: Props) {
  const listId = useId();
  const text =
    (field: SessionField) =>
    (event: { target: { value: string } }): void =>
      onChange(field, event.target.value);
  const buyIn = parseDollars(values.buyIn);
  const colorUp = parseDollars(values.colorUp);
  const venue = matchVenue(values.venue, venues);
  const showDetails = OPTIONAL.some((f) => values[f] !== "" || errors[f]);

  return (
    <div className="space-y-4">
      <Field label="Date" error={errors.date}>
        {(a11y) => (
          <input
            {...a11y}
            type="date"
            required
            className={input}
            value={values.date}
            onChange={text("date")}
          />
        )}
      </Field>

      <Field
        label="Location"
        error={errors.venue}
        hint={
          values.venue.trim() === "" ? (
            "Casino (or sportsbook). Pick from the list or type a new one."
          ) : venue.exact ? null : venue.similar.length > 0 ? (
            <>
              New location. Did you mean{" "}
              {venue.similar.map((name, i) => (
                <span key={name}>
                  {i > 0 && " or "}
                  <button
                    type="button"
                    className="font-semibold text-gold underline hover:text-white"
                    onClick={() => onChange("venue", name)}
                  >
                    {name}
                  </button>
                </span>
              ))}
              ?
            </>
          ) : (
            "New location: it will be added to the list."
          )
        }
      >
        {(a11y) => (
          <input
            {...a11y}
            required
            className={input}
            list={`${listId}-venues`}
            autoComplete="off"
            maxLength={80}
            value={values.venue}
            onChange={text("venue")}
          />
        )}
      </Field>
      <datalist id={`${listId}-venues`}>
        {venues.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      <div className="grid grid-cols-2 gap-3">
        <Field
          label="Game"
          error={errors.game}
          hint={values.game.trim() || games.length ? null : "For example: $25 Craps"}
        >
          {(a11y) => (
            <input
              {...a11y}
              required
              className={input}
              list={`${listId}-games`}
              autoComplete="off"
              maxLength={80}
              value={values.game}
              onChange={text("game")}
            />
          )}
        </Field>
        <Field
          label="Table #"
          error={errors.tableNumber}
          hint={values.tableNumber.trim() ? null : "Optional. Like 252, or corner table"}
        >
          {(a11y) => (
            <input
              {...a11y}
              className={input}
              autoComplete="off"
              maxLength={TABLE_NUMBER_MAX}
              value={values.tableNumber}
              onChange={text("tableNumber")}
            />
          )}
        </Field>
      </div>
      <datalist id={`${listId}-games`}>
        {games.map((game) => (
          <option key={game} value={game} />
        ))}
      </datalist>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Buy-in ($)" error={errors.buyIn}>
          {(a11y) => (
            <input
              {...a11y}
              required
              inputMode="decimal"
              placeholder="0"
              className={input}
              value={values.buyIn}
              onChange={text("buyIn")}
            />
          )}
        </Field>
        <Field label="Color up ($)" error={errors.colorUp}>
          {(a11y) => (
            <input
              {...a11y}
              required
              inputMode="decimal"
              placeholder="0"
              className={input}
              value={values.colorUp}
              onChange={text("colorUp")}
            />
          )}
        </Field>
      </div>
      <p className="text-sm" aria-live="polite">
        Win/loss:{" "}
        {buyIn !== null && colorUp !== null ? (
          <Money cents={colorUp - buyIn} signed className="text-lg font-bold" />
        ) : (
          "—"
        )}
      </p>

      <details open={showDetails} className="rounded-lg border border-line p-3">
        <summary className="cursor-pointer font-semibold text-gold">
          More details <span className="font-normal text-muted">(optional)</span>
        </summary>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Feature bet" error={errors.featureBet}>
            {(a11y) => (
              <input
                {...a11y}
                className={input}
                maxLength={80}
                value={values.featureBet}
                onChange={text("featureBet")}
              />
            )}
          </Field>
          <Field label="Hours played" error={errors.hours} hint="Like 1.5 or 1:30">
            {(a11y) => (
              <input
                {...a11y}
                inputMode="decimal"
                className={input}
                value={values.hours}
                onChange={text("hours")}
              />
            )}
          </Field>
          <Field label="Crew" error={errors.crew}>
            {(a11y) => (
              <input
                {...a11y}
                className={input}
                maxLength={200}
                value={values.crew}
                onChange={text("crew")}
              />
            )}
          </Field>
          <Field label="Bonus" error={errors.bonus}>
            {(a11y) => (
              <input
                {...a11y}
                className={input}
                maxLength={80}
                value={values.bonus}
                onChange={text("bonus")}
              />
            )}
          </Field>
          <Field label="Dealers grade" error={errors.dealerGrade}>
            {(a11y) => (
              <input
                {...a11y}
                className={input}
                maxLength={10}
                value={values.dealerGrade}
                onChange={text("dealerGrade")}
              />
            )}
          </Field>
          <Field label="Floor/Box grade" error={errors.floorGrade}>
            {(a11y) => (
              <input
                {...a11y}
                className={input}
                maxLength={10}
                value={values.floorGrade}
                onChange={text("floorGrade")}
              />
            )}
          </Field>
          <Field label="Notes" error={errors.notes} className="sm:col-span-2">
            {(a11y) => (
              <textarea
                {...a11y}
                rows={3}
                className={input}
                maxLength={2000}
                value={values.notes}
                onChange={text("notes")}
              />
            )}
          </Field>
        </div>
      </details>

      <label className="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          className="size-5 accent-gold"
          checked={values.isPublic}
          onChange={(event) => onChange("isPublic", event.target.checked)}
        />
        <span>Show this session on the public site</span>
      </label>
    </div>
  );
}
