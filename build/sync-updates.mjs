// Pull new items from Google Scholar and conf.researchr.org into the sources.
//
// Run by the CI workflow (`.github/workflows/scheduled-update.yml`) and by
// `npm run build`, unless SKIP_SYNC=1.
//
// What it does:
// - conf.researchr.org profile: a new committee role becomes a bullet in the
//   Services section of `sources/site.md` and `sources/cv.md`; a new accepted
//   paper becomes an entry in `resources/publications.bib` (authors and track
//   are read from the paper's details page).
// - Google Scholar profile: a new paper becomes an entry in
//   `resources/publications.bib`.
// - OpenAlex and HAL: read only when Google Scholar refuses the request, which it
//   often does from CI. A new paper is imported in the same way (see
//   `open-sources.mjs`).
//
// The news lines and the French files are not written here: `npm run build` derives
// them from the sources afterwards.
//
// Every remote item is recorded in `resources/sync-state.json` the first time it
// is handled and is never touched again (see `sync-state.mjs`).
import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { decodeHTML } from "entities";
import { conferenceRank } from "./conference-ranks.mjs";
import { OpenSourceUnavailable, halPapers, openalexPapers } from "./open-sources.mjs";
import { parseBibEntries } from "./publications.mjs";
import { similarity } from "./similarity.mjs";
import { loadState, saveState } from "./sync-state.mjs";
import {
  RESOURCES, SOURCES, isMain, partition, read, responseText, sectionSlug, sleep, stripAccents, today, wholeWord,
} from "./util.mjs";

export const BIB_FILE = path.join(RESOURCES, "publications.bib");
export const SITE_MD = path.join(SOURCES, "site.md");
export const CV_MD = path.join(SOURCES, "cv.md");

const RESEARCHR = "conf.researchr.org";
const SCHOLAR = "Google Scholar";
const SCHOLAR_USER = "Wl01zhQAAAAJ";
const SCHOLAR_LIST_URL = "https://scholar.google.com/citations"
  + `?user=${SCHOLAR_USER}&hl=en&cstart=0&pagesize=100&sortby=pubdate`;
const scholarDetailUrl = (id) => "https://scholar.google.com/citations"
  + `?view_op=view_citation&hl=en&user=${SCHOLAR_USER}&citation_for_view=${SCHOLAR_USER}:${id}`;
const RESEARCHR_PROFILE_URL = "https://conf.researchr.org/profile/omarabedelkader";

// researchr gives full conference names; the site uses the usual short ones.
const CONFERENCE_SHORT_NAMES = {
  "Mining Software Repositories": "MSR",
  "International Conference on Technical Debt": "TechDebt",
  "International Conference on Software Engineering": "ICSE",
  "International Conference on Software Maintenance and Evolution": "ICSME",
};
const PC_RE = new RegExp(`${wholeWord("PC")}|program committee`, "iu");

// How the site owner is written in the .bib file, whatever the remote spelling.
const OWNER_ASCII_NAME = "omar abedelkader";
const OWNER_BIB_NAME = "AbedelKader, Omar";

const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const REQUEST_PAUSE_SECONDS = 3;
const TITLE_MATCH_RATIO = 0.92;
const SERVICE_SECTION_SLUGS = ["services"];
// Rows of a researchr details page worth keeping in the ledger next to the author list.
const DETAIL_FIELDS = new Set(["Track", "When", "Where", "Session"]);

const H2_RE = /^##\s+(.+?)\s*$/;
const H3_RE = /^###\s+(.+?)\s*$/;

/** A remote source could not be read; the other source is still processed. */
export class SourceUnavailable extends Error {}

export class Report {
  added = [];
  pending = [];
  // The same items as { source, title, note }, kept in the ledger for `attention.mjs`.
  missing = [];
  warnings = [];
  checked = [];
  recorded = 0;

  needsEntry(source, title, note, label = source) {
    this.pending.push(`${label}: ${title} (${note})`);
    this.missing.push({ source, title, note });
  }

  markdown() {
    const list = (items) => items.map((item) => `- ${item}`);
    const lines = this.added.length
      ? ["Added:", ...list(this.added)]
      : ["Nothing to change: no new paper or role found."];
    lines.push("", `Checked: ${this.checked.join(", ") || "nothing, no source could be read"}.`);
    if (this.pending.length) {
      lines.push("", "Needs a manual entry (not enough data to import):", ...list(this.pending));
    }
    if (this.warnings.length) lines.push("", "Warnings:", ...list(this.warnings));
    return lines.join("\n") + "\n";
  }
}

// ======================================================
// Small text helpers
// ======================================================

const textOf = (html) => decodeHTML(html.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
const titleKey = (title) => stripAccents(title.toLowerCase()).replace(/[^a-z0-9]+/g, "");

export function sameTitle(left, right) {
  const [a, b] = [titleKey(left), titleKey(right)];
  if (!a || !b) return false;
  return a === b || similarity(a, b) >= TITLE_MATCH_RATIO;
}

async function fetchPage(url) {
  let problem;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt) await sleep(REQUEST_PAUSE_SECONDS * (attempt + 1));
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, "Accept-Language": "en" },
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 200) return await responseText(response);
      problem = `HTTP ${response.status}`;
    } catch (error) {
      problem = error.cause?.code ?? error.message;
    }
  }
  throw new SourceUnavailable(`${url}: ${problem}`);
}

// ======================================================
// Bibliography
// ======================================================

function bibAuthor(name) {
  name = name.replace(/\s+/g, " ").trim();
  if (stripAccents(name).toLowerCase() === OWNER_ASCII_NAME) return OWNER_BIB_NAME;
  const parts = name.split(" ");
  return parts.length === 1 ? name : `${parts.at(-1)}, ${parts.slice(0, -1).join(" ")}`;
}
const bibAuthors = (names) => names.map(bibAuthor).join(" and ");

// The site's .bib reader only understands one level of braces.
const bibValue = (text) => text.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();

function newBibKey(authors, year, title, entries) {
  const existing = new Set(entries.map((entry) => entry.key));
  const surname = authors.length ? bibAuthor(authors[0]).split(",")[0] : "paper";
  const stopWords = new Set(["a", "an", "the", "on", "of", "for", "in", "to", "and", "towards"]);
  const words = (stripAccents(title.toLowerCase()).match(/[a-z0-9]+/g) ?? []).filter((word) => !stopWords.has(word));
  const base = titleKey(surname) + year + (words[0] ?? "");
  let key = base;
  for (let suffix = 2; existing.has(key); suffix += 1) key = `${base}${suffix}`;
  return key;
}

function renderBibEntry(entryType, key, fields, origin) {
  const body = [
    ...Object.entries(fields).filter(([, value]) => value).map(([name, value]) => `  ${name} = {${bibValue(value)}}`),
    // Empty on purpose: optional links to fill in by hand (see EXTRA_LINK_LABELS in publications.mjs), and the rank.
    ...["preprint", "artifact", "code", "slides", ...(fields.keywords ? [] : ["keywords"])].map((name) => `  ${name} = {}`),
  ];
  return [
    `% Imported from ${origin} on ${today()}. Review and edit freely: it will not be re-imported.`,
    `@${entryType}{${key},`, body.join(",\n"), "}",
  ].join("\n");
}

const appendBibEntry = (bibText, entry) => `${bibText.replace(/\n+$/, "")}\n\n${entry}\n`;

function doiFromLink(link) {
  const arxiv = /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/.exec(link);
  if (arxiv) return `10.48550/arXiv.${arxiv[1]}`;
  return /doi\.org\/(10\.\d{4,9}\/[^\s?#]+)/.exec(link)?.[1] ?? "";
}

// ======================================================
// Markdown: add a bullet under `### <year>` of a section
// ======================================================

export function insertYearBullet(markdown, sectionSlugs, year, bullet) {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => sectionSlugs.includes(sectionSlug(H2_RE.exec(line)?.[1] ?? "")));
  if (start === -1) throw new Error(`No section named ${sectionSlugs.join(", ")} found`);
  const next = lines.findIndex((line, index) => index > start && H2_RE.test(line));
  const end = next === -1 ? lines.length : next;

  let position = -1;
  for (let index = start + 1; index < end; index += 1) {
    const heading = /\b(20\d{2})\b/.exec(H3_RE.exec(lines[index])?.[1] ?? "");
    if (!heading) continue;
    if (Number(heading[1]) === year) {
      lines.splice(index + 1, 0, bullet);
      return lines.join("\n");
    }
    if (Number(heading[1]) < year && position === -1) position = index;
  }

  // No heading for that year yet: years are listed newest first.
  if (position !== -1) {
    lines.splice(position, 0, `### ${year}`, bullet, "");
  } else {
    position = end;
    while (position > start + 1 && ["", "---"].includes(lines[position - 1].trim())) position -= 1;
    lines.splice(position, 0, "", `### ${year}`, bullet);
  }
  return lines.join("\n");
}

// ======================================================
// conf.researchr.org
// ======================================================

// An item is { year, conference, kind, href, text }.

const stateId = (item) => `${item.kind}|${item.href || item.text}`;
const edition = (item) =>
  `${CONFERENCE_SHORT_NAMES[item.conference] ?? item.conference}'${String(item.year % 100).padStart(2, "0")}`;

export function parseResearchrProfile(html) {
  const marker = html.indexOf('id="contributions-timeline"');
  if (marker === -1) throw new SourceUnavailable("conf.researchr.org: profile page has no contributions timeline");
  const [timeline] = partition(html.slice(marker), 'id="embedWidget"');

  const items = [];
  for (const yearBlock of timeline.split('<div class="contribution-year">').slice(1)) {
    const year = /^\s*<h3>(\d{4})<\/h3>/.exec(yearBlock);
    if (!year) continue;
    for (const conferenceBlock of yearBlock.split("<h4>").slice(1)) {
      const [nameHtml, , rest] = partition(conferenceBlock, "</h4>");
      const conference = textOf(nameHtml).replace(/\s*-\s*External$/, "");
      for (const [, kind, href, label] of rest.matchAll(
        /<li><small title="([^"]*)".*?<a href="([^"]*)"[^>]*>(.*?)<\/a>/gs)) {
        items.push({
          year: Number(year[1]), conference, kind: decodeHTML(kind), href: decodeHTML(href), text: textOf(label),
        });
      }
    }
  }
  return items;
}

function splitTrack(text) {
  const match = /^(.*?) within the (.+?)-track$/.exec(text);
  return match ? [match[1], match[2]] : [text, ""];
}

export function parseResearchrDetails(html) {
  const details = {};
  for (const [, label, value] of html.matchAll(
    /<label class="col-sm-2 control-label"[^>]*>(.*?)<\/label><div class="col-sm-10">(.*?)<\/div><\/div>/gs)) {
    const name = textOf(label);
    if (name === "Who") {
      const people = [...value.matchAll(/<a [^>]*>(.*?)<\/a>/gs)].map(([, person]) => textOf(person));
      details[name] = people.length ? people.join("; ") : textOf(value).replaceAll(", ", "; ");
    } else if (DETAIL_FIELDS.has(name) && !(name in details)) {
      details[name] = textOf(value);
    }
  }
  return details;
}

/** Short wording such as "Committee Member in Artifact Track" or "Junior PC Member". */
export function serviceDescription(item) {
  let [role, track] = splitTrack(item.text);
  // researchr repeats the committee name after "in": "Committee Member in Artifact Evaluation Committee Members".
  [role] = role.split(" in ");
  // The committee name, dropped from the role above, can be the only mention of the PC.
  if (PC_RE.test(item.text)) {
    if (PC_RE.test(role)) return role;
    return `${/junior/i.test(item.text) ? "Junior " : ""}PC Member`;
  }
  if (track && !/track$/i.test(track)) track = `${track} Track`;
  return track ? `${role} in ${track}` : role;
}

/** Bullet for site.md (inline links) and for cv.md (icon links). */
function serviceBullets(item) {
  const bullet = `- ${serviceDescription(item)} at `;
  if (!item.href) return [bullet + edition(item), bullet + edition(item)];
  return [`${bullet}[${edition(item)}](${item.href})`, `${bullet}${edition(item)} [\\icon{\\faLink}](${item.href})`];
}

const findByTitle = (entries, title) => entries.find((entry) => sameTitle(entry.title, title));

/** The page's details, or {} when it cannot be read. */
async function readDetails(url, parse) {
  await sleep(REQUEST_PAUSE_SECONDS);
  try {
    return parse(await fetchPage(url));
  } catch (error) {
    if (error instanceof SourceUnavailable) return {};
    throw error;
  }
}

async function syncResearchr(state, texts, report) {
  const seen = state.researchr ??= {};
  for (const item of parseResearchrProfile(await fetchPage(RESEARCHR_PROFILE_URL))) {
    const id = stateId(item);
    if (Object.hasOwn(seen, id)) continue;

    const record = { first_seen: today(), text: item.text, conference: item.conference, year: item.year };
    const title = /^Author of (.+)$/.exec(splitTrack(item.text)[0])?.[1];

    if (!title) {
      if (item.href && [SITE_MD, CV_MD].some((file) => texts.get(file).includes(item.href))) {
        seen[id] = { ...record, status: "already-listed" };
        report.recorded += 1;
        continue;
      }
      const [siteBullet, cvBullet] = serviceBullets(item);
      texts.set(SITE_MD, insertYearBullet(texts.get(SITE_MD), SERVICE_SECTION_SLUGS, item.year, siteBullet));
      texts.set(CV_MD, insertYearBullet(texts.get(CV_MD), SERVICE_SECTION_SLUGS, item.year, cvBullet));
      seen[id] = { ...record, status: "added-to-services" };
      report.added.push(`Service (${item.year}): ${siteBullet.slice(2)}`);
      continue;
    }

    const entries = parseBibEntries(texts.get(BIB_FILE));
    const match = findByTitle(entries, title);
    if (match) {
      seen[id] = { ...record, status: "already-in-bib", bibkey: match.key };
      report.recorded += 1;
      continue;
    }
    if (!item.href.includes("conf.researchr.org/details/")) {
      // Without a details page there is no author list; leave it for Scholar or a manual entry.
      report.needsEntry(RESEARCHR, title, item.href || "no link", edition(item));
      continue;
    }
    const details = await readDetails(item.href, parseResearchrDetails);
    const authors = (details.Who ?? "").split("; ").filter(Boolean);
    if (!authors.length) {
      report.needsEntry(RESEARCHR, title, `no author list on ${item.href}`, edition(item));
      continue;
    }

    const track = details.Track || splitTrack(item.text)[1];
    const venue = `${item.conference} ${item.year}`;
    const booktitle = track.toLowerCase().startsWith(venue.toLowerCase()) ? track : `${venue} ${track}`.trim();
    const key = newBibKey(authors, String(item.year), title, entries);
    const entry = renderBibEntry("inproceedings", key, {
      author: bibAuthors(authors), title, booktitle, year: String(item.year), url: item.href, source: item.href,
      keywords: conferenceRank(item.conference, track),
    }, "conf.researchr.org");
    texts.set(BIB_FILE, appendBibEntry(texts.get(BIB_FILE), entry));
    seen[id] = { ...record, status: "added-to-bib", bibkey: key, details };
    report.added.push(`Publication \`${key}\` from conf.researchr.org: ${title} (${booktitle})`);
  }
}

// ======================================================
// Google Scholar
// ======================================================

export function parseScholarList(html) {
  const rows = [];
  for (const [, row] of html.matchAll(/<tr class="gsc_a_tr">(.*?)<\/tr>/gs)) {
    const citation = /citation_for_view=[^:"&]+:([^"&]+)/.exec(row);
    const title = /class="gsc_a_at">(.*?)<\/a>/s.exec(row);
    if (!citation || !title) continue;
    const [authors = "", venue = ""] = [...row.matchAll(/<div class="gs_gray">(.*?)<\/div>/gs)].map(([, text]) => text);
    rows.push({
      citationId: decodeHTML(citation[1]),
      title: textOf(title[1]),
      authors: textOf(authors),
      venue: textOf(venue.replace(/<span class="gs_oph">.*?<\/span>/gs, "")),
      year: /class="gsc_a_h[^"]*">(\d{4})</.exec(row)?.[1] ?? "",
    });
  }
  return rows;
}

export function parseScholarDetail(html) {
  const details = {};
  for (const [, name, value] of html.matchAll(
    /<div class="gsc_oci_field">(.*?)<\/div><div class="gsc_oci_value"[^>]*>(.*?)<\/div>/gs)) {
    details[textOf(name)] = textOf(value);
  }
  const link = /class="gsc_oci_title_link" href="([^"]+)"/.exec(html);
  if (link) details.link = decodeHTML(link[1]);
  return details;
}

/** [key, entry] for the .bib file. */
export function scholarBibEntry(row, details, entries) {
  const authors = (details.Authors ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  const year = ((details["Publication date"] ?? "").slice(0, 4) || row.year).trim();
  const link = details.link ?? "";
  const doi = doiFromLink(link);
  const journal = details.Journal ?? "";
  const conference = details.Conference || details.Book || "";
  const key = newBibKey(authors, year, row.title, entries);

  let entryType, venue;
  if (conference) {
    entryType = "inproceedings";
    venue = { booktitle: conference };
  } else if (journal && !/arxiv/i.test(journal)) {
    entryType = "article";
    venue = { journal, volume: details.Volume, pages: details.Pages };
  } else {
    // Preprints and anything Scholar cannot classify land under "Other publications".
    entryType = "misc";
    venue = { howpublished: journal || details.Source || details.Publisher || row.venue };
  }
  const fields = {
    author: bibAuthors(authors), title: row.title, ...venue, year, doi, url: doi ? "" : link,
    source: scholarDetailUrl(row.citationId), keywords: conferenceRank(conference),
  };
  return [key, renderBibEntry(entryType, key, fields, `Google Scholar (${row.citationId})`)];
}

async function syncScholar(state, texts, report) {
  const seen = state.scholar ??= {};
  const rows = parseScholarList(await fetchPage(SCHOLAR_LIST_URL));
  if (!rows.length) {
    // A profile with papers never renders an empty table; this is a block page or a layout change.
    throw new SourceUnavailable("Google Scholar: no publication rows found (blocked request or changed page layout)");
  }

  for (const row of rows) {
    if (Object.hasOwn(seen, row.citationId)) continue;
    const record = { first_seen: today(), title: row.title };
    const entries = parseBibEntries(texts.get(BIB_FILE));
    const match = findByTitle(entries, row.title);
    if (match) {
      seen[row.citationId] = { ...record, status: "already-in-bib", bibkey: match.key };
      report.recorded += 1;
      continue;
    }
    const details = await readDetails(scholarDetailUrl(row.citationId), parseScholarDetail);
    if (!details.Authors) {
      report.needsEntry(SCHOLAR, row.title, "details page could not be read");
      continue;
    }
    const [key, entry] = scholarBibEntry(row, details, entries);
    texts.set(BIB_FILE, appendBibEntry(texts.get(BIB_FILE), entry));
    seen[row.citationId] = { ...record, status: "added-to-bib", bibkey: key };
    report.added.push(`Publication \`${key}\` from Google Scholar: ${row.title} (${row.venue || "no venue"})`);
  }
}

// ======================================================
// OpenAlex and HAL, when Google Scholar cannot be read
// ======================================================

function openBibEntry(paper, name, entries) {
  const key = newBibKey(paper.authors, paper.year, paper.title, entries);
  const venueField = { article: "journal", inproceedings: "booktitle" }[paper.entryType] ?? "howpublished";
  const fields = {
    author: bibAuthors(paper.authors), title: paper.title, [venueField]: paper.venue, year: paper.year,
    doi: paper.doi, url: paper.doi ? "" : paper.url, source: paper.source,
    keywords: paper.entryType === "inproceedings" ? conferenceRank(paper.venue) : "",
  };
  return [key, renderBibEntry(paper.entryType, key, fields, `${name} (${paper.sourceId})`)];
}

export function importOpenPapers(name, papers, state, texts, report) {
  const seen = state[name.toLowerCase()] ??= {};
  for (const paper of papers) {
    if (Object.hasOwn(seen, paper.sourceId)) continue;
    const record = { first_seen: today(), title: paper.title };
    const entries = parseBibEntries(texts.get(BIB_FILE));
    const match = findByTitle(entries, paper.title);
    if (match) {
      seen[paper.sourceId] = { ...record, status: "already-in-bib", bibkey: match.key };
      report.recorded += 1;
      continue;
    }
    if (!paper.year) {
      report.needsEntry(name, paper.title, "no year");
      continue;
    }
    const [key, entry] = openBibEntry(paper, name, entries);
    texts.set(BIB_FILE, appendBibEntry(texts.get(BIB_FILE), entry));
    seen[paper.sourceId] = { ...record, status: "added-to-bib", bibkey: key };
    report.added.push(`Publication \`${key}\` from ${name}: ${paper.title} (${paper.venue || "no venue"})`);
  }
}

const OPEN_SOURCES = [["OpenAlex", openalexPapers], ["HAL", halPapers]];

export async function syncOpenSources(state, texts, report, sources = OPEN_SOURCES) {
  for (const [name, readPapers] of sources) {
    let papers;
    try {
      papers = await readPapers();
    } catch (error) {
      if (!(error instanceof OpenSourceUnavailable)) throw error;
      report.warnings.push(`${name} was not checked this time: ${error.message}`);
      continue;
    }
    importOpenPapers(name, papers, state, texts, report);
    report.checked.push(name);
  }
}

// ======================================================
// Entry point
// ======================================================

/** Keep the incomplete items in the ledger. A source that could not be read keeps its earlier ones. */
export function rememberMissing(state, report) {
  const pending = { ...state.pending };
  for (const name of report.checked) {
    const items = report.missing.filter(({ source }) => source === name).map(({ title, note }) => ({ title, note }));
    if (items.length) pending[name] = items;
    else delete pending[name];
  }
  if (Object.keys(pending).length) state.pending = pending;
  else delete state.pending;
}

export async function syncUpdates({
  dryRun = false, reportFile, skipScholar = false, skipResearchr = false, openSources = false,
} = {}) {
  const state = loadState();
  const texts = new Map([BIB_FILE, SITE_MD, CV_MD].map((file) => [file, read(file)]));
  const original = new Map(texts);
  const report = new Report();

  // researchr first: it knows the conference and track, so its entries are the better ones.
  const sources = [
    ...(skipResearchr ? [] : [[RESEARCHR, syncResearchr]]),
    ...(skipScholar ? [] : [[SCHOLAR, syncScholar]]),
  ];
  for (const [name, sync] of sources) {
    try {
      await sync(state, texts, report);
      report.checked.push(name);
    } catch (error) {
      if (!(error instanceof SourceUnavailable)) throw error;
      report.warnings.push(`${name} was not checked this time: ${error.message}`);
      if (sync === syncScholar) openSources = true;
    }
  }
  if (openSources) await syncOpenSources(state, texts, report);

  rememberMissing(state, report);

  const summary = report.markdown();
  process.stdout.write(summary);
  for (const warning of report.warnings) console.log(`::warning::${warning}`);
  if (reportFile) writeFileSync(reportFile, summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Publication and service sync\n\n${summary}`);
  }
  if (dryRun) {
    console.log("Dry run: nothing was written.");
    return;
  }
  for (const [file, text] of texts) {
    if (text !== original.get(file)) writeFileSync(file, text);
  }
  saveState(state);
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      "dry-run": { type: "boolean" }, report: { type: "string" }, "skip-scholar": { type: "boolean" },
      "skip-researchr": { type: "boolean" },
      // Read OpenAlex and HAL even if Google Scholar answers.
      "open-sources": { type: "boolean" },
    },
  });
  await syncUpdates({
    dryRun: values["dry-run"], reportFile: values.report, skipScholar: values["skip-scholar"],
    skipResearchr: values["skip-researchr"], openSources: values["open-sources"],
  });
}
