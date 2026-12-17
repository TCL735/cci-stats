// /admin/sessions/:id: fix or delete a saved session.
import { type FormEvent, useMemo, useState } from "react";
import { Link, type LoaderFunctionArgs, useLoaderData, useNavigate } from "react-router";
import { yearOf } from "../../shared/dates";
import { useMe } from "./AdminLayout";
import { AdminApiError, adminApi } from "./api";
import { MediaSection } from "./media/MediaViews";
import { SessionFields } from "./SessionFields";
import {
  type FieldErrors,
  fieldErrorsFromIssues,
  type SessionField,
  type SessionFormValues,
  toSessionInput,
  valuesFromSession,
} from "./sessionForm";
import {
  ConfirmButton,
  ErrorNotice,
  PageHeading,
  primaryButton,
  secondaryButton,
  textLink,
} from "./ui";

export async function editSessionLoader({ params, request }: LoaderFunctionArgs) {
  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Response("Not found", { status: 404 });
  const [session, venues] = await Promise.all([
    adminApi.session(id, request.signal),
    adminApi.venues(request.signal),
  ]);
  return { session, venues };
}

export function EditSessionPage() {
  const { session, venues } = useLoaderData<typeof editSessionLoader>();
  const me = useMe();
  const navigate = useNavigate();
  const [values, setValues] = useState<SessionFormValues>(() => valuesFromSession(session));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const venueNames = useMemo(() => venues.map((v) => v.name), [venues]);

  const tracker = me.personas.find((p) => p.id === session.personaId);
  const back = `/admin/trackers/${session.personaId}?year=${yearOf(session.date)}`;

  function change<F extends SessionField>(field: F, value: SessionFormValues[F]) {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  }

  async function run(work: () => Promise<unknown>, then: string) {
    setFailure(null);
    setBusy(true);
    try {
      await work();
      navigate(then);
    } catch (error) {
      if (error instanceof AdminApiError && error.issues.length > 0) {
        setErrors(fieldErrorsFromIssues(error.issues));
      }
      setFailure(error);
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const converted = toSessionInput(values);
    if (!converted.ok) {
      setErrors(converted.errors);
      return;
    }
    // Back to the season the session is in now (the date may have moved it).
    const year = yearOf(converted.input.date);
    void run(
      () => adminApi.updateSession(session.id, converted.input),
      `/admin/trackers/${session.personaId}?year=${year}`,
    );
  }

  return (
    <>
      <title>Edit session · CCI.Vegas</title>
      <p className="mb-3">
        <Link to={back} className={textLink}>
          ← {tracker?.displayName ?? "Back"}
        </Link>
      </p>
      <PageHeading>Edit session</PageHeading>
      <form onSubmit={save} noValidate className="max-w-xl space-y-4">
        <SessionFields
          values={values}
          errors={errors}
          onChange={change}
          venues={venueNames}
          games={[]}
        />
        {failure !== null && <ErrorNotice error={failure} />}
        <div className="flex flex-col gap-3 sm:flex-row">
          <button type="submit" className={primaryButton} disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </button>
          <Link to={back} className={secondaryButton}>
            Cancel
          </Link>
        </div>
      </form>

      {me.mediaUploads && <MediaSection sessionId={session.id} />}

      <section className="mt-10 max-w-xl border-t border-line pt-6">
        <h2 className="mb-2 font-bold text-gold">Delete this session</h2>
        <p className="mb-3 text-sm">
          To keep it but take it off the public site, untick “Show this session on the public site”
          instead.{me.mediaUploads && " Its photos and videos are deleted with it."}
        </p>
        <ConfirmButton
          label="Delete session"
          confirmLabel="Yes, delete it"
          question="Delete this session for good?"
          disabled={busy}
          onConfirm={() => void run(() => adminApi.deleteSession(session.id), back)}
        />
      </section>
    </>
  );
}
