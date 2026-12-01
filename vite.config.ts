import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm run dev` serves the React app and runs the Worker API (worker/index.ts) inside
// the real Workers runtime, with a local D1 database, all on one port.
export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
  build: {
    // The largest chunk is ECharts (~185 kB gzipped), which loads only after the page has
    // rendered (see SeasonPage). Warn if anything grows beyond that.
    chunkSizeWarningLimit: 600,
  },
});
