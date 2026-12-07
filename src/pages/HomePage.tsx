import { Link, type LoaderFunctionArgs, useLoaderData } from "react-router";
import type { PersonaSummary } from "../../shared/schema";
import { Money } from "../components/Money";
import { api } from "../lib/api";

export function homeLoader({ request }: LoaderFunctionArgs) {
  return api.personas(request.signal);
}

export function HomePage() {
  const personas = useLoaderData<typeof homeLoader>();

  return (
    <>
      <title>CCI.Vegas · Color Comin' In</title>
      <section className="mb-8">
        <h1 className="text-3xl font-extrabold text-gold">Color Comin' In</h1>
        <p className="mt-2 max-w-2xl">
          Follow all of my bankrolls, up and (hopefully) not down. This is the honest record of a
          disciplined, strategic Vegas player and the part most betting posers, gambling gurus, and
          Vegas content creators leave out. Don’t let the casinos make you cry.
        </p>
      </section>

      {personas.length === 0 ? (
        <p>No trackers are public yet. Check back soon.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {personas.map((persona) => (
            <PersonaCard key={persona.slug} persona={persona} />
          ))}
        </ul>
      )}
    </>
  );
}

function PersonaCard({ persona }: { persona: PersonaSummary }) {
  const [latest, ...older] = persona.seasons;

  return (
    <li className="flex flex-col rounded-lg border border-line bg-panel p-4">
      <h2 className="text-lg font-bold">
        <Link to={`/${persona.slug}`} className="text-gold hover:text-white">
          {persona.displayName}
        </Link>
      </h2>
      {persona.bio && <p className="mt-1 text-sm">{persona.bio}</p>}

      {latest ? (
        <div className="mt-4">
          <div className="text-xs font-semibold tracking-wide text-gold uppercase">
            {latest.year} season
          </div>
          <Money cents={latest.netCents} signed className="text-2xl font-extrabold" />
          <div className="text-sm">
            {latest.sessions} sessions · {latest.trips} trips
          </div>
        </div>
      ) : (
        <p className="mt-4 text-sm">No sessions logged yet.</p>
      )}

      {older.length > 0 && (
        <nav aria-label={`Earlier seasons for ${persona.displayName}`} className="mt-3 text-sm">
          Earlier:{" "}
          {older.map((season, i) => (
            <span key={season.year}>
              {i > 0 && ", "}
              <Link to={`/${persona.slug}/${season.year}`} className="text-gold hover:text-white">
                {season.year}
              </Link>
            </span>
          ))}
        </nav>
      )}
    </li>
  );
}
