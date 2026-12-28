import { logger, task } from "@trigger.dev/sdk";
import { webSearch } from "../lib/firecrawl";
import { pickOrderingPlaces, type OrderingSearch } from "../lib/ordering";

/**
 * Task: search the web for one cafe's ordering pages (2 credits).
 * Its own task, so if the search fails only the search retries.
 */
export const findOrdering = task({
  id: "find-ordering",
  retry: { maxAttempts: 3 },
  queue: { concurrencyLimit: 2 },
  run: async (payload: { name: string; address: string | null }): Promise<OrderingSearch & { creditsUsed: number }> => {
    const { results, creditsUsed } = await webSearch(`${payload.name} Fort Lauderdale order online`);
    const places = pickOrderingPlaces(payload, results);
    logger.log("Ordering search done", { name: payload.name, creditsUsed, ...places, allResults: results.map((r) => r.url) });
    return { ...places, creditsUsed };
  },
});
