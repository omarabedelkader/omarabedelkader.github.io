// Arabic CV coverage: source parity, generated data and bidirectional layout.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { arabicLatexText } from "../build/cv-latex.mjs";
import { pandoc } from "../build/pandoc.mjs";
import { LABELS, shorten, totalHoursText } from "../build/short-cv.mjs";
import { injectTeaching } from "../build/teaching.mjs";
import { RESOURCES } from "../build/util.mjs";
import { count } from "./helpers.mjs";

const filter = (name) => `--lua-filter=${path.join(RESOURCES, name)}`;
const arabicLatex = async (markdown) =>
  (await pandoc(markdown, "latex", [filter("cv-ar.lua")])).replace(/\s+/g, " ").trim();

test("supervision emojis render as PDF icons with punctuation", async () => {
  const latex = await pandoc("## Encadrement (🎓 1 stagiaire, 💻 1 étudiant GSoC)", "latex",
    ["--metadata=lang=fr-FR", filter("cv-indent.lua")]);
  assert.doesNotMatch(latex, /🎓|💻/u);
  assert.ok(latex.includes("\\faIcon{graduation-cap}"));
  assert.ok(latex.includes("\\faIcon{laptop}"));
});

test("the short CV retains all rows in Arabic", () => {
  // Paired fixtures: source files may legitimately differ before the build translates them.
  const en = "## Interests: AI\n## About Me\n### Awards:\n- Best Paper Award, 2025\n## Education\n- **Ph.D.** · *2024 - 2027*  \n  University of Lille\n## Professional Experience\n- **Intern** · *2023*  \n  INERIS\n## Services\n### 2026\n- Committee member\n## Languages\n- French and English\n";
  const source = "## الاهتمامات: الذكاء الاصطناعي\n## نبذة عني\n### الجوائز:\n- جائزة أفضل ورقة بحثية، 2025\n## التعليم\n- **دكتوراه** · *2024 - 2027*  \n  جامعة ليل\n## الخبرة المهنية\n- **متدرب** · *2023*  \n  INERIS\n## الأنشطة المهنية\n### 2026\n- عضو لجنة\n## اللغات\n- الفرنسية والإنجليزية\n";
  const arabic = shorten(source, { reference: en, language: "ar" });
  const rows = count(arabic, "{.cvdate}");
  assert.ok(rows > 0);
  assert.equal(rows, count(shorten(en), "{.cvdate}"));
  for (const key of ["key-figures", "education", "experience", "publications", "references"]) {
    assert.ok(arabic.includes(`## ${LABELS.ar[key]}`), key);
  }
  assert.ok(arabic.includes(`${totalHoursText("ar")} ساعة تدريس`));
  assert.ok(!arabic.includes("**اللغات:**"));
});

test("teaching has Arabic labels and left-to-right numbers", () => {
  const latex = injectTeaching("{{TEACHING_FROM_DATA}}", "ar", "latex");
  assert.ok(latex.includes("إجمالي ساعات التدريس"));
  assert.ok(latex.includes("قواعد البيانات المتقدمة"));
  assert.ok(latex.includes(`\\textenglish{${totalHoursText("ar")}`));
  assert.ok(latex.includes("\\textenglish{MH-112350}"));
});

test("Latin names, dates and Arabic punctuation are isolated", async () => {
  const result = await arabicLatex("أشرفت على Mehdi Elkolei، في Pharo عام 2026.");
  assert.ok(result.includes("\\textenglish{Mehdi Elkolei}،"));
  assert.ok(result.includes("، في \\textenglish{Pharo} عام "));
  assert.ok(!result.includes("Elkolei،}"));
  assert.equal(arabicLatexText("سبتمبر 2023 - 2024"), "سبتمبر \\textenglish{2023 - 2024}");
});

test("sentence punctuation stays outside Latin runs", async () => {
  assert.equal(await arabicLatex("مباشرة من بيئة Pharo."), "مباشرة من بيئة \\textenglish{Pharo}.");
  assert.equal(await arabicLatex("ESUG 2026: Pharo-LLM: بناء"), "\\textenglish{ESUG 2026: Pharo-LLM}: بناء");
  assert.ok((await arabicLatex("مشاريع (ChatPharo و")).includes("مشاريع (\\textenglish{ChatPharo}"));
  // A bracket matched inside the Latin phrase stays with it; a rank keeps its star.
  assert.ok((await arabicLatex("المتطلبات (L1--L3).")).includes("\\textenglish{(L1--L3)}."));
  assert.ok((await arabicLatex("1 CORE A* — ICSE")).includes("\\textenglish{1 CORE A*}"));
});

test("the short CV uses Arabic commas and roles", () => {
  const en = "## Services\n### 2027\n- Shadow PC Member at ICSE'27\n## Students\n### 2026\n- A, Bachelor Internship\n";
  const ar = "## الأنشطة المهنية\n### 2027\n- عضو لجنة البرنامج الموازية في ICSE'27\n## الإشراف على الطلاب\n### 2026\n- أ، تدريب بكالوريوس\n";
  const short = shorten(ar, { reference: en, language: "ar" });
  assert.ok(short.includes("ICSE 2027، عضو لجنة البرنامج الموازية"));
  assert.ok(!short.includes("shadow PC"));
  assert.ok(!short.includes("**, "));
});
