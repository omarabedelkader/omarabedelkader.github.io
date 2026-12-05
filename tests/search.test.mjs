import { test } from "node:test";
import assert from "node:assert/strict";
import { rankDocuments, normalize, dot } from "../templates/search-core.mjs";

const docs = [
  { title: "Teaching", text: "University courses in software engineering", url: "teaching.html" },
  { title: "Publications", text: "Large language models for code completion", url: "publications.html" },
  { title: "Enseignement", text: "Étudiants encadrés à l’université", url: "fr/teaching.html" },
];

test("keyword search handles accents, reordered terms and natural questions", () => {
  assert.equal(normalize("Étudiants"), "etudiants");
  assert.equal(rankDocuments(docs, "etudiants encadres")[0].url, "fr/teaching.html");
  assert.equal(rankDocuments(docs, "What software courses do you teach?")[0].url, "teaching.html");
  assert.equal(rankDocuments(docs, "completion code")[0].url, "publications.html");
  assert.deepEqual(rankDocuments(docs, "zzzzunrelated"), []);
  assert.deepEqual(rankDocuments(docs, ""), []);
});

test("semantic results can match without shared keywords and suppress weak matches", () => {
  assert.equal(rankDocuments(docs, "helping programmers write programs", [0.2, 0.75, 0.1])[0].url, "publications.html");
  assert.equal(rankDocuments(docs, "unrelated", [0.1, 0.2, 0.1]).length, 0);
  assert.equal(dot([0.6, 0.8], [0.6, 0.8]), 1);
});

test("exact matches stay strong and duplicate destinations collapse", () => {
  const matches = rankDocuments([...docs, { ...docs[0], text: "Additional courses" }], "Teaching", [0.9, 0.7, 0.2, 0.6]);
  assert.equal(matches[0].url, "teaching.html");
  assert.equal(matches.filter(doc => doc.url === "teaching.html").length, 1);
});
