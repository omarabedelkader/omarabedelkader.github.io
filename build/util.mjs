// Small helpers shared by the build scripts.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RESOURCES = path.join(ROOT, "resources");
export const SOURCES = path.join(ROOT, "sources");
export const DOCS = path.join(ROOT, "docs");

/** A letter, digit or underscore in any script; JavaScript's `\w` and `\b` only know ASCII. */
export const WORD = String.raw`[\p{L}\p{N}_]`;

/** Regex source matching `pattern` as a whole word, accented letters included (needs the `u` flag). */
export const wholeWord = (pattern) => `(?<!${WORD})(?:${pattern})(?!${WORD})`;

export const read = (file) => readFileSync(file, "utf8");
export const readJson = (file) => JSON.parse(read(file));

/** True when the module is the script given to `node`, not an import. */
export function isMain(url) {
  return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(url);
}

export function stripAccents(text) {
  return text.normalize("NFD").replace(/\p{Mn}/gu, "");
}

export function sectionSlug(title) {
  return stripAccents(title.toLowerCase()).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
}

export const escapeRegex = (text) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");

/** Length in characters: `length` counts an emoji as two. */
export const charLength = (text) => [...text].length;
export const charSlice = (text, start, end) => [...text].slice(start, end).join("");

/** Replace the first occurrence with literal text (`$&` and the like mean nothing). */
export const replaceFirst = (text, from, to) => text.replace(from, () => to);
export const replaceEvery = (text, from, to) => text.replaceAll(from, () => to);

export const removePrefix = (text, prefix) => (text.startsWith(prefix) ? text.slice(prefix.length) : text);
export const removeSuffix = (text, suffix) =>
  (suffix && text.endsWith(suffix) ? text.slice(0, -suffix.length) : text);

/** Lines without a phantom empty last line; with `keepEnds`, joining them gives the text back. */
export function splitLines(text, keepEnds = false) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  return keepEnds ? lines : lines.map((line) => removeSuffix(line, "\n"));
}

/** [before, separator, after], split at the first separator. */
export function partition(text, separator) {
  const index = text.indexOf(separator);
  return index === -1
    ? [text, "", ""]
    : [text.slice(0, index), separator, text.slice(index + separator.length)];
}

const two = (number) => String(number).padStart(2, "0");

/** YYYY-MM-DD in local time. */
export const isoDate = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
export const today = () => isoDate(new Date());
export const modifiedDate = (file) => statSync(file).mtime;

export const EN_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** `Month YYYY` based on the source file's modification time. */
export function lastUpdatedLabel(sourceFile) {
  const modified = modifiedDate(sourceFile);
  return `${EN_MONTHS[modified.getMonth()]} ${modified.getFullYear()}`;
}

/** Exact sum of decimal strings, keeping their decimals: 10.67 + 8 = "18.67". */
export function decimalSum(values) {
  const parts = values.map((value) => String(value).split("."));
  const scale = Math.max(0, ...parts.map(([, decimals = ""]) => decimals.length));
  const total = parts.reduce(
    (sum, [whole, decimals = ""]) => sum + BigInt(whole + decimals.padEnd(scale, "0")), 0n);
  const digits = String(total).padStart(scale + 1, "0");
  return scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
}

export const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** Body of an HTTP response in the charset it declares (`response.text()` assumes UTF-8). */
export async function responseText(response) {
  const bytes = Buffer.from(await response.arrayBuffer());
  return decodeHtml(bytes, response.headers.get("content-type") ?? "");
}

export function decodeHtml(bytes, contentType = "") {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1]
    ?? /<meta[^>]*charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 4096).toString("latin1"))?.[1]
    ?? "utf-8";
  return new TextDecoder(charset).decode(bytes);
}
