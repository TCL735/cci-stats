import type { RouteObject } from "react-router";
import { Layout } from "./components/Layout";
import { LoadingScreen } from "./components/LoadingScreen";
import { RouteError } from "./components/RouteError";
import { AboutPage } from "./pages/AboutPage";
import { HomePage, homeLoader } from "./pages/HomePage";
import { PersonaPage, personaLoader } from "./pages/PersonaPage";
import { SeasonPage, seasonLoader } from "./pages/SeasonPage";

/** The app's routes. main.tsx turns them into the browser router; tests use a memory router. */
export const routes: RouteObject[] = [
  {
    element: <Layout />,
    hydrateFallbackElement: <LoadingScreen />,
    children: [
      {
        // Errors render inside the layout, so the header and nav stay usable.
        errorElement: <RouteError />,
        children: [
          { index: true, loader: homeLoader, element: <HomePage /> },
          { path: "about", element: <AboutPage /> },
          { path: ":slug", loader: personaLoader, element: <PersonaPage /> },
          { path: ":slug/:year", loader: seasonLoader, element: <SeasonPage /> },
          {
            path: "*",
            loader: () => {
              throw new Response("Not found", { status: 404 });
            },
          },
        ],
      },
    ],
  },
];
