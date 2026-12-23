import { test } from "node:test";
import assert from "node:assert/strict";
import { attentionList, updateIssue } from "../build/attention.mjs";
import { conferenceRank } from "../build/conference-ranks.mjs";
import { publicationRank } from "../build/publications.mjs";
import { Report, rememberMissing } from "../build/sync-updates.mjs";

test("ranks are filled in for a main research track only", () => {
  for (const [conference, track, expected] of [
    ["ICSE", "Research Track", "a*"], ["ICSME", "ICSME 2026 Research Papers Track", "a"], ["MSR", "Technical Papers", "a"],
    ["ICSE", "Demonstrations", ""], ["MSR", "Data and Tool Showcase Track", ""], ["ICSE", "", ""],
    ["ICSE", "New Ideas and Emerging Research Results", ""], ["IWST", "Research Papers", ""],
    ["2026 IEEE International Conference on Software Maintenance and Evolution (ICSME)", undefined, "a"],
    ["Proceedings of the 48th IEEE/ACM International Conference on Software Engineering", undefined, "a*"],
    ["International Conference on Software Engineering and Knowledge Engineering", undefined, ""],
    ["Proceedings of the 48th International Conference on Software Engineering: Companion Proceedings", undefined, ""],
    ["International Workshop on Technical Debt", undefined, ""], ["", undefined, ""],
  ]) assert.equal(conferenceRank(conference, track), expected, `${conference} / ${track}`);
  assert.equal(publicationRank({ keywords: "a*" }), "a*");
});

const conference = { key: "a", title: "A paper", booktitle: "Some Conference", keywords: "" };

test("the list holds unranked papers and missing ones, until they are filled in", () => {
  const state = { pending: { "conf.researchr.org": [{ title: "Lost paper by @someone", note: "no link" }] } };
  const list = attentionList([conference], state);
  assert.match(list, /`A paper` \(entry `a`/);
  assert.match(list, /`Lost paper by @someone` \(conf\.researchr\.org: no link\)/);
  assert.equal(attentionList([{ ...conference, keywords: "c" }, { title: "Lost paper by someone", keywords: "q1", journal: "J" }], state), "");
  assert.equal(attentionList([{ ...conference, keywords: "unranked" }, { key: "b", title: "Preprint" }], {}), "");
});

test("a source that was not read keeps its earlier items", () => {
  const item = { title: "T", note: "n" };
  const state = { pending: { "Google Scholar": [item], HAL: [item] } };
  const report = new Report();
  report.checked.push("HAL", "OpenAlex");
  report.needsEntry("OpenAlex", "U", "no year");
  rememberMissing(state, report);
  assert.deepEqual(state.pending, { "Google Scholar": [item], OpenAlex: [{ title: "U", note: "no year" }] });
  assert.deepEqual(report.pending, ["OpenAlex: U (no year)"]);
});

test("one issue is opened, updated and closed; one closed by hand stays closed", () => {
  const actions = (list, issues) => {
    const calls = [];
    updateIssue(list, (...args) => {
      if (args[0] === "issue" && args[1] === "list") return JSON.stringify(issues);
      if (args[0] === "issue") calls.push(args[1]);
      return "";
    });
    return calls;
  };
  const issue = (state, body) => ({ number: 1, state, body });
  assert.deepEqual(actions("x", []), ["create"]);
  assert.deepEqual(actions("x", [issue("OPEN", "x\r\n")]), []);
  assert.deepEqual(actions("y", [issue("OPEN", "x")]), ["edit", "comment"]);
  assert.deepEqual(actions("", [issue("OPEN", "x")]), ["close"]);
  assert.deepEqual(actions("", []), []);
  assert.deepEqual(actions("x", [issue("CLOSED", "x")]), []);
  assert.deepEqual(actions("y", [issue("CLOSED", "x")]), ["create"]);
});
