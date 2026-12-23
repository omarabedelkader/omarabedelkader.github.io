// Refresh dated, all-time citation metrics.
//
// Google Scholar comes first. When it refuses the request, its last figures stay
// for MAX_AGE_DAYS, then OpenAlex replaces them under its own name: the two count
// citations differently, so the CV must not jump from one to the other every day.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { decodeHTML } from "entities";
import { OpenSourceUnavailable, openalexMetrics } from "./open-sources.mjs";
import { isObject } from "./sync-state.mjs";
import { RESOURCES, decodeHtml, isMain, readJson, responseText, today } from "./util.mjs";

const METRICS = path.join(RESOURCES, "research-metrics.json");
const SCHOLAR_URL = "https://scholar.google.com/citations?user=Wl01zhQAAAAJ&hl=en";
const MAX_AGE_DAYS = 30;
// Unchanged figures get a new date at most this often. Without it, every CI run
// would publish new CVs only to change the date.
const REFRESH_DATE_DAYS = 7;
const NAMES = { "Citations": "citations", "h-index": "h_index", "i10-index": "i10_index" };

export function parseMetrics(html) {
  const table = /<table\b[^>]*\bid=["']gsc_rsb_st["'][^>]*>(.*?)<\/table>/s.exec(html);
  if (!table) throw new Error("Google Scholar metrics table unavailable");
  const result = {};
  for (const [, row] of table[1].matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gs)) {
    const [name, total] = [...row.matchAll(/<td\b[^>]*>(.*?)<\/td>/gs)]
      .map(([, cell]) => decodeHTML(cell.replace(/<[^>]+>/g, "")).trim());
    if (total === undefined || !Object.hasOwn(NAMES, name)) continue;
    const value = total.replaceAll(",", "");
    if (!/^\d+$/.test(value)) throw new Error(`Invalid Scholar value for ${name}`);
    result[NAMES[name]] = Number(value);
  }
  if (Object.keys(result).length !== Object.keys(NAMES).length) throw new Error("Incomplete Google Scholar metrics");
  return result;
}

function loadMetrics(file) {
  try {
    const data = readJson(file);
    return isObject(data) ? data : {};
  } catch {
    return {};
  }
}

/** Whole days since the figures were checked, or null when they carry no valid date. */
function ageInDays(metrics) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(metrics.checked_on ?? "")) return null;
  const age = (Date.parse(today()) - Date.parse(metrics.checked_on)) / 86_400_000;
  return Number.isNaN(age) ? null : age;
}

function writeMetrics(values, output) {
  const previous = loadMetrics(output);
  const age = ageInDays(previous);
  const unchanged = Object.entries(values).every(([name, value]) => previous[name] === value);
  if (age !== null && age < REFRESH_DATE_DAYS && unchanged) return previous;
  const observation = { ...values, checked_on: today() };
  writeFileSync(output, JSON.stringify(observation, null, 2) + "\n");
  return observation;
}

export function saveMetrics(html, output = METRICS) {
  return writeMetrics({ source: SCHOLAR_URL, source_name: "Google Scholar", ...parseMetrics(html) }, output);
}

/** Use OpenAlex, unless the saved Google Scholar figures are recent enough to keep (then: null). */
export async function saveBackupMetrics(output = METRICS, readMetrics = openalexMetrics) {
  const previous = loadMetrics(output);
  const age = ageInDays(previous);
  if ((previous.source_name ?? "Google Scholar") === "Google Scholar" && age !== null && age <= MAX_AGE_DAYS) return null;
  return writeMetrics(await readMetrics(), output);
}

async function scholarProfile() {
  const response = await fetch(SCHOLAR_URL, { signal: AbortSignal.timeout(25_000) });
  if (!response.ok) throw new Error(`Google Scholar: HTTP ${response.status}`);
  return responseText(response);
}

/** `htmlFile`: an already downloaded Scholar profile, read instead of the website. */
export async function updateMetrics(htmlFile) {
  try {
    const html = htmlFile ? decodeHtml(readFileSync(htmlFile)) : await scholarProfile();
    console.log("Scholar metrics:", saveMetrics(html));
  } catch (error) {
    console.log(`Warning: ${error.message}`);
    if (htmlFile) return;
    try {
      const backup = await saveBackupMetrics();
      if (backup) console.log("OpenAlex metrics:", backup);
      else console.log("Recent Google Scholar metrics kept.");
    } catch (backupError) {
      if (!(backupError instanceof OpenSourceUnavailable)) throw backupError;
      console.log(`Warning: ${backupError.message}; retaining the last dated metrics, if any.`);
    }
  }
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { html: { type: "string" } } });
  await updateMetrics(values.html);
}
