// Airtable helpers using the built-in fetch.
// Two tables:
//   Cafes    - one row per real cafe (upserted on "Cafe ID")
//   Settings - small helper table; holds where next week's search should start
import { SEARCH_POSITION_KEY, requireEnv } from "./config";

function tableUrl(table: string): string {
  return `https://api.airtable.com/v0/${requireEnv("AIRTABLE_BASE_ID")}/${encodeURIComponent(table)}`;
}
const cafesTable = () => process.env.AIRTABLE_TABLE_NAME || "Cafes";
const settingsTable = () => process.env.AIRTABLE_SETTINGS_TABLE_NAME || "Settings";

function headers() {
  return {
    Authorization: `Bearer ${requireEnv("AIRTABLE_TOKEN")}`,
    "Content-Type": "application/json",
  };
}

/** Read every row of a table (only the listed columns), following Airtable's pages of 100. */
async function listAll(table: string, fields: string[], filterByFormula?: string): Promise<any[]> {
  const records: any[] = [];
  let offset: string | undefined;
  do {
    const params = new URLSearchParams();
    for (const f of fields) params.append("fields[]", f);
    params.set("pageSize", "100");
    if (filterByFormula) params.set("filterByFormula", filterByFormula);
    if (offset) params.set("offset", offset);
    const res = await fetch(`${tableUrl(table)}?${params}`, { headers: headers() });
    if (!res.ok) throw new Error(`Airtable read of "${table}" failed (${res.status}): ${await res.text()}`);
    const json: any = await res.json();
    records.push(...(json.records ?? []));
    offset = json.offset;
  } while (offset);
  return records;
}

/** Create or update one row, matched on the given column (upsert = never duplicates). */
async function upsert(table: string, mergeOn: string, fields: Record<string, unknown>): Promise<void> {
  const res = await fetch(tableUrl(table), {
    method: "PATCH",
    headers: headers(),
    body: JSON.stringify({
      performUpsert: { fieldsToMergeOn: [mergeOn] },
      records: [{ fields }],
      typecast: true,
    }),
  });
  if (!res.ok) throw new Error(`Airtable save to "${table}" failed (${res.status}): ${await res.text()}`);
}

export type SeenState = {
  /** Every Cafe ID already saved in an earlier run. */
  seenIds: Set<string>;
  /** Where this week's search should start. */
  lastQuery: string | null;
  lastPage: number;
};

/** Learn which cafes were already found, and where the search stopped last time. */
export async function readSeenState(queries: string[]): Promise<SeenState> {
  const seenIds = new Set<string>();
  let best = { qi: -1, page: 0 }; // fallback: furthest position among saved cafes

  for (const rec of await listAll(cafesTable(), ["Cafe ID", "Search query", "Search page"])) {
    const f = rec.fields ?? {};
    if (f["Cafe ID"]) seenIds.add(String(f["Cafe ID"]));
    const qi = queries.indexOf(f["Search query"]);
    const page = Number(f["Search page"] ?? 0);
    if (qi > best.qi || (qi === best.qi && page > best.page)) best = { qi, page };
  }

  // The Settings table's saved position wins when present.
  const settings = await listAll(
    settingsTable(),
    ["Key", "Search query", "Search page"],
    `{Key} = '${SEARCH_POSITION_KEY}'`
  );
  const s = settings[0]?.fields;
  if (s && queries.indexOf(s["Search query"]) >= 0) {
    best = { qi: queries.indexOf(s["Search query"]), page: Number(s["Search page"] ?? 0) };
  }

  return { seenIds, lastQuery: best.qi >= 0 ? queries[best.qi] : null, lastPage: best.page };
}

/** Save one cafe row, upserted on "Cafe ID" so a retry updates the row instead of duplicating it. */
export async function upsertCafeRow(fields: Record<string, unknown>): Promise<void> {
  await upsert(cafesTable(), "Cafe ID", fields);
}

/** Remember where next week's search should start (one row in Settings, upserted on "Key"). */
export async function saveSearchPosition(query: string, page: number): Promise<void> {
  await upsert(settingsTable(), "Key", {
    "Key": SEARCH_POSITION_KEY,
    "Search query": query,
    "Search page": page,
    "Updated": new Date().toISOString(),
  });
}
