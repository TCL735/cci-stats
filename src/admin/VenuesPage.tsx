// /admin/venues: the saved locations (casinos, sportsbooks) and their rewards programs.
// Admins can fix a name (which fixes it on every session) or set the rewards program.
import { type FormEvent, useState } from "react";
import { type LoaderFunctionArgs, useLoaderData, useRevalidator } from "react-router";
import type { Venue } from "../../shared/schema";
import { useMe } from "./AdminLayout";
import { adminApi } from "./api";
import {
  ErrorNotice,
  Field,
  input,
  PageHeading,
  primaryButton,
  secondaryButton,
  smallButton,
} from "./ui";

export function venuesLoader({ request }: LoaderFunctionArgs) {
  return adminApi.venues(request.signal);
}

export function VenuesPage() {
  const venues = useLoaderData<Venue[]>();
  const { isAdmin } = useMe();

  return (
    <>
      <title>Locations · CCI.Vegas</title>
      <PageHeading
        sub={
          isAdmin
            ? "New locations are added automatically when a session is logged. Fix a name here and it changes on every session at that location."
            : "New locations are added automatically when a session is logged."
        }
      >
        Locations
      </PageHeading>
      {isAdmin && <AddVenue />}
      <ul className="mt-6 max-w-2xl divide-y divide-line rounded-lg border border-line">
        {venues.map((venue) => (
          <VenueRow key={venue.id} venue={venue} editable={isAdmin} />
        ))}
      </ul>
    </>
  );
}

function VenueRow({ venue, editable }: { venue: Venue; editable: boolean }) {
  const revalidator = useRevalidator();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(venue.name);
  const [program, setProgram] = useState(venue.rewardsProgram ?? "");
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    setBusy(true);
    try {
      await adminApi.updateVenue(venue.id, { name, rewardsProgram: program });
      await revalidator.revalidate();
      setEditing(false);
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <li className="flex items-center justify-between gap-3 px-3 py-2.5">
        <span>
          <span className="font-semibold text-white">{venue.name}</span>
          {venue.rewardsProgram && <span className="text-sm"> · {venue.rewardsProgram}</span>}
        </span>
        {editable && (
          <button type="button" className={smallButton} onClick={() => setEditing(true)}>
            Edit<span className="sr-only"> {venue.name}</span>
          </button>
        )}
      </li>
    );
  }

  return (
    <li className="px-3 py-3">
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          {(a11y) => (
            <input
              {...a11y}
              required
              maxLength={80}
              className={input}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Field label="Rewards program">
          {(a11y) => (
            <input
              {...a11y}
              maxLength={80}
              className={input}
              value={program}
              onChange={(e) => setProgram(e.target.value)}
            />
          )}
        </Field>
        {failure !== null && (
          <div className="sm:col-span-2">
            <ErrorNotice error={failure} />
          </div>
        )}
        <div className="flex gap-2 sm:col-span-2">
          <button type="submit" className={primaryButton} disabled={busy}>
            Save
          </button>
          <button
            type="button"
            className={secondaryButton}
            onClick={() => {
              setName(venue.name);
              setProgram(venue.rewardsProgram ?? "");
              setFailure(null);
              setEditing(false);
            }}
          >
            Cancel
          </button>
        </div>
      </form>
    </li>
  );
}

function AddVenue() {
  const revalidator = useRevalidator();
  const [name, setName] = useState("");
  const [program, setProgram] = useState("");
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    setFailure(null);
    setBusy(true);
    try {
      await adminApi.createVenue({ name, rewardsProgram: program });
      setName("");
      setProgram("");
      await revalidator.revalidate();
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={add} className="grid max-w-2xl gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <Field label="New location">
        {(a11y) => (
          <input
            {...a11y}
            maxLength={80}
            className={input}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>
      <Field label="Rewards program (optional)">
        {(a11y) => (
          <input
            {...a11y}
            maxLength={80}
            className={input}
            value={program}
            onChange={(e) => setProgram(e.target.value)}
          />
        )}
      </Field>
      <button type="submit" className={secondaryButton} disabled={busy || !name.trim()}>
        Add
      </button>
      {failure !== null && (
        <div className="sm:col-span-3">
          <ErrorNotice error={failure} />
        </div>
      )}
    </form>
  );
}
