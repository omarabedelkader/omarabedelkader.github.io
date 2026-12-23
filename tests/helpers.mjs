import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** A temporary folder, removed when the test ends. */
export function temporaryFolder(t) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "site-test-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/** Set properties of an object until the test ends. */
export function override(t, object, values) {
  const saved = { ...object };
  Object.assign(object, values);
  t.after(() => Object.assign(object, saved));
}

export const count = (text, part) => text.split(part).length - 1;
export const daysAgo = (days) => {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date;
};
