// Small Firecrawl helpers using the built-in fetch (no extra libraries).
import { requireEnv, MAPS_CREDITS_PER_PAGE, SEARCH_CREDITS } from "./config";

const API = "https://api.firecrawl.dev/v2";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function post(path: string, body: unknown): Promise<any> {
  let res: Response;
  // Free plan allows 10 scrapes per minute. A "429 Too Many Requests" costs no credits,
  // so we simply wait and try again (up to 3 times).
  for (let attempt = 1; ; attempt++) {
    res = await fetch(`${API}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${requireEnv("FIRECRAWL_API_KEY")}`,
        "Content-Type": "application/json",
        "x-request-id": crypto.randomUUID(),
      },
      body: JSON.stringify(body),
    });
    if (res.status !== 429 || attempt >= 4) break;
    const waitSec = Number(res.headers.get("retry-after")) || 20;
    await sleep(Math.min(waitSec, 60) * 1000);
  }
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Firecrawl ${path} returned non-JSON (${res.status}): ${text.slice(0, 300)}`);
  }
  if (!res.ok || json.success === false) {
    throw new Error(`Firecrawl ${path} failed (${res.status}): ${JSON.stringify(json).slice(0, 500)}`);
  }
  return json;
}

// ---------- Maps business search (Firecrawl Alexandria: firecrawl-maps/businesses/search) ----------

export type MapsPlace = {
  name: string;
  place_id: string | null;
  feature_id: string | null;
  address: string | null;
  phone: string | null;
  website: string | null;
  maps_url: string | null;
  rating: number | null;
  review_count: number | null;
  business_status: string | null;
  categories: string[] | null;
  opening_hours: unknown[] | null;
};

export type MapsPage = {
  places: MapsPlace[];
  hasMore: boolean;
  creditsUsed: number;
};

/** One page of up to 20 places. page 0 = first page, page 1 = places 21-40, ... */
export async function mapsSearch(query: string, locality: string, page: number): Promise<MapsPage> {
  const options: Record<string, unknown> = {
    query,
    locality,
    country: "us",
    include_opening_hours: true,
  };
  if (page > 0) options.cursor = String(page * 20);

  const json = await post("/scrape", {
    alexandria: { provider: "firecrawl-maps", capability: "businesses/search", options },
  });

  const result = json.data?.alexandria?.[0];
  if (!result || result.error) {
    throw new Error(`Maps search error: ${JSON.stringify(result?.error ?? json).slice(0, 500)}`);
  }
  return {
    places: result.data?.results ?? [],
    hasMore: Boolean(result.data?.has_more),
    creditsUsed: Number(json.data?.creditsCost ?? MAPS_CREDITS_PER_PAGE),
  };
}

// ---------- Page scrape ----------

export type ScrapedPage = {
  markdown: string;
  rawHtml: string;
  links: string[];
  statusCode: number | null;
  finalUrl: string | null;
  contentType: string | null;
  creditsUsed: number;
};

/** Scrape one page fresh (maxAge: 0 = never use a cached copy). */
export async function scrapePage(url: string, opts: { withHtml: boolean }): Promise<ScrapedPage> {
  const formats = opts.withHtml ? ["markdown", "rawHtml", "links"] : ["markdown", "links"];
  const json = await post("/scrape", {
    url,
    formats,
    maxAge: 0, // always read the live page, never a cached copy
    onlyMainContent: false,
    proxy: "basic",
    // Don't parse PDFs: PDF parsing costs +1 credit per PDF page.
    parsers: [],
    timeout: 45000,
  });
  const data = json.data ?? {};
  const meta = data.metadata ?? {};
  return {
    markdown: data.markdown ?? "",
    rawHtml: data.rawHtml ?? "",
    links: Array.isArray(data.links) ? data.links : [],
    statusCode: typeof meta.statusCode === "number" ? meta.statusCode : null,
    finalUrl: meta.url ?? meta.sourceURL ?? null,
    contentType: meta.contentType ?? null,
    creditsUsed: Number(meta.creditsUsed ?? json.creditsUsed ?? 1),
  };
}

// ---------- Web search ----------

/** Normal web search, up to 10 results (2 credits). "instant" = flat price, web results only. */
export async function webSearch(query: string): Promise<{ results: { url: string; title: string; description: string }[]; creditsUsed: number }> {
  const json = await post("/search", { query, limit: 10, sources: ["web"], lane: "instant" });
  const web: any[] = json.data?.web ?? [];
  return {
    results: web
      .filter((w) => typeof w.url === "string")
      .map((w) => ({ url: w.url, title: w.title ?? "", description: w.description ?? "" })),
    creditsUsed: Number(json.creditsUsed ?? SEARCH_CREDITS),
  };
}
