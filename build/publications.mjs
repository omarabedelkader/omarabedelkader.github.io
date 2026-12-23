import { read, removePrefix, replaceEvery } from "./util.mjs";

const PUBLICATIONS_TOKEN = "{{PUBLICATIONS_FROM_BIB}}";
const CITE_RE = /\\cite\{([^{}]+)\}/g;

// Optional links of a publication. Each one is a field of the .bib entry holding
// a URL (`preprint = {https://arxiv.org/abs/...}`); empty or missing fields are
// simply not shown. The order here is the order of the links on the page.
export const EXTRA_LINK_LABELS = {
  preprint: { en: "Preprint", fr: "Prépublication" },
  artifact: { en: "Artifact", fr: "Artefact" },
  code: { en: "Code", fr: "Code" },
  dataset: { en: "Dataset", fr: "Données" },
  slides: { en: "Slides", fr: "Diapositives" },
  video: { en: "Video", fr: "Vidéo" },
  poster: { en: "Poster", fr: "Poster" },
};

const FIELDS = [
  "author", "title", "booktitle", "journal", "year", "doi", "url",
  // Page the entry was imported from (Google Scholar, conf.researchr.org); quoted in the news.
  "source",
  ...Object.keys(EXTRA_LINK_LABELS), "keywords", "rank",
];

export function parseBibEntries(bibText) {
  return bibText.split(/\n(?=@)/).map((part) => part.trim()).filter((part) => part.startsWith("@")).map((part) => ({
    entry_type: /^@([^{\s]+)/.exec(part)?.[1].toLowerCase() ?? "",
    key: /^@[^{\s]+\{\s*([^,\s]+)/.exec(part)?.[1] ?? "",
    ...Object.fromEntries(FIELDS.map((name) => [name, extractField(part, name)])),
  }));
}

function extractField(entryText, fieldName) {
  const pattern = `(?<![A-Za-z])${fieldName}\\s*=\\s*(\\{(?:[^{}]|\\{[^{}]*\\})*\\}|"[^"]*")`;
  let value = new RegExp(pattern, "i").exec(entryText)?.[1].trim();
  if (!value) return "";
  if (value.startsWith("{") && value.endsWith("}")) value = value.slice(1, -1);
  if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  return cleanLatex(value);
}

function cleanLatex(text) {
  const replacements = [
    ["{\\\\'e}", "é"], ["{\\\\'E}", "É"], ["\\'e", "é"], ["\\'E", "É"], ["\\\\&", "&"],
  ];
  for (const [from, to] of replacements) text = text.replaceAll(from, to);
  return text.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

function apaName(name) {
  name = name.trim();
  let last, given;
  if (name.includes(",")) {
    const comma = name.indexOf(",");
    [last, given] = [name.slice(0, comma).trim(), name.slice(comma + 1).trim()];
  } else {
    const parts = name.split(/\s+/);
    if (parts.length === 1) return parts[0];
    [last, given] = [parts.at(-1), parts.slice(0, -1).join(" ")];
  }
  const initials = given.split(/[-\s]+/).filter((part) => /^\p{L}/u.test(part)).map((part) => `${[...part][0]}.`);
  return `${last}, ${initials.join(" ")}`.trim();
}

function formatAuthors(authors) {
  if (!authors) return "";
  const names = authors.split(/\s+and\s+/).filter((name) => name.trim()).map(apaName);
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")}, & ${names.at(-1)}`;
}

export function publicationGroup(entry) {
  if (entry.journal || entry.entry_type === "article") return "journal";
  if (entry.booktitle || ["inproceedings", "conference"].includes(entry.entry_type)) return "conference";
  return "other";
}

/** Accept a full URL, a DOI (10.xxxx/...), or an arXiv identifier (2601.05617). */
export function linkTarget(value) {
  value = value.trim();
  if (/^https?:\/\//.test(value)) return value;
  if (value.startsWith("10.")) return `https://doi.org/${value}`;
  const arxiv = /^(?:arxiv:)?(\d{4}\.\d{4,5}(?:v\d+)?)$/i.exec(value);
  return arxiv ? `https://arxiv.org/abs/${arxiv[1]}` : value;
}

function formatPublication(entry, language = "en", { extras = true, rankMarker = false } = {}) {
  const authors = formatAuthors(entry.author);
  const venue = entry.journal || entry.booktitle;
  const segments = [];
  if (authors) segments.push(authors);
  if (entry.year) segments.push(`(${entry.year}).`);
  if (entry.title) segments.push(`[${entry.title}]{.publication-title}.`);
  if (venue) segments.push(`*${venue}*.`);
  if (entry.doi) {
    segments.push(`[DOI](${entry.doi.startsWith("http") ? entry.doi : `https://doi.org/${entry.doi}`}).`);
  } else if (entry.url) {
    segments.push(`[Link](${entry.url}).`);
  }
  if (extras) {
    for (const [name, labels] of Object.entries(EXTRA_LINK_LABELS)) {
      if (entry[name]) segments.push(`[${labels[language] ?? labels.en}](${linkTarget(entry[name])}).`);
    }
  }
  // An empty span the website's rank filter reads (`data-rank`); it shows nothing.
  if (rankMarker) segments.push(`[]{.publication-rank data-rank="${publicationRank(entry)}"}`);
  return `- ${segments.join(" ").trim()}`;
}

function formatInlineCitation(entry, language = "en") {
  // A citation inside a sentence is only a link: the full reference is in the publication list.
  if (entry.doi) return `[DOI](${linkTarget(entry.doi)})`;
  if (entry.url) return `[Link](${linkTarget(entry.url)})`;
  return removePrefix(formatPublication(entry, language, { extras: false }), "- ");
}

export const RANK_ORDER = ["a*", "a", "b", "c", "q1", "q2", "q3", "q4", "unranked"];

export function publicationRank(entry) {
  const keywords = (entry.keywords ?? "").split(/[,;]\s*|\s+/).map((keyword) => keyword.trim().toLowerCase());
  for (const candidate of [(entry.rank ?? "").trim().toLowerCase(), ...keywords]) {
    const normalized = removePrefix(removePrefix(candidate, "rank-"), "rank");
    if (/^(?:a\*|[abc]|q[1-4])$/.test(normalized)) return normalized;
  }
  return "unranked";
}

const VENUE_HEADINGS = {
  ar: { journal: "مقالات المجلات", conference: "أوراق المؤتمرات", other: "منشورات أخرى" },
  fr: { journal: "Articles de revue", conference: "Articles de conférence", other: "Autres publications" },
  en: { journal: "Journals", conference: "Conferences", other: "Other publications" },
};

const RANK_HEADINGS = {
  ar: {
    "a*": "الفئة A\\*", a: "الفئة A", b: "الفئة B", c: "الفئة C", q1: "مجلات Q1", q2: "مجلات Q2", q3: "مجلات Q3", q4: "مجلات Q4",
    unranked: "منشورات غير مصنفة",
  },
  fr: {
    "a*": "Rang A\\*", a: "Rang A", b: "Rang B", c: "Rang C", q1: "Revues Q1", q2: "Revues Q2", q3: "Revues Q3", q4: "Revues Q4",
    unranked: "Publications non classées",
  },
  en: {
    "a*": "Rank A\\*", a: "Rank A", b: "Rank B", c: "Rank C", q1: "Q1 Journals", q2: "Q2 Journals", q3: "Q3 Journals", q4: "Q4 Journals",
    unranked: "Unranked Publications",
  },
};

const GROUPINGS = {
  rank: { groupOf: publicationRank, headings: RANK_HEADINGS, order: RANK_ORDER },
  venue: { groupOf: publicationGroup, headings: VENUE_HEADINGS, order: ["journal", "conference", "other"] },
};

function publicationsMarkdown(entries, language, grouping, rankMarker) {
  if (!entries.length) return "- No publications available.";
  const { groupOf, headings, order } = GROUPINGS[grouping];
  const sections = [];
  for (const group of order) {
    const lines = entries.filter((entry) => groupOf(entry) === group)
      .map((entry) => formatPublication(entry, language, { rankMarker }));
    if (lines.length) sections.push(`### ${headings[language][group]}\n\n${lines.join("\n")}`);
  }
  return sections.join("\n\n");
}

/** Fill in `\cite{key}` and the publication list. `grouping` is "venue" or "rank". */
export function injectPublications(markdown, bibPath, language = "en", { grouping = "venue", rankMarker = false } = {}) {
  const entries = parseBibEntries(read(bibPath));
  const byKey = new Map(entries.filter((entry) => entry.key).map((entry) => [entry.key, entry]));
  const cited = markdown.replace(CITE_RE, (_match, list) => {
    const keys = list.split(",").map((key) => key.trim()).filter(Boolean);
    const missing = keys.filter((key) => !byKey.has(key));
    if (missing.length) throw new Error(`Unknown citation key(s): ${missing.join(", ")}`);
    return keys.map((key) => formatInlineCitation(byKey.get(key), language)).join("; ");
  });
  return replaceEvery(cited, PUBLICATIONS_TOKEN, publicationsMarkdown(entries, language, grouping, rankMarker));
}
