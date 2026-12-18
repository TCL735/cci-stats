import type { RouteObject } from "react-router";
import { Layout } from "./components/Layout";
import { LoadingScreen } from "./components/LoadingScreen";
import { RouteError } from "./components/RouteError";
import { AboutPage } from "./pages/AboutPage";
import { HomePage, homeLoader } from "./pages/HomePage";
import { PersonaPage, personaLoader } from "./pages/PersonaPage";
import { SeasonPage, seasonLoader } from "./pages/SeasonPage";

// The admin portal loads on demand, as one separate chunk (see src/admin/portal.ts).
const portal = () => import("./admin/portal");
const notFound = () => {
  throw new Response("Not found", { status: 404 });
};

/**
 * /admin/*: behind Cloudflare Access sign-in in production. The "admin" route loads who's
 * signed in; the pathless route under it catches page errors below the portal's own menu.
 */
const adminRoute: RouteObject = {
  path: "admin",
  id: "admin",
  lazy: async () => {
    const m = await portal();
    return {
      Component: m.AdminLayout,
      loader: m.adminLoader,
      ErrorBoundary: m.AdminErrorPage,
      shouldRevalidate: m.alwaysRevalidate,
    };
  },
  children: [
    {
      lazy: async () => ({ ErrorBoundary: (await portal()).AdminErrorPage }),
      children: [
        { index: true, lazy: async () => ({ Component: (await portal()).AdminHome }) },
        {
          path: "log",
          lazy: async () => {
            const m = await portal();
            return { Component: m.LogSessionPage, loader: m.logLoader };
          },
        },
        {
          path: "import",
          lazy: async () => ({ Component: (await portal()).ImportPage }),
        },
        {
          path: "venues",
          lazy: async () => {
            const m = await portal();
            return { Component: m.VenuesPage, loader: m.venuesLoader };
          },
        },
        {
          path: "home-page",
          lazy: async () => {
            const m = await portal();
            return { Component: m.HomeTextPage, loader: m.homeTextLoader };
          },
        },
        {
          path: "sessions/:id",
          lazy: async () => {
            const m = await portal();
            return { Component: m.EditSessionPage, loader: m.editSessionLoader };
          },
        },
        {
          path: "trackers/new",
          lazy: async () => ({ Component: (await portal()).TrackerSettingsPage }),
        },
        {
          path: "trackers/:id",
          lazy: async () => {
            const m = await portal();
            return { Component: m.TrackerPage, loader: m.trackerLoader };
          },
        },
        {
          path: "trackers/:id/settings",
          lazy: async () => ({ Component: (await portal()).TrackerSettingsPage }),
        },
        { path: "*", loader: notFound },
      ],
    },
  ],
};

/** The app's routes. main.tsx turns them into the browser router; tests use a memory router. */
export const routes: RouteObject[] = [
  {
    element: <Layout />,
    hydrateFallbackElement: <LoadingScreen />,
    children: [
      adminRoute,
      {
        // Errors render inside the layout, so the header and nav stay usable.
        errorElement: <RouteError />,
        children: [
          { index: true, loader: homeLoader, element: <HomePage /> },
          { path: "about", element: <AboutPage /> },
          { path: ":slug", loader: personaLoader, element: <PersonaPage /> },
          { path: ":slug/:year", loader: seasonLoader, element: <SeasonPage /> },
          { path: "*", loader: notFound },
        ],
      },
    ],
  },
];
