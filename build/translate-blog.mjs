// Translate the English blog posts (sources/blog) to French (sources/blog-fr).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { boolish, joinFrontmatter, splitFrontmatter } from "./frontmatter.mjs";
import { MarkdownTranslator } from "./translate-markdown.mjs";
import { ROOT, SOURCES, isMain, read } from "./util.mjs";

const GENERATED_BY = "translate-blog.mjs";
// Posts translated before the move to npm carry the old name.
const GENERATORS = new Set([GENERATED_BY, "translate-blog.py"]);
const TRANSLATED_FIELDS = ["title", "description", "summary"];

function metadataOf(file) {
  if (!existsSync(file)) return {};
  try {
    return splitFrontmatter(read(file), file)[0];
  } catch {
    return {};
  }
}

async function translatePost(file, outputDir, translator, force) {
  const output = path.join(outputDir, path.basename(file));
  const digest = createHash("sha256").update(readFileSync(file)).digest("hex");
  const previous = metadataOf(output);
  if (!force && previous.translation_source_sha256 === digest) {
    return `Blog translation unchanged: ${file} -> ${output}`;
  }

  const [metadata, body] = splitFrontmatter(read(file), file);
  if (boolish(metadata.draft)) {
    if (GENERATORS.has(previous.generated_by)) rmSync(output);
    return `Blog draft skipped: ${file}`;
  }

  const translated = { ...metadata };
  for (const field of TRANSLATED_FIELDS) {
    if (typeof translated[field] === "string" && translated[field].trim()) {
      translated[field] = await translator.translateText(translated[field]);
    }
  }
  Object.assign(translated, {
    language: translator.target,
    translation_source: path.relative(ROOT, path.resolve(file)).split(path.sep).join("/"),
    translation_source_sha256: digest,
    generated_by: GENERATED_BY,
  });
  const translatedBody = await translator.translateMarkdown(body);
  writeFileSync(output, joinFrontmatter(translated, translatedBody));
  return `Translated blog post: ${file} -> ${output}`;
}

export async function translateBlog({
  sourceDir = path.join(SOURCES, "blog"), outputDir = path.join(SOURCES, "blog-fr"),
  source = "en", target = "fr", force = false, log = console.log,
} = {}) {
  const names = existsSync(sourceDir) ? readdirSync(sourceDir) : [];
  const posts = names.filter((name) => name.endsWith(".md") && !name.startsWith("_")).sort();
  mkdirSync(outputDir, { recursive: true });
  if (!posts.length) log(`No blog posts to translate in ${sourceDir}`);
  const translator = new MarkdownTranslator({ source, target });
  for (const post of posts) log(await translatePost(path.join(sourceDir, post), outputDir, translator, force));
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      "source-dir": { type: "string" }, "output-dir": { type: "string" },
      source: { type: "string" }, target: { type: "string" },
      force: { type: "boolean" }, quiet: { type: "boolean" },
    },
  });
  await translateBlog({
    sourceDir: values["source-dir"], outputDir: values["output-dir"], source: values.source, target: values.target,
    force: values.force, log: values.quiet ? () => {} : undefined,
  });
}
