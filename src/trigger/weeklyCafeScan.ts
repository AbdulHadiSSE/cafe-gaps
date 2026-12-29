import { logger, schedules } from "@trigger.dev/sdk";
import { MAX_CREDITS_PER_RUN, RESERVED_CREDITS_PER_CAFE } from "../lib/config";
import { checkCafe } from "./checkCafe";
import { findCafes } from "./findCafes";

/**
 * The weekly job: every Monday at 8:00 AM New York time (handles daylight saving).
 * 1. findCafes picks 5 new cafes.
 * 2. checkCafe runs once per cafe (each retries on its own) and saves its row.
 */
export const weeklyCafeScan = schedules.task({
  id: "weekly-cafe-scan",
  cron: {
    pattern: "0 8 * * 1",
    timezone: "America/New_York",
    window: "5m", // start within 5 minutes of 8:00 (the default is up to 60 minutes late)
    environments: ["PRODUCTION"], // never also run from a laptop dev session (double credits)
  },
  // Do not retry the whole job: a retry would search again and spend more credits.
  // The two smaller tasks retry on their own.
  retry: { maxAttempts: 1 },
  run: async (payload) => {
    const foundOn = new Date(payload.timestamp).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

    const found = await findCafes.triggerAndWait({}).unwrap();
    let creditsUsed = found.creditsUsed;

    // Credit guard: only check as many cafes as the remaining budget allows,
    // setting aside the worst case (RESERVED_CREDITS_PER_CAFE) for each one.
    const remaining = MAX_CREDITS_PER_RUN - creditsUsed;
    const affordable = Math.max(0, Math.floor(remaining / RESERVED_CREDITS_PER_CAFE));
    const cafes = found.cafes.slice(0, affordable);
    if (cafes.length < found.cafes.length) {
      logger.warn("Skipping some cafes to stay under the credit limit", { remaining, skipped: found.cafes.length - cafes.length });
    }
    if (cafes.length === 0) {
      logger.warn("No new cafes to check this week", { creditsUsed });
      return { foundOn, checked: 0, creditsUsed };
    }

    const batch = await checkCafe.batchTriggerAndWait(cafes.map((cafe) => ({ payload: { cafe, foundOn } })));

    const results = [];
    const failed = [];
    for (const run of batch.runs) {
      if (run.ok) {
        results.push(run.output);
        creditsUsed += run.output.creditsUsed;
      } else {
        // We can't see what a failed check spent, so count it at the reserved worst case.
        creditsUsed += RESERVED_CREDITS_PER_CAFE;
        failed.push({ runId: run.id, error: String(run.error) });
      }
    }

    const summary = {
      foundOn,
      checked: results.length,
      failed: failed.length,
      creditsUsed,
      creditLimit: MAX_CREDITS_PER_RUN,
      cafes: results.map((r) => ({
        name: r.name,
        hasWebsite: r.hasWebsite,
        onlineOrdering: r.onlineOrdering,
        weakWebsite: r.weakWebsite,
        problems: r.problems,
        savedToAirtable: r.saved,
      })),
      failures: failed,
    };
    logger.log("Weekly cafe scan finished", summary);
    return summary;
  },
});
