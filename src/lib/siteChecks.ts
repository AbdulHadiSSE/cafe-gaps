// Plain rules (no AI) that look at a scraped page and decide each gap.
// Rule: we never read prices out of a menu photo. Prices are only counted
// from real text on the page, after removing every image from the markdown.

// Sites whose links are always an ordering page.
const ORDERING_DOMAINS = [
  "toasttab.com",
  "toast.app",
  "square.site",
  "chownow.com",
  "doordash.com",
  "ubereats.com",
  "grubhub.com",
  "postmates.com",
  "seamless.com",
  "olo.com",
  "menufy.com",
  "slicelife.com",
  "order.online",
  "gloriafood.com",
  "orderexperience.net",
  "craverapp.com",
  "lunchbox.io",
  "beyondmenu.com",
  "hungerrush.com",
];

// Website builders that also sell ordering. A "Powered by" footer link to them is NOT
// ordering, so we only count them when the link itself is about ordering.
const VENDOR_DOMAINS = ["popmenu.com", "owner.com", "bentobox.com", "spoton.com", "clover.com", "squareup.com", "toast.site"];

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

const ORDERING_TEXT = /\b(order online|order now|order ahead|online ordering|order pickup|order for pickup|order delivery|start (an |your )?order|ordenar en l[ií]nea|ordena en l[ií]nea|pedir en l[ií]nea|pide en l[ií]nea|pedidos en l[ií]nea)/i;

const DAY_WORDS = /\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(day)?\b/i;
const TIME_WORDS = /\b\d{1,2}(:\d{2})?\s?(a\.?m\.?|p\.?m\.?)\b/i;

const IMAGE_FILE = /\.(jpe?g|png|webp|gif|heic|avif)(\?|#|$)/i;

/** Remove markdown images ![alt](url) and HTML <img> so nothing from a photo is read. */
export function stripImages(markdown: string): string {
  return markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/<img[^>]*>/gi, " ");
}

export function countImages(markdown: string): number {
  return (markdown.match(/!\[[^\]]*\]\([^)]*\)/g) ?? []).length;
}

/** Plain text left after removing images and link addresses. */
function visibleText(markdown: string): string {
  return stripImages(markdown)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // keep link words, drop URLs
    .replace(/https?:\/\/\S+/g, " ");
}

/**
 * Count price-looking text such as "$4.50", "$12" or a bare "4.50" (text only, images removed).
 * Times like "7.30" are rare on menus, but we skip numbers followed by am/pm to be safe.
 */
export function countTextPrices(markdown: string): number {
  const text = visibleText(markdown);
  const withDollar = text.match(/\$\s?\d{1,3}(\.\d{2})?\b/g) ?? [];
  const bare = (text.match(/(?<![\d$.:])\b\d{1,2}\.\d{2}\b(?!\s?(am|pm|a\.m|p\.m|%))/gi) ?? []);
  return withDollar.length + bare.length;
}

/** How many real words the page has once images and link addresses are removed. */
export function wordCount(markdown: string): number {
  return (visibleText(markdown).match(/[A-Za-z]{2,}/g) ?? []).length;
}

export function findOrderingLinks(links: string[], markdown: string): string[] {
  const hits = links.filter((l) => {
    try {
      const u = new URL(l);
      const host = u.hostname.toLowerCase();
      if (ORDERING_DOMAINS.some((d) => hostMatches(host, d))) return true;
      if (VENDOR_DOMAINS.some((d) => hostMatches(host, d))) {
        return /order/i.test(host) || /\/(order|online-ordering|store|shop)\b/i.test(u.pathname);
      }
      return false;
    } catch {
      return false;
    }
  });
  // Also catch "Order online" written as a link to the cafe's own ordering page.
  const textLinks = [...markdown.matchAll(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g)]
    .filter((m) => ORDERING_TEXT.test(m[1]))
    .map((m) => m[2]);
  // A gift card page is not online ordering.
  return [...new Set([...hits, ...textLinks])].filter((l) => !/gift/i.test(l));
}

export function mentionsOrdering(markdown: string): boolean {
  return ORDERING_TEXT.test(stripImages(markdown));
}

export function hasHoursText(markdown: string): boolean {
  const text = stripImages(markdown);
  return TIME_WORDS.test(text) && (DAY_WORDS.test(text) || /\b(hours|horario|horas)\b/i.test(text));
}

/** A viewport tag that sets the width OR the starting zoom makes a page fit a phone screen. */
export function hasMobileViewport(rawHtml: string): boolean {
  return (rawHtml.match(/<meta\b[^>]*>/gi) ?? []).some(
    (tag) => /name\s*=\s*["']?viewport\b/i.test(tag) && /width\s*=\s*device-width|initial-scale\s*=\s*\d/i.test(tag)
  );
}

const MENU_ITEMS = [
  "espresso", "latte", "cappuccino", "macchiato", "cortado", "americano", "mocha", "cold brew", "flat white", "matcha", "chai", "tea",
  "juice", "smoothie", "croissant", "bagel", "muffin", "waffle", "pancake", "omelet", "toast", "sandwich", "panini", "wrap", "burger",
  "salad", "soup", "pasta", "lasagna", "empanada", "quiche", "crepe", "cookie", "cake", "tiramisu", "cinnamon roll", "pastry",
];

/** A menu written on the page without prices: the word "menu" plus at least 8 different dishes or drinks. */
export function listsMenuItems(markdown: string): boolean {
  if (!mentionsMenu(markdown)) return false;
  const text = visibleText(markdown).toLowerCase();
  return MENU_ITEMS.filter((item) => new RegExp(`\\b${item}(s|es|te|tes)?\\b`).test(text)).length >= 8;
}

export type MenuLink = { url: string; sameSite: boolean };

/**
 * Pick the best "menu" link on the page, if any.
 * Looks at the web address AND at the words on the link (a "Menu" button may lead to
 * an ordering site such as order.yourmenu.com/cafe).
 * Ignores in-page anchors (#menu, #mobile-menu), links back to the homepage,
 * and website-builder domains that merely contain "menu" (popmenu.com, beyondmenu.com).
 */
export function findMenuLink(links: string[], homeUrl: string, markdown = ""): MenuLink | null {
  let home: URL;
  try {
    home = new URL(homeUrl);
  } catch {
    return null;
  }
  const homeHost = home.hostname.replace(/^www\./, "");
  const homePath = home.pathname.replace(/\/+$/, "");

  // Links whose visible words are about a menu, e.g. [Our Menu](https://...)
  const labelled = new Set(
    [...stripImages(markdown).matchAll(/\[([^\]]+)\]\((https?:[^)\s]+)/g)]
      .filter((m) => /(^|[^a-z])men[uú]s?([^a-z]|$)/i.test(m[1]))
      .map((m) => m[2])
  );

  const candidates: MenuLink[] = [];
  for (const raw of [...links, ...labelled]) {
    let u: URL;
    try {
      u = new URL(raw, home);
    } catch {
      continue;
    }
    u.hash = "";
    const host = u.hostname.replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    const sameSite = host === homeHost;
    if (sameSite && path === homePath) continue; // same page (was just "#menu")
    // "menu" must be in the path or file name, not just in a domain like popmenu.com
    if (!/menu/i.test(u.pathname) && !labelled.has(raw)) continue;
    candidates.push({ url: u.toString(), sameSite });
  }
  if (candidates.length === 0) return null;
  return candidates.find((c) => c.sameSite) ?? candidates[0];
}

export function isImageUrl(url: string): boolean {
  return IMAGE_FILE.test(url);
}

export function isPdfUrl(url: string): boolean {
  return /\.pdf(\?|#|$)/i.test(url);
}

/** Does the page itself look like a text menu? (several prices written as text) */
export function looksLikeTextMenu(markdown: string): boolean {
  return countTextPrices(markdown) >= 3;
}

/**
 * A menu page that is "only a photo": it has images but almost no text and no text prices.
 * (A logo plus a normal text menu is NOT image-only.)
 */
export function looksImageOnlyMenu(markdown: string): boolean {
  return countImages(markdown) > 0 && countTextPrices(markdown) === 0 && wordCount(markdown) < 120;
}

/** Status codes that usually mean "the site blocked our robot", not "the site is broken". */
export function isBlockedStatus(status: number | null): boolean {
  return status === 401 || status === 403 || status === 429;
}

export function mentionsMenu(markdown: string): boolean {
  return /(^|[^a-z])men[uú]([^a-z]|$)/i.test(stripImages(markdown));
}

/** Time how long the site's server takes to answer, with a plain fetch (costs no credits). */
export async function timeSite(url: string): Promise<{ seconds: number | null; status: number | null; error: string | null }> {
  const start = Date.now();
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(15000),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; CafeSiteCheck/1.0)" },
    });
    await res.arrayBuffer(); // wait for the whole HTML to arrive
    return { seconds: (Date.now() - start) / 1000, status: res.status, error: null };
  } catch (err) {
    const seconds = (Date.now() - start) / 1000;
    return { seconds: seconds >= 15 ? seconds : null, status: null, error: String((err as Error).message ?? err) };
  }
}
