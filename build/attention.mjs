// List what the automation could not complete by itself: papers without enough
// data to import, and papers without a rank.
//
// `--issue` (used by the GitHub workflow) keeps one GitHub issue up to date with
// the list. It is closed when nothing is left, and an issue closed by hand
// stays closed until the list changes.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { parseArgs } from "node:util";
import { parseBibEntries, publicationGroup, publicationRank } from "./publications.mjs";
import { loadState } from "./sync-state.mjs";
import { sameTitle } from "./sync-updates.mjs";
import { RESOURCES, isMain, read } from "./util.mjs";

const LABEL = "needs-details";
const TITLE = "New items need details";

// As code, a title found on the web cannot mention anyone or add a link.
const code = (text) => `\`${text.replaceAll("`", "'").replace(/\s+/g, " ")}\``;

/** The Markdown list, or "" when there is nothing to do. */
export function attentionList(entries, state) {
  const missing = Object.entries(state.pending ?? {}).flatMap(([source, items]) =>
    items.filter(({ title }) => !entries.some((entry) => sameTitle(entry.title, title)))
      .map(({ title, note }) => `- ${code(title)} (${source}: ${note})`));
  // `keywords = {unranked}` says that a paper has no rank on purpose. Preprints never have one.
  const unranked = entries.filter((entry) => publicationGroup(entry) !== "other" && publicationRank(entry) === "unranked"
    && !/\bunranked\b/i.test(`${entry.rank ?? ""} ${entry.keywords ?? ""}`))
    .map((entry) => `- ${code(entry.title)} (entry \`${entry.key}\`, ${code(entry.journal || entry.booktitle || "no venue")})`);

  const parts = [];
  if (missing.length) {
    parts.push("### Papers to add by hand\n\nThere was not enough data to import them. "
      + `Add an entry to \`resources/publications.bib\`:\n\n${missing.join("\n")}`);
  }
  if (unranked.length) {
    parts.push("### Papers without a rank\n\nIn `resources/publications.bib`, set `keywords` to `a*`, `a`, `b` or `c` "
      + "(conference), `q1` to `q4` (journal), or `unranked` if there is none:\n\n" + unranked.join("\n"));
  }
  return parts.join("\n\n");
}

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

export function updateIssue(list, run = gh) {
  run("label", "create", LABEL, "--force", "--color", "fbca04", "--description", "The automatic update needs your input");
  const issues = JSON.parse(run("issue", "list", "--label", LABEL, "--state", "all", "--limit", "50", "--json", "number,state,body"));
  const open = issues.find((issue) => issue.state === "OPEN");
  const same = (issue) => issue.body.replaceAll("\r\n", "\n").trim() === list;
  if (!list) {
    if (open) run("issue", "close", String(open.number), "--comment", "Everything is filled in. Thank you!");
  } else if (open) {
    if (same(open)) return;
    run("issue", "edit", String(open.number), "--body", list);
    run("issue", "comment", String(open.number), "--body", "The list above has changed.");
  } else if (!issues.length || !same(issues[0])) {
    const owner = process.env.GITHUB_REPOSITORY_OWNER;
    run("issue", "create", "--title", TITLE, "--label", LABEL, "--body", list, ...(owner ? ["--assignee", owner] : []));
  }
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { issue: { type: "boolean" } } });
  const list = attentionList(parseBibEntries(read(path.join(RESOURCES, "publications.bib"))), loadState());
  console.log(list || "Nothing needs your attention.");
  if (values.issue) updateIssue(list);
}
