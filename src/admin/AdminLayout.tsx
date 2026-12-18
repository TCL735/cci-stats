// The admin portal's frame: who's signed in, the portal's own menu, and what to show when
// the sign-in is missing or a page fails to load.
import {
  isRouteErrorResponse,
  Link,
  NavLink,
  Outlet,
  useLoaderData,
  useRouteError,
  useRouteLoaderData,
} from "react-router";
import type { AdminPersona, MeResponse } from "../../shared/schema";
import { AdminApiError, adminApi, errorMessage, SignedOutError } from "./api";
import { textLink } from "./ui";

export const ADMIN_ROUTE_ID = "admin";

export function adminLoader({ request }: { request: Request }) {
  return adminApi.me(request.signal);
}

/** Every navigation inside the portal re-reads who's signed in and the trackers' totals. */
export function alwaysRevalidate() {
  return true;
}

/** The signed-in person and the trackers they manage (all of them, for admins). */
export function useMe(): MeResponse {
  const me = useRouteLoaderData(ADMIN_ROUTE_ID) as MeResponse | undefined;
  if (!me) throw new Error("useMe() must be used inside the admin portal");
  return me;
}

/** A tracker from the URL's :id, or null if it doesn't exist or isn't the caller's. */
export function useTracker(id: string | undefined): AdminPersona | null {
  return useMe().personas.find((p) => String(p.id) === id) ?? null;
}

/** For a tracker or session that doesn't exist, or that the signed-in person can't manage. */
export function NotFoundPanel() {
  return (
    <section className="max-w-xl py-8">
      <title>Not found · CCI.Vegas</title>
      <h1 className="text-2xl font-extrabold text-gold">Not found</h1>
      <p className="mt-2">That tracker or session doesn't exist, or it isn't yours to manage.</p>
      <p className="mt-4">
        <Link to="/admin" className={textLink}>
          ← Admin home
        </Link>
      </p>
    </section>
  );
}

const tab = ({ isActive }: { isActive: boolean }) =>
  `rounded px-3 py-1.5 font-semibold ${isActive ? "bg-gold text-black" : "text-gold hover:text-white"}`;

export function AdminLayout() {
  const me = useLoaderData<MeResponse>();
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <nav aria-label="Admin" className="-ml-3 flex flex-wrap gap-1 text-sm">
          <NavLink to="/admin" end className={tab}>
            Trackers
          </NavLink>
          <NavLink to="/admin/log" className={tab}>
            Log a session
          </NavLink>
          <NavLink to="/admin/import" className={tab}>
            Import
          </NavLink>
          <NavLink to="/admin/venues" className={tab}>
            Locations
          </NavLink>
          {me.isAdmin && (
            <NavLink to="/admin/home-page" className={tab}>
              Home page
            </NavLink>
          )}
        </nav>
        <p className="text-xs">
          Signed in as <span className="text-white">{me.email}</span>
          {me.isAdmin ? " (admin)" : ""} ·{" "}
          {/* Cloudflare Access's own sign-out page. A full page load, not a route. */}
          <a href="/cdn-cgi/access/logout" className={textLink}>
            Sign out
          </a>
        </p>
      </div>
      <Outlet />
    </div>
  );
}

export function AdminErrorPage() {
  const error = useRouteError();
  const here = window.location.pathname + window.location.search;

  if (error instanceof SignedOutError) {
    return (
      <section className="max-w-xl py-8">
        <title>Sign in · CCI.Vegas</title>
        <h1 className="text-2xl font-extrabold text-gold">Sign in to manage the trackers</h1>
        <p className="mt-2">
          Signing in takes a one-time code sent to your email. Only approved emails can sign in.
        </p>
        <a
          href={here}
          className="mt-5 inline-flex min-h-11 items-center rounded-md bg-gold px-5 font-bold text-black hover:bg-white"
        >
          Sign in
        </a>
        <p className="mt-6 text-sm">
          Already signed in and still seeing this? Your email may not be on the list yet. Ask the
          site admin to add it.
        </p>
      </section>
    );
  }

  // The API answers 404 for anything missing and 403 for a tracker that isn't yours.
  if (
    (isRouteErrorResponse(error) && error.status === 404) ||
    (error instanceof AdminApiError && (error.status === 404 || error.status === 403))
  ) {
    return <NotFoundPanel />;
  }
  console.error(error);
  return (
    <section className="max-w-xl py-8">
      <title>Admin · CCI.Vegas</title>
      <h1 className="text-2xl font-extrabold text-gold">Something went wrong</h1>
      <p className="mt-2">{errorMessage(error)}</p>
      <p className="mt-4 flex gap-4">
        <Link to="/admin" className={textLink}>
          ← Admin home
        </Link>
        <a href={here} className={textLink}>
          Try again
        </a>
      </p>
    </section>
  );
}
