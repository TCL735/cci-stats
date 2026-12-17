import { Link, NavLink, Outlet, ScrollRestoration, useMatches, useNavigation } from "react-router";
import { links } from "../theme";
import { ExternalLink } from "./ExternalLink";

const navLink = ({ isActive }: { isActive: boolean }) =>
  `border-b-2 pb-1 text-mint hover:text-white ${isActive ? "border-mint" : "border-transparent"}`;

export function Layout() {
  const loading = useNavigation().state === "loading";
  // The site is in capitals, like casinotears.vegas. The admin portal's pages keep normal
  // case: it's a data-entry tool, and what's typed into its fields wouldn't be capitalized.
  // Buttons don't inherit text-transform, so they're capitalized explicitly.
  const inPortal = useMatches().some((match) => match.id === "admin");

  return (
    <div className="mx-auto flex min-h-dvh max-w-screen-2xl flex-col px-4 sm:px-6">
      <header className="flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-line py-4 uppercase">
        <Link to="/" className="text-xl font-extrabold tracking-wide text-mint hover:text-white">
          CCI.Vegas
        </Link>
        <nav aria-label="Main" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          {/* Both go to the trackers list for now. */}
          <NavLink to="/" end className={navLink}>
            Trackers
          </NavLink>
          {/* A full page load, never a client-side navigation: Cloudflare Access only asks
              for sign-in when the browser actually requests /admin from the server. */}
          <NavLink to="/admin" reloadDocument className={navLink}>
            Admin
          </NavLink>
        </nav>
      </header>

      <main
        className={`flex-1 py-6 transition-opacity ${loading ? "opacity-60" : ""} ${inPortal ? "" : "uppercase [&_button]:uppercase"}`}
        aria-busy={loading}
      >
        <Outlet />
      </main>

      <footer className="border-t border-line py-4 text-sm uppercase">
        A <ExternalLink href={links.casinoTears}>Casino Tears</ExternalLink> project.
      </footer>
      <ScrollRestoration />
    </div>
  );
}
