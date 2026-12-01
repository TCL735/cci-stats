import { Link, NavLink, Outlet, ScrollRestoration, useNavigation } from "react-router";
import { links } from "../theme";
import { ExternalLink } from "./ExternalLink";

const navLink = ({ isActive }: { isActive: boolean }) =>
  `border-b-2 pb-1 hover:text-white ${isActive ? "border-gold text-white" : "border-transparent text-gold"}`;

export function Layout() {
  const loading = useNavigation().state === "loading";

  return (
    <div className="mx-auto flex min-h-dvh max-w-screen-2xl flex-col px-4 sm:px-6">
      <header className="flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-line py-4">
        <Link to="/" className="text-xl font-extrabold tracking-wide text-gold hover:text-white">
          CCI<span className="text-muted">.Vegas</span>
        </Link>
        <nav aria-label="Main" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <NavLink to="/" end className={navLink}>
            Trackers
          </NavLink>
          <NavLink to="/about" className={navLink}>
            About
          </NavLink>
          <ExternalLink href={links.instagram}>Instagram</ExternalLink>
          <ExternalLink href={links.podcast}>Podcast</ExternalLink>
          <ExternalLink href={links.merch}>Merch giveaway</ExternalLink>
        </nav>
      </header>

      <main
        className={`flex-1 py-6 transition-opacity ${loading ? "opacity-60" : ""}`}
        aria-busy={loading}
      >
        <Outlet />
      </main>

      <footer className="border-t border-line py-4 text-sm">
        A <ExternalLink href={links.casinoTears}>Casino Tears</ExternalLink> project.
      </footer>
      <ScrollRestoration />
    </div>
  );
}
