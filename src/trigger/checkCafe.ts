import { idempotencyKeys, logger, task } from "@trigger.dev/sdk";
import { domainOf, isDeliveryApp, isSocialOrDirectory } from "../lib/cafeId";
import { MAX_SCRAPES_PER_CAFE, SEARCH_CREDITS, SLOW_SECONDS } from "../lib/config";
import { scrapePage, type ScrapedPage } from "../lib/firecrawl";
import { isDeliveryAppLink, orderingNote, toPlace, type OrderingPlace } from "../lib/ordering";
import {
  findMenuLink,
  findOrderingLinks,
  hasHoursText,
  hasMobileViewport,
  isBlockedStatus,
  isImageUrl,
  isPdfUrl,
  listsMenuItems,
  looksImageOnlyMenu,
  looksLikeTextMenu,
  mentionsMenu,
  mentionsOrdering,
  timeSite,
} from "../lib/siteChecks";
import type { CafeCheckResult, FoundCafe } from "../lib/types";
import { findOrdering } from "./findOrdering";
import { saveCafe } from "./saveCafe";

const MAX_ATTEMPTS = 2;

/**
 * Task 2: check ONE cafe for gaps, then hand the row to saveCafe.
 * Runs separately for each cafe, so if one fails only that one retries.
 */
export const checkCafe = task({
  id: "check-cafe",
  retry: { maxAttempts: MAX_ATTEMPTS },
  // Firecrawl's free plan allows 10 scrapes a minute: check at most 2 cafes at once.
  queue: { concurrencyLimit: 2 },
  run: async (payload: { cafe: FoundCafe; foundOn: string }, { ctx }): Promise<CafeCheckResult> => {
    const { cafe, foundOn } = payload;
    const problems: string[] = [];
    const notes: string[] = [];
    let creditsUsed = 0;
    let scrapes = 0;

    const domain = domainOf(cafe.website);
    const deliveryOnly = domain !== null && isDeliveryApp(domain);
    const socialOnly = domain !== null && !deliveryOnly && isSocialOrDirectory(domain);
    const hasWebsite = domain !== null && !socialOnly && !deliveryOnly;

    // Can customers order on the cafe's own website? (no website = no)
    let ownSite: "yes" | "no" | "unknown" = hasWebsite ? "unknown" : "no";
    let ownLink: string | null = null;
    const places: OrderingPlace[] = deliveryOnly ? [toPlace(cafe.website!)] : [];
    let weakWebsite = false;
    let checkedSite = false; // did we manage to look at the site?
    let loadSeconds: number | null = null;
    let hoursOnSite = false;
    let menuOnSite = false;
    let menuImageOnly = false;
    let mobileFriendly = false;

    if (!hasWebsite) {
      if (deliveryOnly) {
        problems.push(`No own website: Maps links to a delivery/ordering page (${domain})`);
      } else if (socialOnly) {
        problems.push(`No website, only a social page (${domain})`);
      } else {
        problems.push("No website listed");
      }
    } else {
      const url = cafe.website!;

      // 1) Speed: plain fetch, costs no Firecrawl credits.
      const timing = await timeSite(url);
      // If the site refused this visit (error page), the time is meaningless: leave it blank.
      const timingUsable = timing.seconds !== null && (timing.status === null || timing.status < 400);
      loadSeconds = timingUsable ? Math.round(timing.seconds! * 10) / 10 : null;

      // 2) Homepage, read fresh (maxAge: 0).
      let home: ScrapedPage | null = null;
      let scrapeError: string | null = null;
      try {
        home = await scrapePage(url, { withHtml: true });
        scrapes++;
        creditsUsed += home.creditsUsed;
      } catch (err) {
        // A scrape that returns no page costs 0 credits, so one retry is cheap.
        if (ctx.attempt.number < MAX_ATTEMPTS) throw err;
        scrapeError = String(err);
        logger.warn("Homepage could not be loaded", { url, error: scrapeError });
      }

      const status = home?.statusCode ?? null;
      if (home && isBlockedStatus(status)) {
        // 401/403/429 usually means the site blocked our robot, not that it is broken.
        notes.push(`Could not check the website automatically (it blocked the robot, error ${status}). Check it by hand.`);
      } else if (!home || (status !== null && status >= 400) || home.markdown.trim().length < 50) {
        problems.push(status && status >= 400 ? `Broken: website returned error ${status}` : "Broken: website did not load or is empty");
        weakWebsite = true;
      } else {
        checkedSite = true;
        const homeUrl = home.finalUrl ?? url;
        let allLinks = [...home.links];
        let allMarkdown = home.markdown;

        const slow = loadSeconds !== null && loadSeconds > SLOW_SECONDS;
        if (slow) problems.push(`Slow: server took ${loadSeconds}s to answer`);

        mobileFriendly = hasMobileViewport(home.rawHtml);
        if (!mobileFriendly) problems.push("Not mobile friendly (no mobile viewport setting)");

        // 3) Menu. Never read prices from a menu photo: prices are counted from text only.
        if (looksLikeTextMenu(home.markdown)) {
          menuOnSite = true;
        } else {
          const menuLink = findMenuLink(home.links, homeUrl, home.markdown);
          if (!menuLink && listsMenuItems(home.markdown)) {
            menuOnSite = true;
            notes.push("Menu is written on the homepage, but without prices.");
          } else if (!menuLink) {
            if (mentionsMenu(home.markdown)) notes.push("Mentions a menu but no menu link was found.");
          } else if (isImageUrl(menuLink.url)) {
            menuOnSite = true;
            menuImageOnly = true;
          } else if (isPdfUrl(menuLink.url)) {
            menuOnSite = true;
            notes.push("Menu is a PDF file (harder to read on phones).");
          } else if (!menuLink.sameSite) {
            // Don't pay to scrape other companies' sites.
            menuOnSite = true;
            notes.push(`Menu is on another site: ${menuLink.url}`);
          } else if (scrapes < MAX_SCRAPES_PER_CAFE) {
            try {
              const menu = await scrapePage(menuLink.url, { withHtml: false });
              scrapes++;
              creditsUsed += menu.creditsUsed;
              allLinks = allLinks.concat(menu.links);
              allMarkdown += "\n" + menu.markdown;
              if (menu.contentType?.includes("pdf")) {
                menuOnSite = true;
                notes.push("Menu is a PDF file (harder to read on phones).");
              } else if (looksLikeTextMenu(menu.markdown)) {
                menuOnSite = true;
              } else if (looksImageOnlyMenu(menu.markdown)) {
                menuOnSite = true;
                menuImageOnly = true;
              } else {
                menuOnSite = true;
                notes.push("Menu page found, but it shows no prices as text.");
              }
            } catch (err) {
              logger.warn("Menu page could not be loaded", { menuLink, error: String(err) });
              notes.push(`Menu link did not load: ${menuLink.url}`);
            }
          }
        }
        if (!menuOnSite) problems.push("No menu found from the homepage");
        if (menuImageOnly) problems.push("Menu is only a photo/image (not readable text)");

        // 4) Hours written on the site.
        hoursOnSite = hasHoursText(allMarkdown);
        if (!hoursOnSite) problems.push("No opening hours found on the homepage or menu page");

        // 5) Ordering on the cafe's own website. A button that only leads to a delivery app
        //    (Uber Eats, ...) is not "own website": it is listed as a delivery app instead.
        const orderLinks = findOrderingLinks(allLinks, allMarkdown);
        const direct = orderLinks.find((l) => !isDeliveryAppLink(l));
        if (direct) ownLink = toPlace(direct).url;
        ownSite = direct || (orderLinks.length === 0 && mentionsOrdering(allMarkdown)) ? "yes" : "no";
        places.push(...orderLinks.filter(isDeliveryAppLink).map(toPlace));

        weakWebsite = slow || !mobileFriendly || !menuOnSite || menuImageOnly || !hoursOnSite;
      }
    }

    // 6) Search the web for ordering pages, for every cafe (2 credits). The key makes a retry of
    //    this check reuse the finished search instead of paying for it again.
    const search = await findOrdering.triggerAndWait(
      { name: cafe.name, address: cafe.address },
      { idempotencyKey: await idempotencyKeys.create(`ordering-${cafe.cafeId}`, { scope: "run" }) }
    );
    creditsUsed += search.ok ? search.output.creditsUsed : SEARCH_CREDITS; // failed: assume it was charged
    if (search.ok) places.push(...search.output.confirmed);
    // One line per platform; a link from the cafe's own site wins over a search result.
    const uniquePlaces = places.filter((p, i) => places.findIndex((q) => q.platform === p.platform) === i);

    const onlineOrdering = ownSite === "yes" || uniquePlaces.length > 0;
    const orderNote = orderingNote({ ownSite, ownLink, places: uniquePlaces });
    if (orderNote) notes.unshift(orderNote);
    const possible = search.ok ? search.output.possible.filter((p) => p.url !== ownLink && !uniquePlaces.some((q) => q.platform === p.platform)) : [];
    if (possible.length > 0) {
      notes.push(`Possible ordering page, check by hand: ${possible.map((p) => `${p.platform} (${p.url})`).join(", ")}`);
    }
    if (!search.ok) {
      logger.error("Ordering search failed", { name: cafe.name, error: String(search.error) });
      notes.push("Online ordering could not be fully checked (the web search failed).");
    } else if (!onlineOrdering) {
      problems.push(possible.length > 0 ? "No online ordering confirmed (see Notes)" : "No online ordering found");
    }

    const fields = {
      "Name": cafe.name,
      "Cafe ID": cafe.cafeId,
      "Found on": foundOn,
      "Address": cafe.address ?? "",
      "Phone": cafe.phone ?? "",
      "Rating": cafe.rating,
      "Reviews": cafe.reviewCount,
      "Website": hasWebsite ? cafe.website : null,
      "Maps link": cafe.mapsUrl,
      "Has website": hasWebsite,
      "Online ordering": onlineOrdering,
      "Weak website": weakWebsite,
      "Problems": problems.join("\n"),
      "Notes": notes.join("\n"),
      "Load time (s)": loadSeconds,
      "Hours on site": checkedSite && hoursOnSite,
      "Menu on site": checkedSite && menuOnSite,
      "Menu image only": menuImageOnly,
      "Mobile friendly": checkedSite && mobileFriendly,
      "Search query": cafe.searchQuery,
      "Search page": cafe.searchPage,
      "Credits used": creditsUsed,
    };

    // Save in its own task: if Airtable fails, only the save retries (no re-scraping).
    const save = await saveCafe.triggerAndWait({ fields });
    if (!save.ok) logger.error("Could not save this cafe to Airtable", { name: cafe.name, error: String(save.error) });

    logger.log("Cafe checked", { name: cafe.name, hasWebsite, onlineOrdering, weakWebsite, problems, creditsUsed });
    return {
      cafeId: cafe.cafeId,
      name: cafe.name,
      hasWebsite,
      onlineOrdering,
      weakWebsite,
      problems,
      creditsUsed,
      saved: save.ok,
    };
  },
});
