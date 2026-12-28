import { syncEnvVars } from "@trigger.dev/build/extensions/core";
import { defineConfig } from "@trigger.dev/sdk";

// Copied from .env to Trigger.dev Production when deploying from this computer (stored there as hidden secrets).
// GitHub builds have no .env, so they skip this and keep the keys already in Production.
const PRODUCTION_KEYS = ["FIRECRAWL_API_KEY", "AIRTABLE_TOKEN", "AIRTABLE_BASE_ID"];

export default defineConfig({
  project: "proj_xhciscmurlnjrclruhgv",
  runtime: "node",
  logLevel: "log",
  // No single run may take longer than 5 minutes.
  maxDuration: 300,
  retries: {
    enabledInDev: true,
    default: {
      maxAttempts: 2,
      minTimeoutInMs: 2000,
      maxTimeoutInMs: 20000,
      factor: 2,
      randomize: true,
    },
  },
  dirs: ["./src/trigger"],
  build: {
    extensions: [
      syncEnvVars(({ environment }) => {
        if (environment !== "prod") return;
        const missing = PRODUCTION_KEYS.filter((name) => !process.env[name]);
        if (missing.length > 0) {
          console.log(`Not syncing keys (missing: ${missing.join(", ")}). Keeping the ones already in Production.`);
          return;
        }
        return PRODUCTION_KEYS.map((name) => ({ name, value: process.env[name]!, isSecret: true }));
      }),
    ],
  },
});
