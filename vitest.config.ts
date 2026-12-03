import { defineConfig, configDefaults } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Pure-logic suite — no DB, no network. Anything that needs a
    // running Postgres / SMTP should live in a separate integration
    // suite we run on demand, not on every `npm test`. The PGlite-backed
    // integration suite (test/integration/**) is run via `npm run test:int`.
    exclude: [...configDefaults.exclude, "test/integration/**"],
    environment: "node",
    // The Windows suite also starts child Node and Git processes. Bound worker
    // concurrency so those checks retain their original per-test time limit.
    maxWorkers: 4,
    // Surface uncaught promise rejections as failures instead of
    // letting them sit silently.
    dangerouslyIgnoreUnhandledErrors: false,
  },
});
