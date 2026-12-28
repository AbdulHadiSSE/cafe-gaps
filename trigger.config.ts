import { syncEnvVars } from "@trigger.dev/build/extensions/core";
import { defineConfig } from "@trigger.dev/sdk";

// Copied from .env to Trigger.dev Production on every deploy (stored there as hidden secrets).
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
        return PRODUCTION_KEYS.map((name) => {
          const value = process.env[name];
          if (!value) throw new Error(`Missing ${name} in .env, so nothing was deployed.`);
          return { name, value, isSecret: true };
        });
      }),
    ],
  },
});
