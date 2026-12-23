import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { searchRecords, writeSearchIndexes } from "../build/search-index.mjs";
import { readJson } from "../build/util.mjs";
import { temporaryFolder } from "./helpers.mjs";

test("sections, links and excluded page furniture", () => {
  const records = searchRecords(`<main data-section-pages='["./", "teaching.html"]'>
    <header>Ignore navigation</header><p>Ignore preamble</p>
    <h2 id="apropos">À propos</h2><h3 id="bio">Biographie</h3><p>IA &amp; logiciels</p>
    <h2 id="enseignement">Enseignement</h2><p>Cours à Lille</p><script>ignore()</script></main>`,
  "fr/index.html", "Omar", true);
  assert.deepEqual(records.map((r) => r.url), ["fr/index.html#bio", "fr/teaching.html#enseignement"]);
  assert.deepEqual(records.map((r) => r.section), [0, 1]);
  assert.doesNotMatch(JSON.stringify(records), /Ignore|ignore\(\)/);
  assert.ok(records[0].text.includes("IA & logiciels"));
});

test("long passages preserve their tail and overlap", () => {
  const words = Array.from({ length: 200 }, (_, index) => `word${index}`).join(" ");
  const records = searchRecords(`<main><p>${words}</p></main>`, "blog/001/index.html", "A post");
  assert.equal(records.length, 3);
  assert.ok(records.at(-1).text.includes("word199"));
  assert.ok(records[0].text.includes("word65"));
  assert.ok(records[1].text.includes("word65"));
});

test("blog title, language and content invalidation", (t) => {
  const docs = temporaryFolder(t);
  const post = path.join(docs, "blog/001/index.html");
  mkdirSync(path.dirname(post), { recursive: true });
  const build = (topic) => {
    writeFileSync(post, `<main><header><h1>Models &amp; tools</h1></header><p>${topic} in Pharo</p></main>`);
    writeSearchIndexes(docs);
    return readJson(path.join(docs, "search-index-en.json"));
  };
  const first = build("Training");
  assert.equal(first.documents[0].title, "Models & tools");
  assert.equal(first.documents[0].section, null);
  assert.deepEqual(readJson(path.join(docs, "search-index-fr.json")).documents, []);
  assert.deepEqual(build("Training"), first);
  assert.notEqual(build("Inference").version, first.version);
});
