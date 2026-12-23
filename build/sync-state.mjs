// Ledger of everything the automation has already looked at.
//
// `resources/sync-state.json` is committed to the repository. An item recorded
// here (a Google Scholar paper, a conf.researchr.org contribution, a news line)
// is never imported, rewritten, or announced again, so anything fixed by hand in
// the sources stays fixed. To make the automation reconsider an item, delete its
// entry from the JSON file.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RESOURCES, readJson } from "./util.mjs";

export const STATE_FILE = path.join(RESOURCES, "sync-state.json");

export const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export function loadState(file = STATE_FILE) {
  if (!existsSync(file)) return {};
  const data = readJson(file);
  if (!isObject(data)) throw new Error(`${file}: expected a JSON object`);
  return data;
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
}

export function saveState(state, file = STATE_FILE) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(sortKeys(state), null, 2) + "\n");
}
