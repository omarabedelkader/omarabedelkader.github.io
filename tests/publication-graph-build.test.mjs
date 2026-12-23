import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { makePublicationGraph } from "../build/publication-graph.mjs";
import { parseBibEntries } from "../build/publications.mjs";
import { RESOURCES, read } from "../build/util.mjs";

test("the real bibliography preserves papers and resolves a unique surname", () => {
  const entries = parseBibEntries(read(path.join(RESOURCES, "publications.bib")));
  const { nodes, edges } = makePublicationGraph(entries);
  assert.equal(nodes.filter((node) => node.type === "paper").length, entries.length);
  const names = nodes.filter((node) => node.type === "author").map((node) => node.label);
  assert.equal(names.filter((name) => name.includes("Zaitsev")).length, 1);
  assert.equal(names.filter((name) => /abedelkader/i.test(name)).length, 1);
  const ids = new Set(nodes.map((node) => node.id));
  assert.equal(ids.size, nodes.length);
  assert.ok(edges.every((edge) => ids.has(edge.source) && ids.has(edge.target)));
  assert.equal(new Set(edges.map((edge) => `${edge.source}\n${edge.target}`)).size, edges.length);
});

test("ambiguous surnames are not merged", () => {
  const { nodes } = makePublicationGraph([{ key: "a", author: "Smith, Alice and Smith, Bob and Smith", title: "Test" }]);
  assert.equal(nodes.filter((node) => node.type === "author").length, 3);
});

test("relationships are grounded and links are safe", () => {
  const { nodes, edges } = makePublicationGraph([{
    key: "a", title: "Code Completion in Pharo", author: "Doe, Jane", booktitle: "Conference",
    keywords: "q2, imaginary topic", url: "javascript:alert(1)",
  }]);
  assert.deepEqual(nodes.filter((node) => node.type === "topic").map((node) => node.label).sort(), ["Code completion", "Pharo"]);
  assert.equal(nodes[0].url, "");
  assert.deepEqual([...new Set(edges.map((edge) => edge.relation))].sort(), ["about", "authored_by", "published_in"]);
  assert.deepEqual(makePublicationGraph([]), { nodes: [], edges: [] });
});
