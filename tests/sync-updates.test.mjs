import { test } from "node:test";
import assert from "node:assert/strict";
import { insertYearBullet, sameTitle, serviceDescription } from "../build/sync-updates.mjs";

test("wording of researchr roles", () => {
  for (const [text, expected] of Object.entries({
    "Committee Member in Program Committee within the Research Papers-track": "PC Member",
    "Committee Member in Technical Papers - Junior Program Committee within the Junior PC-track": "Junior PC Member",
    "Junior PC Member in Junior Program Committee within the Junior Program Committee-track": "Junior PC Member",
    "Committee Member in Artifact Evaluation Committee Members within the Artifact Track-track":
      "Committee Member in Artifact Track",
  })) assert.equal(serviceDescription({ year: 2027, conference: "ISSTA", kind: "", href: "", text }), expected, text);
});

test("a bullet goes under its year, and a new year keeps the newest-first order", () => {
  const text = "## Services\n\n### 2026\n- a\n\n### 2024\n- b\n\n---\n\n## Next\n";
  const insert = (year) => insertYearBullet(text, ["services"], year, "- new");
  assert.ok(insert(2026).includes("### 2026\n- new\n- a"));
  assert.ok(insert(2025).includes("- a\n\n### 2025\n- new\n\n### 2024"));
  assert.ok(insert(2023).includes("- b\n\n### 2023\n- new\n\n---"));
});

test("titles match despite punctuation and small edits, not when they differ", () => {
  assert.ok(sameTitle("Package-Aware Code Completion: Pharo", "package aware code completion pharo"));
  assert.ok(sameTitle("Evaluating scoping strategies for completion", "Evaluating scoping strategy for completion"));
  assert.ok(!sameTitle("Code completion in Pharo", "Teaching large language models"));
});
