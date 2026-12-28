import { task } from "@trigger.dev/sdk";
import { upsertCafeRow } from "../lib/airtable";

/**
 * Task 3: save one cafe row to Airtable.
 * Kept separate so an Airtable hiccup only retries the save, and never re-scrapes
 * the cafe (which would spend Firecrawl credits again).
 * Upsert on "Cafe ID": retrying never creates a duplicate row.
 */
export const saveCafe = task({
  id: "save-cafe",
  retry: {
    maxAttempts: 5,
    minTimeoutInMs: 5000,
    maxTimeoutInMs: 60000, // Airtable's rate-limit lockout is about 30 seconds
    factor: 2,
  },
  run: async (payload: { fields: Record<string, unknown> }) => {
    await upsertCafeRow(payload.fields);
    return { saved: true };
  },
});
