// /admin: the portal's start page. Logging a session is one tap away; below it, every
// tracker with its latest season at a glance.
import { Link } from "react-router";
import type { AdminPersona } from "../../shared/schema";
import { Money } from "../components/Money";
import { useMe } from "./AdminLayout";
import { Badge, Notice, PageHeading, primaryButton, Swatches, secondaryButton } from "./ui";

export function AdminHome() {
  const me = useMe();

  return (
    <>
      <title>Admin · CCI.Vegas</title>
      <PageHeading>Admin</PageHeading>

      {me.personas.length === 0 ? (
        <Notice tone="info">
          {me.isAdmin
            ? "There are no trackers yet. Create the first one below."
            : `Your sign-in (${me.email}) isn't linked to a tracker yet. Ask the site admin to add you.`}
        </Notice>
      ) : (
        <div className="mb-8 flex flex-col gap-3 sm:flex-row">
          <Link to="/admin/log" className={`${primaryButton} text-lg sm:min-w-64`}>
            ＋ Log a session
          </Link>
          <Link to="/admin/import" className={secondaryButton}>
            Import a spreadsheet
          </Link>
        </div>
      )}

      {me.personas.length > 0 && (
        <section aria-labelledby="trackers-heading">
          <h2 id="trackers-heading" className="mb-3 text-lg font-bold text-gold">
            Trackers
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {me.personas.map((tracker) => (
              <TrackerCard key={tracker.id} tracker={tracker} />
            ))}
          </ul>
        </section>
      )}

      {me.isAdmin && (
        <p className="mt-6">
          <Link to="/admin/trackers/new" className={secondaryButton}>
            New tracker
          </Link>
        </p>
      )}
    </>
  );
}

function TrackerCard({ tracker }: { tracker: AdminPersona }) {
  const latest = tracker.seasons[0];
  return (
    <li>
      <Link
        to={`/admin/trackers/${tracker.id}`}
        className="flex h-full flex-col rounded-lg border border-line bg-panel p-4 hover:border-gold"
      >
        <span className="flex items-center gap-2">
          <Swatches winColor={tracker.winColor} lossColor={tracker.lossColor} />
          <span className="font-bold text-white">{tracker.displayName}</span>
        </span>
        {!tracker.isPublic && (
          <span className="mt-2">
            <Badge tone="warn">Hidden from the site</Badge>
          </span>
        )}
        <span className="mt-3 text-sm">
          {latest ? (
            <>
              <span className="font-semibold text-gold">{latest.year}: </span>
              <Money cents={latest.netCents} signed className="font-bold" /> · {latest.sessions}{" "}
              {latest.sessions === 1 ? "session" : "sessions"}
            </>
          ) : (
            "No sessions yet"
          )}
        </span>
      </Link>
    </li>
  );
}
