// /:slug opens the persona's latest public season. Only a persona with no public
// sessions yet actually renders this page.
import { Link, type LoaderFunctionArgs, redirect, useLoaderData } from "react-router";
import { api } from "../lib/api";
import { notFoundOn404 } from "../lib/loaders";

export async function personaLoader({ params, request }: LoaderFunctionArgs) {
  const persona = await notFoundOn404(() => api.persona(params.slug ?? "", request.signal));
  const latest = persona.seasons[0];
  if (latest) throw redirect(`/${persona.slug}/${latest.year}`);
  return persona;
}

export function PersonaPage() {
  const persona = useLoaderData<typeof personaLoader>();
  return (
    <section>
      <title>{`${persona.displayName} · CCI.Vegas`}</title>
      <h1 className="text-3xl font-extrabold text-gold">{persona.displayName}</h1>
      {persona.bio && <p className="mt-2 max-w-2xl">{persona.bio}</p>}
      <p className="mt-6">No sessions have been logged yet. Check back soon.</p>
      <Link to="/" className="mt-4 inline-block text-gold hover:text-white">
        ← All trackers
      </Link>
    </section>
  );
}
