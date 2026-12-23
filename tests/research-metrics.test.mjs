import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseMetrics, saveMetrics } from "../build/research-metrics.mjs";
import { temporaryFolder } from "./helpers.mjs";

test("uses the all-time column and preserves zero", () => {
  const html = `<table id="gsc_rsb_st"><tr><td><a>Citations</a></td><td>1,234</td><td>10</td></tr>
    <tr><td>h-index</td><td>12</td><td>2</td></tr>
    <tr><td>i10-index</td><td>0</td><td>0</td></tr></table>`;
  assert.deepEqual(parseMetrics(html), { citations: 1234, h_index: 12, i10_index: 0 });
});

test("a blocked or incomplete response cannot replace saved values", (t) => {
  const file = path.join(temporaryFolder(t), "metrics.json");
  writeFileSync(file, '{"h_index": 2}');
  for (const html of [
    "<html>CAPTCHA</html>", '<table id="gsc_rsb_st"><tr><td>Citations</td><td>6</td></tr></table>',
  ]) {
    assert.throws(() => saveMetrics(html, file));
    assert.equal(readFileSync(file, "utf8"), '{"h_index": 2}');
  }
});
