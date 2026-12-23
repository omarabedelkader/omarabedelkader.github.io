// Add website news lines for items that appeared in the sources since the last run.
// Existing lines of the news files are never rewritten.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { parseBibEntries, publicationGroup } from "./publications.mjs";
import { loadState, saveState } from "./sync-state.mjs";
import {
  RESOURCES, SOURCES, charLength, charSlice, isMain, read, removePrefix, sectionSlug, splitLines,
} from "./util.mjs";

const DEFAULT_MAX_ITEMS = 6;
const H2_RE = /^##\s+(.+?)\s*$/;
const H3_RE = /^###\s+(.+?)\s*$/;
const BULLET_RE = /^\s*[-+]\s+(.+?)\s*$/;
const YEAR_RE = /(?<![\p{L}\p{N}_])(20\d{2})(?![\p{L}\p{N}_])/u;
const EMPTY_LINK_RE = /\s*\[[^\]]+\]\(\s*\)/g;
const LINK_RE = /\[[^\]]*\]\([^)]*\)/g;
const LINK_TARGET_RE = /\]\((https?:\/\/[^)\s]+)\)/;
const lettersOnly = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, "");

// An item is { year, priority, order, en, fr, key }. `key` is its identity in
// resources/sync-state.json; it survives rewording.

function extractH2(markdown, acceptedSlugs) {
  const collected = [];
  let capture = false;
  for (const line of splitLines(markdown)) {
    const heading = H2_RE.exec(line);
    if (heading) {
      if (capture) break;
      capture = acceptedSlugs.includes(sectionSlug(heading[1]));
    } else if (capture) {
      collected.push(line);
    }
  }
  return collected.join("\n").trim();
}

function compact(text, limit = 230) {
  text = removePrefix(text.replace(/\s+/g, " ").trim(), "*").trim();
  if (charLength(text.replace(LINK_RE, "")) <= limit) return text;

  // Too long: keep whole links and cut only in plain text, so the Markdown stays valid.
  let kept = "";
  let visible = 0;
  let position = 0;
  for (const link of [...text.matchAll(LINK_RE), null]) {
    const plain = text.slice(position, link?.index);
    if (visible + charLength(plain) > limit) {
      return `${kept}${charSlice(plain, 0, Math.max(0, limit - visible - 1)).trimEnd()}…`;
    }
    kept += plain;
    visible += charLength(plain);
    if (link) {
      kept += link[0];
      position = link.index + link[0].length;
    }
  }
  return kept;
}

const cleanGeneratedLine = (text) => text.replace(EMPTY_LINK_RE, "")
  .replaceAll("Réviseur fantôme chez", "Réviseur fantôme à").replace(/\s+/g, " ").trim();

function firstYear(text) {
  const match = YEAR_RE.exec(text);
  return match ? Number(match[1]) : null;
}

function publicationLink(entry) {
  if (entry.doi) return ` [DOI](${entry.doi.startsWith("http") ? entry.doi : `https://doi.org/${entry.doi}`})`;
  // When the only link is the page the entry came from, the source link already covers it.
  return entry.url && entry.url !== entry.source ? ` [Link](${entry.url})` : "";
}

const SOURCE_NAMES = { "scholar.google.": "Google Scholar", "conf.researchr.org": "conf.researchr.org" };

/** Link to the page the publication was found on, when the entry records one. */
function sourceLink(entry, language) {
  if (!entry.source) return "";
  const name = Object.entries(SOURCE_NAMES).find(([domain]) => entry.source.includes(domain))?.[1];
  const label = name ? `Source${language === "fr" ? " : " : ": "}${name}` : "Source";
  return ` [${label}](${entry.source})`;
}

const bulletKey = (section, year, body) =>
  `${section}:${year}:${LINK_TARGET_RE.exec(body)?.[1] ?? lettersOnly(body)}`;

const PUBLICATION_WORDING = {
  journal: {
    priority: 100,
    en: (title, venue) => `Journal article: *${title}* published in *${venue}*.`,
    fr: (title, venue) => `Article de revue : *${title}* publié dans *${venue}*.`,
  },
  conference: {
    priority: 90,
    en: (title, venue) => `Conference paper: *${title}* accepted at *${venue}*.`,
    fr: (title, venue) => `Article de conférence : *${title}* accepté à *${venue}*.`,
  },
  other: { priority: 80, en: (title) => `Publication: *${title}*.`, fr: (title) => `Publication : *${title}*.` },
};

function publicationItems() {
  const items = [];
  parseBibEntries(read(path.join(RESOURCES, "publications.bib"))).forEach((entry, order) => {
    if (!/^\d+$/.test(entry.year)) return;
    const venue = entry.journal || entry.booktitle || "publication venue";
    const wording = PUBLICATION_WORDING[publicationGroup(entry)];
    const line = (language) => `**${Number(entry.year)}** — ${wording[language](entry.title, venue)}`
      + publicationLink(entry) + sourceLink(entry, language);
    items.push({
      year: Number(entry.year), priority: wording.priority, order,
      en: line("en"), fr: line("fr"), key: `publication:${entry.key || entry.title}`,
    });
  });
  return items;
}

/** [year, text] of each bullet; the year is the bullet's own, or that of its `###` heading. */
function sectionYearBullets(section) {
  const bullets = [];
  let currentYear = null;
  for (const line of splitLines(section)) {
    const heading = H3_RE.exec(line);
    if (heading) {
      currentYear = firstYear(heading[1]);
      continue;
    }
    const bullet = BULLET_RE.exec(line);
    if (!bullet) continue;
    const body = cleanGeneratedLine(compact(bullet[1]));
    const year = firstYear(body) ?? currentYear;
    if (year !== null) bullets.push([year, body]);
  }
  return bullets;
}

function pairedSectionItems(enMarkdown, frMarkdown, { slugs, en, fr, priority, offset }) {
  const frBullets = sectionYearBullets(extractH2(frMarkdown, slugs));
  return sectionYearBullets(extractH2(enMarkdown, slugs)).map(([year, body], index) => ({
    year, priority, order: offset + index,
    en: `**${year}** — ${en}: ${body}`,
    fr: `**${year}** — ${fr} : ${frBullets[index]?.[1] ?? body}`,
    key: bulletKey(en, year, body),
  }));
}

function awardBullets(markdown) {
  const lines = [];
  let capture = false;
  for (const line of splitLines(extractH2(markdown, ["about-me", "a-propos-de-moi"]))) {
    const heading = H3_RE.exec(line);
    const bullet = BULLET_RE.exec(line);
    if (heading) capture = ["awards", "recompenses", "honors", "honneurs"].includes(sectionSlug(heading[1]));
    else if (capture && bullet) lines.push(compact(bullet[1]));
  }
  return lines;
}

function awardItems(enMarkdown, frMarkdown) {
  const frLines = awardBullets(frMarkdown);
  return awardBullets(enMarkdown).flatMap((body, index) => {
    const year = firstYear(body);
    return year === null ? [] : [{
      year, priority: 70, order: 300 + index,
      en: `**${year}** — Recognition: ${body}`,
      fr: `**${year}** — Distinction : ${frLines[index] ?? body}`,
      key: bulletKey("Recognition", year, body),
    }];
  });
}

const PAIRED_SECTIONS = [
  { slugs: ["public-talks", "presentations-publiques"], en: "Public talk", fr: "Présentation publique", priority: 60, offset: 400 },
  { slugs: ["students", "etudiants"], en: "Student supervision", fr: "Encadrement", priority: 55, offset: 500 },
  { slugs: ["services"], en: "Service", fr: "Service", priority: 50, offset: 600 },
];

export function collectNews(maxYear = Infinity) {
  const enMarkdown = read(path.join(SOURCES, "site.md"));
  const frPath = path.join(SOURCES, "site-fr.md");
  const frMarkdown = existsSync(frPath) ? read(frPath) : enMarkdown;

  const seen = new Set();
  return [
    ...publicationItems(),
    ...PAIRED_SECTIONS.flatMap((section) => pairedSectionItems(enMarkdown, frMarkdown, section)),
    ...awardItems(enMarkdown, frMarkdown),
  ].filter((item) => {
    const text = lettersOnly(item.en);
    if (item.year > maxYear || seen.has(text)) return false;
    seen.add(text);
    return true;
  }).sort((a, b) => b.year - a.year || b.priority - a.priority || a.order - b.order);
}

/** Put new lines on top and leave every existing line exactly as it is. */
function prependNews(file, items, language) {
  mkdirSync(path.dirname(file), { recursive: true });
  const placeholders = ["- No news.", "- Aucune actualité."];
  const kept = splitLines(existsSync(file) ? read(file) : "")
    .filter((line) => line.trim() && !placeholders.includes(line.trim()));
  const lines = [...items.map((item) => `- ${cleanGeneratedLine(item[language])}`), ...kept];
  if (!lines.length) lines.push(placeholders[language === "en" ? 0 : 1]);
  writeFileSync(file, lines.join("\n") + "\n");
}

export function updateNews({
  enOutput = path.join(SOURCES, "news.md"), frOutput = path.join(SOURCES, "news-fr.md"),
  maxItems = DEFAULT_MAX_ITEMS, maxYear,
} = {}) {
  const items = collectNews(maxYear);
  const state = loadState();
  const announced = new Set(state.news ?? []);
  let newItems;
  if (!state.news || !existsSync(enOutput)) {
    // First run: everything currently in the sources counts as already announced.
    newItems = existsSync(enOutput) ? [] : items.slice(0, Math.max(1, maxItems));
    announced.clear();
  } else {
    newItems = items.filter((item) => !announced.has(item.key));
  }

  if (newItems.length || !existsSync(frOutput)) {
    prependNews(enOutput, newItems, "en");
    prependNews(frOutput, newItems, "fr");
  }
  state.news = [...new Set([...announced, ...items.map((item) => item.key)])].sort();
  saveState(state);

  if (newItems.length) {
    console.log(`News: ${newItems.length} new item${newItems.length === 1 ? "" : "s"}`);
    for (const item of newItems) console.log(`  + ${cleanGeneratedLine(item.en)}`);
  } else {
    console.log("Nothing to change: no new item to announce in the news.");
  }
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      "max-items": { type: "string" }, "max-year": { type: "string" },
      "en-output": { type: "string" }, "fr-output": { type: "string" },
    },
  });
  const number = (value) => (value === undefined ? undefined : Number(value));
  updateNews({
    enOutput: values["en-output"], frOutput: values["fr-output"],
    maxItems: number(values["max-items"]), maxYear: number(values["max-year"]),
  });
}
