import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        // Frontend components and shared domain logic.
        plugins: [react()],
        test: {
          name: "app",
          include: ["src/**/*.test.{ts,tsx}", "shared/**/*.test.ts"],
          environment: "happy-dom",
          setupFiles: ["src/test/setup.ts"],
        },
      },
      {
        // The media host (PHP on DreamHost, plus its Node stand-in), over real HTTP.
        test: {
          name: "media-host",
          include: ["media-host/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        // Worker API, exercised end-to-end against a real local D1 database.
        test: {
          name: "api",
          include: ["worker/**/*.test.ts"],
          environment: "node",
        },
      },
    ],
  },
});
