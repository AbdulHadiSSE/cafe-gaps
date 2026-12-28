// One stable ID per cafe, so the same cafe is never reported twice.
// Order of preference:
//   1. The Maps place_id (always present with the Maps search we use)
//   2. The website domain, e.g. "joescafe.com" (lower case, no "www.")
//   3. Name + address, lower case, punctuation trimmed

export function domainOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url.startsWith("http") ? url : `https://${url}`).hostname;
    return host.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // drop accents
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, "-");
}

export function makeCafeId(input: {
  placeId?: string | null;
  website?: string | null;
  name: string;
  address?: string | null;
}): string {
  if (input.placeId) return `place:${input.placeId}`;
  const domain = domainOf(input.website);
  if (domain && !isSocialOrDirectory(domain)) return `domain:${domain}`;
  return `name:${normalize(`${input.name} ${input.address ?? ""}`)}`;
}

/** Facebook, Instagram, Yelp, delivery apps, etc. are not the cafe's own website. */
export function isSocialOrDirectory(domain: string): boolean {
  return /(^|\.)(facebook\.com|fb\.com|instagram\.com|linktr\.ee|tiktok\.com|x\.com|twitter\.com|yelp\.com|tripadvisor\.com|google\.com|business\.site)$/.test(
    domain
  ) || isDeliveryApp(domain);
}

/** The Maps "website" is just a delivery/ordering app page: no own website, but they DO take online orders. */
export function isDeliveryApp(domain: string): boolean {
  return /(^|\.)(ubereats\.com|doordash\.com|grubhub\.com|postmates\.com|seamless\.com|toasttab\.com|toast\.app|square\.site|chownow\.com|order\.online)$/.test(
    domain
  );
}
