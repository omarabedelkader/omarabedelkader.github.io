import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  OpenSourceUnavailable, openalexAuthor, openalexPapers, parseHal, parseOpenalex, parseOpenalexMetrics,
} from "../build/open-sources.mjs";
import { parseBibEntries } from "../build/publications.mjs";
import { saveBackupMetrics } from "../build/research-metrics.mjs";
import { BIB_FILE, Report, importOpenPapers, syncOpenSources } from "../build/sync-updates.mjs";
import { isoDate, today } from "../build/util.mjs";
import { daysAgo, override, temporaryFolder } from "./helpers.mjs";

const work = (changes = {}) => ({
  id: "https://openalex.org/W1", title: "A New Paper", type: "article", publication_year: 2026,
  doi: "https://doi.org/10.1000/x",
  authorships: [{ author: { display_name: "Omar AbedelKader" } }, { author: { display_name: "Ada Lovelace" } }],
  primary_location: { raw_type: "journal-article", source: { type: "journal", display_name: "Some Journal" } },
  ...changes,
});

function sync(papers, bib = "", state = {}) {
  const texts = new Map([[BIB_FILE, bib]]);
  const report = new Report();
  importOpenPapers("OpenAlex", papers, state, texts, report);
  return { bib: texts.get(BIB_FILE), report, state };
}

test("OpenAlex: keeps papers only", () => {
  const proceedings = { raw_type: "ConferenceProceeding", source: { type: "repository" } };
  const papers = parseOpenalex({ results: [
    work({ type: "dataset" }), work({ type: "supplementary-materials" }), work({ is_retracted: true }),
    work({ title: null }), work({ type: "conference-paper", primary_location: proceedings }),
    work({ authorships: [{ author: { display_name: "Someone Else" } }] }), work(),
  ] });
  assert.deepEqual(papers.map((p) => [p.title, p.entryType, p.doi]), [["A New Paper", "article", "10.1000/x"]]);
});

test("OpenAlex: author names are cleaned", () => {
  for (const [raw, expected] of Object.entries({
    "ABEDELKADER, Omar": "Omar Abedelkader",
    "Ste\u0301phane Ducasse": "Stéphane Ducasse",
    "Ada Lovelace": "Ada Lovelace",
  })) assert.equal(openalexAuthor({ raw_author_name: raw }), expected);
});

test("OpenAlex: a repository is not a venue", () => {
  const arxiv = { raw_type: "text", source: { type: "repository", display_name: "arXiv" } };
  const [paper] = parseOpenalex({ results: [
    work({ type: "preprint", doi: "https://doi.org/10.48550/arxiv.2601.1", primary_location: arxiv })] });
  assert.deepEqual([paper.entryType, paper.doi], ["misc", "10.48550/arXiv.2601.1"]);
});

test("OpenAlex: the key never reaches the error message", async (t) => {
  override(t, process.env, { OPENALEX_API_KEY: "secret-key" });
  t.after(() => { if (process.env.OPENALEX_API_KEY === "secret-key") delete process.env.OPENALEX_API_KEY; });
  const get = t.mock.method(globalThis, "fetch", async () => new Response("", { status: 403 }));
  await assert.rejects(openalexPapers(), (error) =>
    error instanceof OpenSourceUnavailable && !error.message.includes("secret-key"));
  assert.equal(new URL(get.mock.calls[0].arguments[0]).searchParams.get("api_key"), "secret-key");
});

test("HAL: reads papers and skips other documents", () => {
  const paper = {
    halId_s: "hal-1", title_s: ["T"], docType_s: "COMM", conferenceTitle_s: "ICSE", producedDateY_i: 2026,
    authFullName_s: ["Omar Abedelkader"],
  };
  const found = parseHal({ response: { docs: [paper, { ...paper, docType_s: "SOFTWARE" }] } });
  assert.deepEqual(found.map((p) => [p.sourceId, p.entryType, p.venue]), [["hal-1", "inproceedings", "ICSE"]]);
});

const papers = parseOpenalex({ results: [work()] });

test("import: a new paper is added once", () => {
  const { bib, report, state } = sync(papers);
  assert.deepEqual(parseBibEntries(bib).map((entry) => entry.title), ["A New Paper"]);
  assert.ok(bib.includes("AbedelKader, Omar and Lovelace, Ada"));
  assert.equal(report.added.length, 1);
  const again = sync(papers, bib, state);
  assert.deepEqual([again.bib, again.report.added], [bib, []]);
});

test("import: a known title is not duplicated", () => {
  const known = "@article{mine,\n  title = {A new paper},\n  year = {2026}\n}\n";
  const { bib, state } = sync(papers, known);
  assert.equal(bib, known);
  assert.equal(state.openalex.W1.bibkey, "mine");
});

test("import: one source down does not stop the other", async () => {
  const report = new Report();
  await syncOpenSources({}, new Map([[BIB_FILE, ""]]), report, [
    ["OpenAlex", async () => { throw new OpenSourceUnavailable("OpenAlex: HTTP 429"); }], ["HAL", async () => []],
  ]);
  assert.deepEqual([report.checked, report.warnings.length], [["HAL"], 1]);
});

const OPENALEX = { source: "https://openalex.org/A1", source_name: "OpenAlex", citations: 7, h_index: 2, i10_index: 0 };

async function backup(t, saved) {
  const file = path.join(temporaryFolder(t), "metrics.json");
  writeFileSync(file, JSON.stringify(saved));
  const result = await saveBackupMetrics(file, async () => ({ ...OPENALEX }));
  return [result, JSON.parse(readFileSync(file, "utf8"))];
}

test("backup metrics: recent Scholar figures are kept", async (t) => {
  const saved = { citations: 6, checked_on: isoDate(daysAgo(30)) };
  assert.deepEqual(await backup(t, saved), [null, saved]);
});

test("backup metrics: old Scholar figures are replaced under the OpenAlex name", async (t) => {
  const [, written] = await backup(t, { citations: 6, checked_on: isoDate(daysAgo(31)) });
  assert.deepEqual(written, { ...OPENALEX, checked_on: today() });
});

test("backup metrics: unchanged figures do not get a new date every run", async (t) => {
  const saved = { ...OPENALEX, checked_on: isoDate(daysAgo(6)) };
  assert.deepEqual((await backup(t, saved))[1], saved);
  assert.equal((await backup(t, { ...saved, checked_on: isoDate(daysAgo(7)) }))[1].checked_on, today());
});

test("backup metrics: an incomplete answer is refused", () => {
  assert.throws(() => parseOpenalexMetrics({ id: "x", cited_by_count: 3 }), OpenSourceUnavailable);
});
