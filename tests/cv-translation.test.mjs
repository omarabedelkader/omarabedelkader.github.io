// Regression checks for CV wording and template tokens; no network required.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  MarkdownTranslator, files, fixedCvTranslation, lineFingerprint, stateKey, translateFile,
} from "../build/translate-markdown.mjs";
import { override, temporaryFolder } from "./helpers.mjs";

const SOURCE = `## Education

- **Ph.D. in Computer Science** · *2024 - 2027*  
  University of Lille · Villeneuve-d’Ascq, France
- **Master in Natural Language Processing** · *2022 - 2024*  
  University of Lorraine · Nancy, France
- **Bachelor in Data Science** · *2019 - 2022*  
  Lebanese University · Beirut, Lebanon

- **PhD Student** · *Oct. 2024 - Oct. 2027*  

## Hobbies

## Teaching

{{TEACHING_FROM_DATA}}
{{TEACHING_SHORT_FROM_DATA}}

## Professional Experience

  Centre Inria de l’Université de Lille · Villeneuve-d’Ascq, France
`;

let folder, source, output;
beforeEach((t) => {
  folder = temporaryFolder(t);
  [source, output] = [path.join(folder, "cv.md"), path.join(folder, "cv-out.md")];
  override(t, files, { cache: path.join(folder, "cache.json"), state: path.join(folder, "state.json") });
  // A provider call is a failure: these labels and tokens must be deterministic.
  t.mock.method(MarkdownTranslator.prototype, "translateChunk", () => assert.fail("Unexpected provider/cache lookup"));
});

const translator = (target = "fr") => new MarkdownTranslator({ source: "en", target });
const saveState = (text) =>
  writeFileSync(files.state, JSON.stringify({ [stateKey(output)]: text.split("\n").map(lineFingerprint) }));
const translated = () => readFileSync(output, "utf8");

function assertCv(text) {
  for (const expected of [
    "## Éducation", "## Loisirs", "## Enseignement", "## Expériences professionnelles",
    "- **Doctorat en informatique** · *2024 - 2027*  \n",
    "- **Master de traitement automatique des langues** · *2022 - 2024*  \n",
    "- **Licence en science des données** · *2019 - 2022*  \n",
    "- **Doctorant** · *Oct. 2024 - Oct. 2027*  \n",
    "  Université de Lille · Villeneuve-d’Ascq, France\n",
    "  Université de Lorraine · Nancy, France\n",
    "  Université Libanaise · Beyrouth, Liban\n",
    "Centre Inria de l’Université de Lille · Villeneuve-d’Ascq, France",
    "{{TEACHING_FROM_DATA}}", "{{TEACHING_SHORT_FROM_DATA}}",
  ]) assert.ok(text.includes(expected), expected);
  assert.doesNotMatch(text, /M\.Sc\.|B\.Sc\./);
}

test("a fresh translation preserves wording, dates and tokens", async () => {
  assertCv(await translator().translateMarkdown(SOURCE));
});

test("PhD student is masculine", () => {
  assert.equal(translator().postprocessTranslation("**Doctorante**"), "**Doctorant**");
});

test("glossary terms are locked inside sentences", async (t) => {
  const active = translator();
  const seen = [];
  t.mock.method(active, "translateProtectedText", async (text) => (seen.push(text), text));
  const out = await active.translatePlainText("I did a Master in Natural Language Processing at University of Lorraine.");
  assert.ok(!seen[0].includes("Natural Language Processing"));
  assert.ok(out.includes("Master de traitement automatique des langues"));
  assert.ok(out.includes("Université de Lorraine"));
});

test("a dropped link placeholder is not accepted", async (t) => {
  const active = translator();
  t.mock.method(active, "translateChunk", async (text) =>
    (text.includes("XQMDTOKEN") ? "Membre du comité d’organisation," : "Membre du comité d’organisation, "));
  const out = await active.translatePlainText("Member of the organizing committee, [ESUG’25](https://esug.org).");
  assert.ok(out.includes("[ESUG’25](https://esug.org)"));
});

test("a misaligned translation is refused, not overwritten", async () => {
  writeFileSync(source, "## Hobbies\n\nHello\n");
  writeFileSync(output, "## Loisirs\n\nBonjour corrigé\n\n---\n"); // a line added by hand
  saveState("## Hobbies\n\nHello\n");
  await assert.rejects(translateFile({ input: source, output }), /has 6 lines but its last translation had 4/);
  assert.ok(translated().includes("Bonjour corrigé"));
});

test("other languages and prose are not rewritten", () => {
  assert.equal(fixedCvTranslation("## Education", "en", "de"), null);
  assert.equal(fixedCvTranslation("Education is important.", "en", "fr"), null);
});

test("Arabic labels preserve dates and build tokens", async () => {
  const text = "## Education\n- **PhD Student** · *2024 - 2027*  \n{{TEACHING_FROM_DATA}}\n{{PUBLICATIONS_FROM_BIB}}\n";
  assert.equal(await translator("ar").translateMarkdown(text),
    "## التعليم\n- **طالب دكتوراه** · *2024 - 2027*  \n{{TEACHING_FROM_DATA}}\n{{PUBLICATIONS_FROM_BIB}}\n");
});

test("Arabic manual corrections survive and new headings translate", async () => {
  const original = "## About Me\nA manually corrected biography.\n";
  const correction = "## نبذة عني\nنبذة مصححة يدويا.\n";
  writeFileSync(source, `${original}## Education\n`);
  writeFileSync(output, correction);
  saveState(original);
  for (let run = 0; run < 2; run += 1) {
    await translateFile({ input: source, output, target: "ar" });
    assert.equal(translated(), `${correction}## التعليم\n`);
  }
});

test("an old output is corrected, then stable, then follows a date change", async () => {
  writeFileSync(source, SOURCE);
  writeFileSync(output, SOURCE.replace("## Education", "## éducation").replace("## Hobbies", "## Les loisirs")
    .replace("Master in Natural Language Processing", "M.Sc. en traitement du langage naturel")
    .replace("Bachelor in Data Science", "B.Sc. en science des données")
    .replace("{{TEACHING_FROM_DATA}}", "{{ANCIEN_MOT_CLE}}"));
  saveState(SOURCE);
  await translateFile({ input: source, output });
  const first = translated();
  assertCv(first);
  await translateFile({ input: source, output });
  assert.equal(translated(), first);
  writeFileSync(source, SOURCE.replace("2022 - 2024", "2022 - 2025"));
  await translateFile({ input: source, output });
  assert.ok(translated().includes("**Master de traitement automatique des langues** · *2022 - 2025*"));
});
