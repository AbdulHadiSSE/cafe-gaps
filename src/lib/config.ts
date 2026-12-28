// All the knobs for the weekly scan live here.

export const CAFES_PER_RUN = 5;

/** Hard limit on Firecrawl credits for one weekly run ("under 50" = at most 49). */
export const MAX_CREDITS_PER_RUN = 49;

/** One page of Maps search results (20 places) costs this many credits. */
export const MAPS_CREDITS_PER_PAGE = 10;

/** At most this many Maps pages per run (2 x 10 = 20 credits). */
export const MAX_MAPS_PAGES_PER_RUN = 2;

/** Each cafe check may scrape at most this many pages (homepage + one menu page). */
export const MAX_SCRAPES_PER_CAFE = 2;

/** One "order online" web search per cafe costs this many credits. */
export const SEARCH_CREDITS = 2;

/**
 * Credits we set aside per cafe before checking it: 2 scrapes + 1 search (2), plus 1 spare
 * for a retry. Even with 2 Maps pages (20), all 5 cafes fit: 20 + 5 x 5 = 45.
 * A cafe check that fails is counted at this cost.
 */
export const RESERVED_CREDITS_PER_CAFE = 5;

/** Row "Key" in the Settings table that remembers where next week's search should start. */
export const SEARCH_POSITION_KEY = "search_position";

/** A site whose server takes longer than this to answer counts as slow. */
export const SLOW_SECONDS = 3;

/**
 * Searches to work through, in order. When one runs out of pages,
 * the next week moves on to the next phrase.
 */
export const SEARCH_QUERIES = [
  "cafe Fort Lauderdale FL",
  "coffee shop Fort Lauderdale FL",
  "bakery cafe Fort Lauderdale FL",
  "breakfast cafe Fort Lauderdale FL",
  "espresso bar Fort Lauderdale FL",
];

export const LOCALITY = "Fort Lauderdale";

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing ${name}. Add it to your .env file (local) or the Trigger.dev dashboard Environment Variables (cloud).`
    );
  }
  return value;
}
