// The whole build, in order (`npm run build`).
//
// SKIP_SYNC=1 skips the check for new papers and roles; VERBOSE=1 shows the output of every task.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { ROOT } from "./util.mjs";

const verbose = process.env.VERBOSE === "1";

/** Run a Node command. Unless `show` is set, its output appears only when it fails. */
function run(args, show = verbose) {
  const { status, error, stdout, stderr } = spawnSync(process.execPath, args, {
    cwd: ROOT, encoding: "utf8", stdio: show ? "inherit" : "pipe", maxBuffer: 256 * 1024 * 1024,
  });
  if (error) throw error;
  if (status === 0) return;
  console.error(`Command failed: node ${args.join(" ")}`);
  if (!show) console.error(stdout + stderr);
  process.exit(status ?? 1);
}

const script = (name) => path.join("build", name);
const translation = (input, output, target) =>
  [script("translate-markdown.mjs"), "--input", input, "--output", output, "--target", target, "--quiet"];

// The first and the news tasks print their report (what was added, what needs attention), so they always show it.
const tasks = [
  ["Check Google Scholar and conf.researchr.org for new items",
    [[script("sync-updates.mjs")], [script("research-metrics.mjs")]], true],
  ["Translate CV into French", [translation("sources/cv.md", "sources/cv-fr.md", "fr")]],
  ["Translate CV into Arabic", [translation("sources/cv.md", "sources/cv-ar.md", "ar")]],
  ["Build CV PDFs: cv-full/ and cv-short/, English, French and Arabic", [[script("build-cv.mjs")]]],
  ["Translate site: sources/site.md -> sources/site-fr.md", [translation("sources/site.md", "sources/site-fr.md", "fr")]],
  ["Translate blog posts: sources/blog/*.md -> sources/blog-fr/*.md", [[script("translate-blog.mjs"), "--quiet"]]],
  ["Add new items to website news: sources/news.md and sources/news-fr.md", [[script("generate-news.mjs")]], true],
  ["Build website HTML, section pages, short CV and blog pages under docs/", [[script("build-site.mjs")]]],
];

console.log("Running the tests...");
run(["--test", "tests/*.test.mjs"]);

tasks.forEach(([title, commands, show], index) => {
  // The CI workflow runs the first task itself before calling this script.
  const skipped = index === 0 && process.env.SKIP_SYNC === "1";
  console.log(`==> Task ${index + 1}/${tasks.length}: ${title}${skipped ? " (skipped)" : ""}`);
  if (!skipped) for (const command of commands) run(command, show);
});
console.log("Pipeline completed successfully.");

// Content files only: the PDFs and HTML are rewritten on every run even when nothing changed.
const changed = spawnSync("git", ["status", "--short", "--", "sources", "resources"], { cwd: ROOT, encoding: "utf8" });
if (changed.status === 0) {
  console.log(changed.stdout.trim()
    ? `Content changed since the last commit (review, then commit and push):\n${changed.stdout.trimEnd()}`
    : "Nothing to change: the content is identical to the last commit.");
}
