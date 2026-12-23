// Open publication databases, used when Google Scholar refuses the request.
//
// OpenAlex and HAL both have a public API. Papers are looked up by ORCID (and by
// HAL identifier), never by name, so a namesake's paper is not picked up.
//
// OpenAlex works without a key on a small daily budget shared by everyone on the
// same network address. Set OPENALEX_API_KEY to use a personal free key instead.
import { isObject } from "./sync-state.mjs";
import { sleep } from "./util.mjs";

const ORCID = "0009-0005-1339-5683";
const HAL_ID = "omarabedelkader";
const OWNER_SURNAME = "abedelkader";

const OPENALEX_API = "https://api.openalex.org";
const HAL_API = "https://api.archives-ouvertes.fr/search/";
const RETRY_PAUSE_SECONDS = 3;

// Everything else (datasets, supplementary material, posters, software...) is not a paper.
const OPENALEX_PAPER_TYPES = new Set(["article", "conference-paper", "preprint", "review", "book", "book-chapter"]);
// A whole proceedings volume is filed under all its authors: it is not one of their papers.
const OPENALEX_SKIPPED_RAW_TYPES = new Set(["dataset", "conferenceproceeding", "proceedings", "software"]);
const HAL_CONFERENCE_TYPES = new Set(["COMM"]);
const HAL_PAPER_TYPES = new Set(["ART", "COMM", "COUV", "OUV", "OTHER", "UNDEFINED", "PREPRINT"]);

/** The API could not be read, or its answer does not have the expected form. */
export class OpenSourceUnavailable extends Error {}

/** GET a JSON object. Errors never quote the URL: it can hold the API key, and CI logs are public. */
async function fetchJson(url, params, name) {
  let problem = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt) await sleep(RETRY_PAUSE_SECONDS * attempt);
    let response;
    try {
      response = await fetch(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      problem = error.cause?.code ?? error.name;
      continue;
    }
    if (response.status === 200) {
      try {
        const data = await response.json();
        if (isObject(data)) return data;
        problem = "unexpected answer";
      } catch {
        problem = "the answer is not JSON";
      }
      continue;
    }
    problem = `HTTP ${response.status}`;
    if (response.status >= 400 && response.status < 500 && response.status !== 429) break;
  }
  throw new OpenSourceUnavailable(`${name}: ${problem}`);
}

function openalexJson(path, params) {
  const key = (process.env.OPENALEX_API_KEY ?? "").trim();
  return fetchJson(`${OPENALEX_API}/${path}`, { ...params, ...(key && { api_key: key }) }, "OpenAlex");
}

const cleanDoi = (value) => (value ?? "")
  .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").replace(/^10\.48550\/arxiv\./i, "10.48550/arXiv.");

/** Name as printed on the paper, as "First Last": OpenAlex's own author names have broken accents. */
export function openalexAuthor(item) {
  let name = item.raw_author_name || item.author?.display_name || "";
  const parts = name.split(",");
  if (parts.length === 2) name = `${parts[1].trim()} ${parts[0].trim()}`;
  const words = name.split(/\s+/).filter(Boolean).map((word) => {
    const shouted = word.length > 3 && word === word.toUpperCase() && word !== word.toLowerCase();
    return shouted ? word[0] + word.slice(1).toLowerCase() : word;
  });
  return words.join(" ").normalize("NFC");
}

const writtenByOwner = (authors) => authors.some((author) => author.toLowerCase().includes(OWNER_SURNAME));

// A paper is { sourceId, title, year, authors, entryType, venue, doi, url, source }.

export function parseOpenalex(data) {
  if (!Array.isArray(data.results)) throw new OpenSourceUnavailable("OpenAlex: no list of works in the answer");
  const papers = [];
  for (const work of data.results) {
    const location = work.primary_location ?? {};
    const venue = location.source ?? {};
    const rawType = (location.raw_type ?? "").replace(/[- ]/g, "").toLowerCase();
    const authors = (work.authorships ?? []).map(openalexAuthor).filter(Boolean);
    const doi = cleanDoi(work.doi);
    if (!OPENALEX_PAPER_TYPES.has(work.type) || OPENALEX_SKIPPED_RAW_TYPES.has(rawType)
      || work.is_retracted || work.is_paratext || !work.title || !work.id || !writtenByOwner(authors)) continue;

    // A repository (arXiv, Zenodo, HAL) says where the file is, not where the paper was published.
    const published = ["journal", "conference", "book series"].includes(venue.type);
    let entryType = "misc";
    if (published) entryType = venue.type === "journal" ? "article" : "inproceedings";
    papers.push({
      sourceId: work.id.split("/").at(-1),
      title: work.title,
      year: String(work.publication_year || ""),
      authors,
      entryType,
      // OpenAlex can name any repository that holds a copy of an arXiv paper.
      venue: doi.includes("/arXiv.") && !published ? "arXiv" : venue.display_name || "",
      doi,
      url: location.landing_page_url || work.id,
      source: work.id,
    });
  }
  return papers;
}

export function parseHal(data) {
  const documents = data.response?.docs;
  if (!Array.isArray(documents)) throw new OpenSourceUnavailable("HAL: no list of documents in the answer");
  const papers = [];
  for (const item of documents) {
    const authors = item.authFullName_s ?? [];
    const title = item.title_s?.[0];
    if (!HAL_PAPER_TYPES.has(item.docType_s) || !title || !item.halId_s || !writtenByOwner(authors)) continue;
    let [entryType, venue] = ["misc", "HAL"];
    if (item.journalTitle_s) {
      [entryType, venue] = ["article", item.journalTitle_s];
    } else if (item.conferenceTitle_s && HAL_CONFERENCE_TYPES.has(item.docType_s)) {
      [entryType, venue] = ["inproceedings", item.conferenceTitle_s];
    }
    const url = `https://hal.science/${item.halId_s}`;
    papers.push({
      sourceId: item.halId_s, title, year: String(item.producedDateY_i || ""), authors, entryType, venue,
      doi: cleanDoi(item.doiId_s), url, source: url,
    });
  }
  return papers;
}

export async function openalexPapers() {
  return parseOpenalex(await openalexJson(
    "works", { filter: `author.orcid:${ORCID}`, "per-page": "100", sort: "publication_date:desc" }));
}

export async function halPapers() {
  return parseHal(await fetchJson(HAL_API, {
    q: `authORCIDIdExt_s:${ORCID} OR authIdHal_s:${HAL_ID}`,
    fl: "halId_s,title_s,docType_s,producedDateY_i,doiId_s,authFullName_s,journalTitle_s,conferenceTitle_s",
    rows: "100",
    sort: "producedDate_tdate desc",
    wt: "json",
  }, "HAL"));
}

export function parseOpenalexMetrics(data) {
  const values = {
    citations: data.cited_by_count,
    h_index: data.summary_stats?.h_index,
    i10_index: data.summary_stats?.i10_index,
  };
  if (!data.id || !Object.values(values).every((value) => Number.isInteger(value) && value >= 0)) {
    throw new OpenSourceUnavailable("OpenAlex: incomplete author metrics");
  }
  return { source: data.id, source_name: "OpenAlex", ...values };
}

export async function openalexMetrics() {
  return parseOpenalexMetrics(
    await openalexJson(`authors/orcid:${ORCID}`, { select: "id,cited_by_count,summary_stats" }));
}
