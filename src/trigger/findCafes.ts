import { logger, task } from "@trigger.dev/sdk";
import { readSeenState, saveSearchPosition } from "../lib/airtable";
import { makeCafeId } from "../lib/cafeId";
import { CAFES_PER_RUN, LOCALITY, MAX_MAPS_PAGES_PER_RUN, SEARCH_QUERIES } from "../lib/config";
import { mapsSearch, type MapsPage } from "../lib/firecrawl";
import type { FindCafesOutput, FoundCafe } from "../lib/types";

/**
 * Task 1: find new cafes.
 * Reads Airtable to learn which cafes were already found (and where the search
 * stopped last week), then asks the Maps search for more, skipping any repeats.
 */
export const findCafes = task({
  id: "find-cafes",
  retry: { maxAttempts: 2 },
  run: async (payload: { count?: number }): Promise<FindCafesOutput> => {
    const count = payload.count ?? CAFES_PER_RUN;

    // Free: read what earlier weeks already saved.
    const state = await readSeenState(SEARCH_QUERIES);
    logger.log("Already saved cafes", { count: state.seenIds.size, startQuery: state.lastQuery, startPage: state.lastPage });

    let qi = state.lastQuery ? SEARCH_QUERIES.indexOf(state.lastQuery) : 0;
    let page = state.lastPage;
    const picked: FoundCafe[] = [];
    const pickedIds = new Set<string>();
    let pagesFetched = 0;
    let creditsUsed = 0;

    while (picked.length < count && pagesFetched < MAX_MAPS_PAGES_PER_RUN && qi < SEARCH_QUERIES.length) {
      const query = SEARCH_QUERIES[qi];
      let result: MapsPage;
      try {
        result = await mapsSearch(query, LOCALITY, page);
      } catch (err) {
        // "not_found" means this search has no more places here: move on to the next phrase.
        if (/not_found/i.test(String(err))) {
          logger.warn("Search has no more places, moving to next phrase", { query, page });
          qi++;
          page = 0;
          continue;
        }
        // We already paid for a page: keep what we have instead of retrying (and paying again).
        if (pagesFetched > 0) {
          logger.warn("Second Maps page failed; continuing with the cafes already found", { error: String(err) });
          break;
        }
        throw err; // first page failed: let Trigger.dev retry
      }
      pagesFetched++;
      creditsUsed += result.creditsUsed;
      logger.log("Maps page fetched", { query, page, places: result.places.length, credits: result.creditsUsed });

      for (const place of result.places) {
        if (picked.length >= count) break;
        if (place.business_status && place.business_status !== "operational") continue;
        const cafeId = makeCafeId({
          placeId: place.place_id,
          website: place.website,
          name: place.name,
          address: place.address,
        });
        if (state.seenIds.has(cafeId) || pickedIds.has(cafeId)) continue;
        pickedIds.add(cafeId);
        picked.push({
          cafeId,
          name: place.name,
          address: place.address,
          phone: place.phone,
          website: place.website,
          mapsUrl: place.maps_url,
          rating: place.rating,
          reviewCount: place.review_count,
          mapsHasHours: Array.isArray(place.opening_hours) && place.opening_hours.length > 0,
          searchQuery: query,
          searchPage: page,
        });
      }

      // Got enough: next week starts on this same page (it may still have unseen cafes).
      if (picked.length >= count) break;
      // This page is used up: next page, or the next search phrase if there are no more pages.
      if (result.hasMore) {
        page++;
      } else {
        qi++;
        page = 0;
      }
    }

    if (qi >= SEARCH_QUERIES.length) {
      logger.error(
        "ALL SEARCH PHRASES USED UP: no more new cafes can be found. Add more phrases to SEARCH_QUERIES in src/lib/config.ts."
      );
    } else {
      // Remember where to start next week, even if this week found nothing new.
      // Never throw here: a retry of this task would pay for the Maps search again.
      try {
        await saveSearchPosition(SEARCH_QUERIES[qi], page);
      } catch (err) {
        logger.error("Could not save the search position to the Settings table", { error: String(err) });
      }
    }

    if (picked.length === 0) {
      logger.error("NO NEW CAFES FOUND THIS WEEK", { pagesFetched, creditsUsed });
    }
    logger.log("New cafes picked", { picked: picked.map((c) => c.name), creditsUsed });
    return { cafes: picked, mapsPagesFetched: pagesFetched, creditsUsed };
  },
});
