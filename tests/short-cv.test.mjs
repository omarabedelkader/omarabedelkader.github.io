// The one-page CV is generated from the full CV in both languages; no network required.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import {
  LABELS, UNRANKED_LABELS, ageLabel, files, monthSpan, publicationCounts, publicationSummary, serviceSummary, shorten,
  supervisionCounts, supervisionSummary,
} from "../build/short-cv.mjs";
import { SOURCES, read } from "../build/util.mjs";
import { count, override, temporaryFolder } from "./helpers.mjs";

const ENGLISH = read(path.join(SOURCES, "cv.md"));
const english = shorten(ENGLISH);
const french = shorten(read(path.join(SOURCES, "cv-fr.md")), { reference: ENGLISH, language: "fr" });
const rows = (text) => text.match(/^- \[[^\]]*\]\{\.cvdate\} /gm) ?? [];

test("both languages have the same rows", () => {
  assert.ok(rows(english).length > 10);
  assert.equal(rows(english).length, rows(french).length);
});

test("sections use the language of the CV", () => {
  for (const slug of ["key-figures", "education", "experience", "publications", "services", "students", "references"]) {
    assert.ok(english.includes(`## ${LABELS.en[slug]}`), slug);
    assert.ok(french.includes(`## ${LABELS.fr[slug]}`), slug);
  }
});

test("the short CV omits languages, talks and volunteering", () => {
  assert.match(english, /\d+ publications \(/);
  for (const [language, cv] of [["en", english], ["fr", french]]) {
    for (const slug of ["languages", "talks", "volunteering"]) assert.ok(!cv.includes(LABELS[language][slug]), slug);
  }
});

test("publications are a summary with the full-list link", () => {
  const publications = english.split("## Publications")[1].split("\n## ")[0];
  const counts = publicationCounts("en");
  assert.ok(publications.includes(`**${counts}.**`));
  assert.ok(publications.includes("(https://www.omarabedelkader.com/publications.html)"));
  assert.ok(!publications.includes("[DOI]"));
  assert.equal(rows(publications).length, 0);
  assert.equal(count(english, counts), 1);
});

test("the publication summary updates when the bibliography changes", (t) => {
  const bib = path.join(temporaryFolder(t), "publications.bib");
  writeFileSync(bib, `
@article{existing_paper,
  title = {An existing paper},
  year = {2026},
  keywords = {q2}
}
@article{new_paper,
  title = {A new paper},
  year = {2027},
  keywords = {q2}
}
@inproceedings{unranked_paper,
  title = {An unranked paper},
  year = {2027}
}
`);
  override(t, files, { bib });
  for (const [language, label] of [["en", "2 Q2 journals"], ["fr", "2 revues Q2"], ["ar", "2 مجلة Q2"]]) {
    const summary = publicationSummary(language).join("\n");
    for (const part of ["**3 ", label, `1 ${UNRANKED_LABELS[language]}`]) assert.ok(summary.includes(part), part);
  }
});

test("age uses the known day or month without printing the birth date", (t) => {
  const profile = path.join(temporaryFolder(t), "profile.json");
  override(t, files, { profile });
  const age = (year, month, day) => ageLabel("en", new Date(year, month - 1, day));
  writeFileSync(profile, '{"birth_year": 2001, "birth_month": 12, "birth_day": 15}');
  assert.equal(age(2026, 12, 14), "24 years old");
  assert.equal(age(2026, 12, 15), "25 years old");
  writeFileSync(profile, '{"birth_year": 2001, "birth_month": 12, "birth_day": null}');
  assert.equal(age(2026, 11, 30), "24 years old");
  assert.equal(age(2026, 12, 4), "25 years old");
  assert.equal(age(2027, 1, 1), "25 years old");
});

test("supervision counts only documented students", () => {
  assert.ok(english.includes("## Supervision\n\n1 bachelor internship student, 1 GSoC student."));
  assert.ok(french.includes("## Encadrement\n\n1 stagiaire de licence, 1 étudiant GSoC."));
  assert.ok(english.includes("2 students supervised"));
  assert.ok(!french.includes("12 autres"));
  assert.doesNotMatch(english, /Mehdi Elkolei|Srajal Dwivedi/);
});

test("supervision counts refresh from source entries", () => {
  const students = { students: [
    "### 2026", "- A, Bachelor Internship", "- B, Google Summer of Code Internship", "- C, Master Internship"] };
  assert.deepEqual(supervisionCounts(students), { bachelor_internship: 1, gsoc: 1, other_students: 1 });
  assert.ok(supervisionSummary(students, "en").includes("1 other student"));
  assert.equal(supervisionSummary({}, "en"), "");
});

test("month dates preserve precision in each language", () => {
  for (const value of ["Sept. 2026 - Dec. 2026", "Sept. 2026 - Déc. 2026", "09/2026-12/2026"]) {
    assert.equal(monthSpan(value), "09/2026-12/2026");
  }
  assert.equal(monthSpan("Juin 2023 - Août 2023"), "06/2023-08/2023");
  assert.equal(monthSpan("2025 - 2027"), "2025-2027");
  for (const span of ["09/2026-12/2026", "09/2026-06/2027", "09/2025-06/2027"]) {
    assert.ok(english.includes(`[${span}]{.cvdate}`), span);
  }
});

test("references omit supervisor relationships", () => {
  const references = english.split("## References")[1];
  assert.ok(!references.includes("supervisor"));
  assert.ok(references.includes("Full Professor"));
  assert.ok(references.includes("foutse.khomh@polymtl.ca"));
});

test("services keep rank and role separate", () => {
  const summary = serviceSummary({ services: [
    "### 2027", "- Shadow PC Member at ICSE'27", "- Junior PC Member at MSR'27",
    "- PC Member in the Artifact Track at FormaliSE'27"] }, "en").join("\n");
  for (const part of [
    "1 CORE A* (ICSE 2027, shadow PC)", "1 CORE A (MSR 2027, junior PC)", "1 Other (FormaliSE 2027, artifact PC)",
  ]) assert.ok(summary.includes(part), part);
});

test("funding is inserted between awards and publications", (t) => {
  const funding = path.join(temporaryFolder(t), "funding.json");
  writeFileSync(funding, '[{"dates": "2026", "description": {"en": "Test grant"}}]');
  override(t, files, { funding });
  const result = shorten(ENGLISH);
  const positions = ["## Awards", "## Funding", "## Publications"].map((heading) => result.indexOf(heading));
  assert.ok(positions[0] !== -1 && positions[0] < positions[1] && positions[1] < positions[2]);
  assert.ok(result.includes("- [2026]{.cvdate} Test grant"));
});
