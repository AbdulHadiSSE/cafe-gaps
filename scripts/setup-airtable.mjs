// One-time setup: makes sure your Airtable base has the two tables the robot needs,
// with every column. Safe to run again: it only adds what is missing.
//   Cafes    - one row per real cafe
//   Settings - small helper table (remembers where next week's search starts)
//
// Run with:  npm run setup:airtable
// Needs AIRTABLE_TOKEN and AIRTABLE_BASE_ID in .env.
// Token scopes needed: data.records:read, data.records:write, schema.bases:read, schema.bases:write

const token = process.env.AIRTABLE_TOKEN;
const baseId = process.env.AIRTABLE_BASE_ID;
const cafesName = process.env.AIRTABLE_TABLE_NAME || "Cafes";
const settingsName = process.env.AIRTABLE_SETTINGS_TABLE_NAME || "Settings";

if (!token || !baseId) {
  console.error("Missing AIRTABLE_TOKEN or AIRTABLE_BASE_ID in .env");
  process.exit(1);
}

const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
const meta = `https://api.airtable.com/v0/meta/bases/${baseId}/tables`;
const check = (color) => ({ type: "checkbox", options: { icon: "check", color } });
const num = (precision) => ({ type: "number", options: { precision } });

// The first column of each list is the table's primary (first) column.
const cafesFields = [
  { name: "Name", type: "singleLineText" },
  { name: "Cafe ID", type: "singleLineText", description: "Unique ID used to never repeat a cafe" },
  { name: "Found on", type: "date", options: { dateFormat: { name: "iso" } } },
  { name: "Has website", ...check("greenBright") },
  { name: "Online ordering", ...check("greenBright") },
  { name: "Weak website", ...check("redBright") },
  { name: "Problems", type: "multilineText" },
  { name: "Notes", type: "multilineText" },
  { name: "Website", type: "url" },
  { name: "Maps link", type: "url" },
  { name: "Address", type: "singleLineText" },
  { name: "Phone", type: "singleLineText" },
  { name: "Rating", ...num(1) },
  { name: "Reviews", ...num(0) },
  { name: "Load time (s)", ...num(1) },
  { name: "Hours on site", ...check("greenBright") },
  { name: "Menu on site", ...check("greenBright") },
  { name: "Menu image only", ...check("redBright") },
  { name: "Mobile friendly", ...check("greenBright") },
  { name: "Search query", type: "singleLineText" },
  { name: "Search page", ...num(0) },
  { name: "Credits used", ...num(0) },
];

const settingsFields = [
  { name: "Key", type: "singleLineText" },
  { name: "Search query", type: "singleLineText" },
  { name: "Search page", ...num(0) },
  {
    name: "Updated",
    type: "dateTime",
    options: { dateFormat: { name: "iso" }, timeFormat: { name: "24hour" }, timeZone: "America/New_York" },
  },
];

// Long text with rich formatting still works for the robot, so treat it as a match.
const sameType = (have, want) => have === want || (want === "multilineText" && have === "richText");

async function api(url, init) {
  const res = await fetch(url, { headers, ...init });
  const text = await res.text();
  if (!res.ok) {
    console.error(`Airtable error ${res.status}: ${text}`);
    if (res.status === 401 || res.status === 403) {
      console.error(
        "Check your token: scopes data.records:read, data.records:write, schema.bases:read, schema.bases:write, and this base added under Access."
      );
    }
    process.exit(1);
  }
  return text ? JSON.parse(text) : {};
}

async function ensureTable(tables, name, fields, description) {
  const existing = tables.find((t) => t.name === name);
  if (!existing) {
    await api(meta, { method: "POST", body: JSON.stringify({ name, description, fields }) });
    console.log(`Created table "${name}" with ${fields.length} columns.`);
    return;
  }

  const haveByName = new Map(existing.fields.map((f) => [f.name, f]));
  const primary = existing.fields.find((f) => f.id === existing.primaryFieldId);
  if (primary && primary.name !== fields[0].name) {
    console.warn(`  Note: the first column of "${name}" is "${primary.name}". The robot expects "${fields[0].name}". Rename it in Airtable.`);
  }

  let added = 0;
  for (const f of fields) {
    const have = haveByName.get(f.name);
    if (have) {
      if (!sameType(have.type, f.type)) {
        console.warn(`  Warning: column "${f.name}" in "${name}" is type "${have.type}", expected "${f.type}". Change its type in Airtable.`);
      }
      continue;
    }
    await api(`${meta}/${existing.id}/fields`, { method: "POST", body: JSON.stringify(f) });
    added++;
  }
  console.log(added ? `Added ${added} missing columns to "${name}".` : `Table "${name}" already has every column.`);

  const wanted = new Set(fields.map((f) => f.name));
  const extra = existing.fields.filter((f) => !wanted.has(f.name)).map((f) => f.name);
  if (extra.length) {
    console.log(`  Optional: "${name}" also has columns the robot doesn't use: ${extra.join(", ")}. You can delete them in Airtable (the API can't).`);
  }
}

const { tables } = await api(meta);
await ensureTable(tables, cafesName, cafesFields, "Weekly Fort Lauderdale cafe gap-check");
await ensureTable(tables, settingsName, settingsFields, "Helper table for the cafe robot - do not delete");

// Airtable puts a few blank starter rows in new tables. Point them out so Cafes holds only real cafes.
const rows = await api(`https://api.airtable.com/v0/${baseId}/${encodeURIComponent(cafesName)}?pageSize=100`);
const blank = (rows.records ?? []).filter((r) => !r.fields?.["Name"] && !r.fields?.["Cafe ID"]).length;
if (blank) console.log(`  Optional: "${cafesName}" has ${blank} empty starter row(s). Select and delete them in Airtable.`);

console.log("Airtable is ready.");
