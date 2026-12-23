// Generate an evidence-based graph from the same bibliography as the publication list.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { linkTarget, parseBibEntries } from "./publications.mjs";
import { DOCS, RESOURCES, isMain, read, stripAccents } from "./util.mjs";

const identity = (value) => stripAccents(value).toLowerCase().split(/\s+/).filter(Boolean).join(" ");
const authorNames = (entry) => (entry.author ?? "").split(/\s+and\s+/).map((name) => name.trim()).filter(Boolean);

// Bibliography keywords encode venue rankings (A, C, Q2), not research topics.
// Only attach these topics when their terms actually occur in a paper's title.
const TOPICS = [
  ["completion", "Code completion", "Complétion de code", /\bcode completion\b/i],
  ["pharo", "Pharo", "Pharo", /\bpharo\b/i],
  ["llm", "Large language models", "Grands modèles de langage", /\b(?:llms?|large language models?)\b/i],
  ["ux", "User experience", "Expérience utilisateur", /\b(?:ux|user experience)\b/i],
  ["context", "Repository context", "Contexte du dépôt", /\b(?:repository|package|scoping)\b/i],
];

export function makePublicationGraph(entries) {
  const nodes = new Map();
  const edges = [];
  const surnames = new Map();
  const names = new Map();
  const addNode = (node) => {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
    return node.id;
  };

  for (const name of entries.flatMap(authorNames)) {
    const key = identity(name);
    if (!names.has(key)) names.set(key, name);
    if (name.includes(",")) {
      const surname = identity(name.split(",")[0]);
      surnames.set(surname, (surnames.get(surname) ?? new Set()).add(key));
    }
  }

  const authorNode = (raw) => {
    let key = identity(raw);
    // Expand a surname-only entry only when the bibliography is unambiguous.
    if (!raw.includes(",") && surnames.get(key)?.size === 1) [key] = surnames.get(key);
    const [, last, first] = /^([^,]*)(?:,(.*))?$/s.exec(names.get(key));
    const label = first === undefined ? last.trim() : `${first.trim()} ${last.trim()}`;
    return addNode({ id: `author:${key}`, type: "author", label });
  };

  for (const entry of entries) {
    const paperId = `paper:${entry.key}`;
    const target = linkTarget(entry.doi || entry.url || "");
    nodes.set(paperId, {
      id: paperId, type: "paper", label: entry.title ?? "", year: entry.year ?? "",
      url: /^https?:\/\//.test(target) ? target : "",
    });
    for (const authorId of [...new Set(authorNames(entry).map(authorNode))].sort()) {
      edges.push({ source: paperId, target: authorId, relation: "authored_by" });
    }
    const venue = entry.journal || entry.booktitle;
    if (venue) {
      const venueId = addNode({ id: `venue:${identity(venue)}`, type: "venue", label: venue });
      edges.push({ source: paperId, target: venueId, relation: "published_in" });
    }
    for (const [key, en, fr, pattern] of TOPICS) {
      if (pattern.test(entry.title ?? "")) {
        const topicId = addNode({ id: `topic:${key}`, type: "topic", label: en, label_fr: fr });
        edges.push({ source: paperId, target: topicId, relation: "about" });
      }
    }
  }
  return { nodes: [...nodes.values()], edges };
}

export function writePublicationGraph(bibPath, output) {
  writeFileSync(output, JSON.stringify(makePublicationGraph(parseBibEntries(read(bibPath)))));
}

if (isMain(import.meta.url)) {
  writePublicationGraph(path.join(RESOURCES, "publications.bib"), path.join(DOCS, "publication-graph.json"));
}
