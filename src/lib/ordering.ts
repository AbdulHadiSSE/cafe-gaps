// Plain rules that decide where a cafe takes online orders, and how to describe it in Notes.
import type { FoundCafe } from "./types";

type Platform = {
  name: string;
  domains: string[];
  /** true = delivery marketplace; false = the cafe's own ordering page on Toast, Square, ... */
  deliveryApp: boolean;
  /** Only real store pages count, not "best coffee in Fort Lauderdale" list pages. */
  storePath?: RegExp;
};

const PLATFORMS: Platform[] = [
  { name: "Toast", domains: ["toasttab.com", "toast.app", "toast.site"], deliveryApp: false },
  { name: "Square", domains: ["square.site", "squareup.com"], deliveryApp: false },
  { name: "ChowNow", domains: ["chownow.com"], deliveryApp: false },
  { name: "Uber Eats", domains: ["ubereats.com"], deliveryApp: true, storePath: /\/store\// },
  { name: "DoorDash", domains: ["doordash.com"], deliveryApp: true, storePath: /\/(store|business)\// },
  { name: "Grubhub", domains: ["grubhub.com"], deliveryApp: true, storePath: /\/restaurant\// },
];

// Not searched for, but if a cafe's own site links here it is still "a delivery app".
const OTHER_DELIVERY_DOMAINS = ["postmates.com", "seamless.com"];

const hostMatches = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

function parse(url: string): URL | null {
  try {
    return new URL(url.startsWith("http") ? url : `https://${url}`);
  } catch {
    return null;
  }
}

function platformOf(url: string): Platform | null {
  const host = parse(url)?.hostname.toLowerCase();
  return host ? PLATFORMS.find((p) => p.domains.some((d) => hostMatches(host, d))) ?? null : null;
}

export function isDeliveryAppLink(url: string): boolean {
  const host = parse(url)?.hostname.toLowerCase();
  if (!host) return false;
  return Boolean(platformOf(url)?.deliveryApp) || OTHER_DELIVERY_DOMAINS.some((d) => hostMatches(host, d));
}

export type OrderingPlace = { platform: string; url: string; deliveryApp: boolean };

/** Turn a known ordering link into a named place (tracking codes removed). */
export function toPlace(url: string): OrderingPlace {
  const u = parse(url);
  const platform = platformOf(url);
  return {
    platform: platform?.name ?? u?.hostname.replace(/^www\./, "") ?? url,
    url: u ? `${u.origin}${u.pathname}` : url,
    deliveryApp: isDeliveryAppLink(url),
  };
}

// ---------- Does a search result belong to THIS cafe? ----------

/** Lower case, no accents or punctuation, single spaces: "Café & Co." -> "cafe co" */
function norm(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const GENERIC = new Set(["the", "and", "a", "of", "at", "cafe", "coffee", "shop", "house", "bar", "bakery", "tea", "specialty", "espresso", "restaurant", "fort", "lauderdale"]);
const DIRECTION = "n|s|e|w|ne|nw|se|sw|north|south|east|west|northeast|northwest|southeast|southwest";
const STREET = "st|street|ave|avenue|blvd|boulevard|hwy|highway|rd|road|dr|drive|ln|lane|ct|court|ter|terrace";
const ANY_ADDRESS = new RegExp(`\\b\\d{2,5} (?:(?:${DIRECTION}) )?(?:[a-z0-9]+ ){1,3}(?:${STREET})\\b`);

const hasPhrase = (text: string, phrase: string) => ` ${text} `.includes(` ${phrase} `);

/** "strong" = the full name appears; "weak" = only its distinctive words do. */
function nameMatch(cafeName: string, title: string, url: string): "strong" | "weak" | null {
  // "The Bread & The Cup | Las Olas" and "Living Green Cafe - 17 street": the name is the first part.
  const base = norm(cafeName.split(/\s[-–—|]\s/)[0]).replace(/ fort lauderdale( fl)?$/, "");
  if (!base) return null;
  const words = norm(title);
  const u = parse(url);
  // Web addresses often squash names together: toast.app/r/concalmaspecialtycoffee
  const slug = u ? norm(u.hostname + decodeURIComponentSafe(u.pathname)).replace(/ /g, "") : "";
  const squashed = base.replace(/ /g, "");
  if (hasPhrase(words, base) || (squashed.length >= 6 && slug.includes(squashed))) return "strong";
  const distinctive = base.split(" ").filter((w) => !GENERIC.has(w));
  return distinctive.length > 0 && distinctive.every((w) => hasPhrase(words, w)) ? "weak" : null;
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Does the text show the cafe's street number followed by its street name? */
function addressMatch(address: string | null, text: string): boolean {
  if (!address) return false;
  const [number, ...rest] = norm(address.split(",")[0]).split(" ");
  const skip = new RegExp(`^(?:${DIRECTION}|${STREET})$`);
  const street = rest.find((w) => !skip.test(w));
  if (!/^\d+$/.test(number) || !street) return false;
  return new RegExp(`\\b${number} (?:(?:${DIRECTION}) )?${street}\\b`).test(text);
}

export type SearchResult = { url: string; title: string; description: string };
export type OrderingSearch = { confirmed: OrderingPlace[]; possible: OrderingPlace[] };

/**
 * Keep results on the six ordering platforms that belong to this cafe.
 * confirmed = the cafe's name plus its street address or "Fort Lauderdale".
 * possible  = the name fits, but the place is unclear or looks like another branch.
 */
export function pickOrderingPlaces(cafe: Pick<FoundCafe, "name" | "address">, results: SearchResult[]): OrderingSearch {
  const confirmed = new Map<string, OrderingPlace>();
  const possible = new Map<string, OrderingPlace>();
  for (const r of results) {
    const platform = platformOf(r.url);
    const path = parse(r.url)?.pathname ?? "";
    if (!platform || /gift/i.test(r.url)) continue;
    if (platform.storePath && !platform.storePath.test(path)) continue;
    const name = nameMatch(cafe.name, r.title, r.url);
    if (!name) continue;
    const text = norm(`${r.title} . ${r.description}`);
    const sameAddress = addressMatch(cafe.address, text);
    const inCity = hasPhrase(`${text} ${norm(path)}`, "fort lauderdale");
    const otherAddress = !sameAddress && ANY_ADDRESS.test(text);
    const sure = sameAddress || (name === "strong" && inCity && !otherAddress);
    const target = sure ? confirmed : possible;
    if (!target.has(platform.name)) target.set(platform.name, toPlace(r.url));
  }
  for (const key of confirmed.keys()) possible.delete(key);
  return { confirmed: [...confirmed.values()], possible: [...possible.values()] };
}

// ---------- The sentence for Notes ----------

const list = (places: OrderingPlace[]) => places.map((p) => `${p.platform} (${p.url})`).join(", ");

/**
 * Say where ordering is.
 * ownSite: "yes" = orders can be started on the cafe's own website, "no" = they can't (or there
 * is no website), "unknown" = the website could not be checked.
 */
export function orderingNote(input: { ownSite: "yes" | "no" | "unknown"; ownLink: string | null; places: OrderingPlace[] }): string | null {
  const apps = input.places.filter((p) => p.deliveryApp);
  const pages = input.places.filter((p) => !p.deliveryApp);
  if (input.ownSite === "yes") {
    const platform = input.ownLink ? platformOf(input.ownLink)?.name : null;
    const link = input.ownLink ? ` (${platform ? `button opens ${platform}: ` : ""}${input.ownLink})` : "";
    const others = input.places.filter((p) => p.url !== input.ownLink);
    return `Ordering is on the cafe's own website${link}.` +
      (others.length ? ` Also on: ${list(others)}.` : "");
  }
  if (input.places.length === 0) return null;
  if (input.ownSite === "unknown") {
    return `Order online: ${list(input.places)}. Their own website could not be checked for ordering.`;
  }
  if (pages.length === 0) return `Only on delivery apps: ${list(apps)}.`;
  return `Not on their own website. Separate ordering page: ${list(pages)}.` + (apps.length ? ` Also on delivery apps: ${list(apps)}.` : "");
}
