import { test } from "node:test";
import assert from "node:assert/strict";
import { filterGraph, layoutGraph, projectPoint } from "../templates/publication-graph.mjs";

const graph = {
  nodes: [
    { id: "a", type: "paper", label: "First paper", year: "2025" },
    { id: "b", type: "paper", label: "Second paper", year: "2026" },
    { id: "c", type: "author", label: "Stéphane" },
    { id: "d", type: "topic", label: "Code completion", label_fr: "Complétion de code" },
  ],
  edges: [{ source: "a", target: "c" }, { source: "b", target: "d" }],
};

test("year, author and multilingual topic filters retain only linked entities", () => {
  assert.deepEqual(filterGraph(graph, { year: "2025" }).nodes.map(n => n.id), ["a", "c"]);
  assert.deepEqual(filterGraph(graph, { query: "stephane" }).nodes.map(n => n.id), ["a", "c"]);
  assert.deepEqual(filterGraph(graph, { query: "completion de code" }).nodes.map(n => n.id), ["b", "d"]);
  assert.equal(filterGraph(graph, { query: "nonexistent" }).nodes.length, 0);
  assert.equal(filterGraph(graph, { types: new Set(["paper"]) }).edges.length, 0);
  assert.equal(filterGraph(graph, { types: new Set(["paper"]) }).nodes.length, 2);
});

test("3D layout is finite, deterministic and bounded", () => {
  const layout = layoutGraph(graph);
  assert.deepEqual(layout, layoutGraph(graph));
  assert.ok([...layout.values()].every(p => p.every(Number.isFinite) && Math.hypot(...p) <= 195.00001));
  assert.ok([...layout.values()].some(p => Math.abs(p[2]) > 1));
  assert.equal(layoutGraph({ nodes: [], edges: [] }).size, 0);
});

test("camera rotation, perspective depth and zoom change projected positions", () => {
  const project = (point, yaw = 0, zoom = 1) => projectPoint(point, yaw, 0, zoom, 600, 490);
  assert.ok(project([50, 0, -100]).scale > project([50, 0, 100]).scale);
  assert.notEqual(project([50, 20, 100]).x, project([50, 20, 100], Math.PI / 2).x);
  assert.ok(project([50, 0, 0], 0, 2).x > project([50, 0, 0]).x);
});
