// YAML front matter of the blog posts.
import * as yaml from "js-yaml";
import { isObject } from "./sync-state.mjs";

const FRONTMATTER_RE = /^---\s*\n(?<yaml>.*?)\n---\s*\n?/s;
// The core schema leaves dates as the text written in the file (`2026-08-20`).
const OPTIONS = { schema: yaml.CORE_SCHEMA };

/** [metadata, body] of a Markdown file. */
export function splitFrontmatter(markdown, sourcePath = "") {
  if (markdown.trimStart().startsWith("---") && !markdown.startsWith("---")) {
    throw new Error(`${sourcePath}: blog front matter must start at the first column of the file`);
  }
  const match = FRONTMATTER_RE.exec(markdown);
  if (!match) return [{}, markdown];
  const metadata = yaml.load(match.groups.yaml, OPTIONS) ?? {};
  if (!isObject(metadata)) throw new Error(`${sourcePath}: front matter must be a YAML mapping`);
  return [metadata, markdown.slice(match[0].length)];
}

export function joinFrontmatter(metadata, body) {
  const text = yaml.dump(metadata, { ...OPTIONS, lineWidth: -1, seqNoIndent: true }).trim();
  return `---\n${text}\n---\n\n${body.trim()}\n`;
}

/** True for `true`, and for the yes/on/1 spellings that YAML 1.2 reads as text. */
export const boolish = (value) => value === true
  || (typeof value === "string" && ["1", "true", "yes", "on"].includes(value.trim().toLowerCase()));
