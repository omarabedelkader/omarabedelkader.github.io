// Build the full and short CV PDFs. `--language en|fr|ar` builds only that language.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { arabicLatexText, latexEscape } from "./cv-latex.mjs";
import { certificateFingerprint, signPdf, signer } from "./cv-signing.mjs";
import { pandoc } from "./pandoc.mjs";
import { injectPublications } from "./publications.mjs";
import { shorten } from "./short-cv.mjs";
import { injectTeaching } from "./teaching.mjs";
import {
  DOCS, RESOURCES, ROOT, SOURCES, charLength, isMain, partition, read, removePrefix, replaceEvery, stripAccents,
} from "./util.mjs";

const FULL_CV_DIR = path.join(ROOT, "cv-full");
const SHORT_CV_DIR = path.join(ROOT, "cv-short");
const BIB = path.join(RESOURCES, "publications.bib");
const ARABIC_FILTER = `--lua-filter=${path.join(RESOURCES, "cv-ar.lua")}`;
const SITE_URL = "https://www.omarabedelkader.com";
const SOURCE_FILES = { en: "cv.md", fr: "cv-fr.md", ar: "cv-ar.md" };

const isShort = (outputPdf) => path.basename(path.dirname(outputPdf)) === "cv-short";
const escapeFor = (language) => (language === "ar" ? (text) => arabicLatexText(text, latexEscape) : latexEscape);

function styleInterestsHeading(markdown, language) {
  return markdown.replace(/^##\s+(.+?)\s*$/m, (whole, heading) => {
    const [label, separator, interests] = partition(heading.trim(), ":");
    const name = stripAccents(label).replace(/[’‘`]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
    if (!separator || !/^(?:interests|interets|centres d['.]?interet|الاهتمامات)$/.test(name)) return whole;
    const text = escapeFor(language)(interests.trim().replace(/\s+/g, " "));
    return `\`\`\`{=latex}\n\\cvinterests{${latexEscape(label.trim())}}{${text}}\n\`\`\``;
  });
}

const styleDoiLinks = (markdown) =>
  markdown.replace(/\[DOI\]\(([^)]+)\)/g, (_match, url) => `[\\textcolor{cvblue}{DOI}](${url})`);

const ENTRY_SECTIONS_RE = new RegExp(
  "(^## (?:Professional Experience|Expériences professionnelles|Education|Éducation|الخبرة المهنية|التعليم))[ \\t]*\\n"
  + "(.*?)(?=^## |(?![\\s\\S]))", "gms");
const ENTRY_RE = new RegExp(
  "^- \\*\\*(?<role>.+?)\\*\\*(?: · \\*(?<dates>.+?)\\*)?[ \\t]*\\n"
  + "[ \\t]+(?<organization>[^\\n]+)"
  // Optional description bullets, indented under the entry.
  + "(?<details>(?:\\n[ \\t]+[-+][ \\t]+[^\\n]+)*)", "gm");

async function replaceAsync(text, pattern, replacer) {
  const replacements = await Promise.all([...text.matchAll(pattern)].map(replacer));
  return text.replace(pattern, () => replacements.shift());
}

/** Use the same institution-first layout for experience and education. */
function styleResumeEntries(markdown, language) {
  const escape = escapeFor(language);
  const styleEntry = async ({ groups: entry }) => {
    const [organization, , location] = partition(entry.organization, " · ");
    // Preserve institution link icons when placing Markdown in the LaTeX layout.
    const institution = (await pandoc(organization.trim(), "latex", language === "ar" ? [ARABIC_FILTER] : [])).trim();
    const fields = [institution, ...[entry.dates ?? "", entry.role, location].map((field) => escape(field.trim()))];
    let command = `\\cvexperience${fields.map((field) => `{${field}}`).join("")}`;
    const items = [...entry.details.matchAll(/^[ \t]+[-+][ \t]+(.+)$/gm)].map(([, item]) => item);
    if (items.length) {
      // Keep the entry and its bullets on one page (about 110 characters per line).
      const linesNeeded = items.reduce((sum, item) => sum + 1 + Math.floor(charLength(item) / 110), 2);
      command = `\\needspace{${linesNeeded}\\baselineskip}\n${command}\n\\begin{cvdetails}\n`
        + `${items.map((item) => `\\item ${escape(item.trim())}`).join("\n")}\n\\end{cvdetails}`;
    }
    return `\n\`\`\`{=latex}\n${command}\n\`\`\`\n`;
  };
  return replaceAsync(markdown, ENTRY_SECTIONS_RE,
    async ([, heading, body]) => `${heading}\n${await replaceAsync(body, ENTRY_RE, styleEntry)}`);
}

/** A small closing line, written in the other language, linking to that version of the CV. */
function otherLanguageNote(outputPdf, language) {
  const [other, text] = {
    en: ["fr", "Ce CV est également disponible en français :"],
    ar: ["en", "متوفرة أيضا باللغة الإنجليزية:"],
    fr: ["en", "This CV is also available in English:"],
  }[language];
  const name = path.basename(outputPdf).replace(`-${language}.`, `-${other}.`);
  const url = `${SITE_URL}/${path.basename(path.dirname(outputPdf))}/${name}`;
  const label = removePrefix(url, "https://");
  return `\n\n\`\`\`{=latex}\n\\cvotherlanguage[${label}]{${latexEscape(text)}}{${url}}\n\`\`\`\n`;
}

/**
 * Pandoc options that mark the PDF as coming from the website.
 *
 * When the PDF is signed, its last page ends with "This PDF is protected" (a link
 * to the website's page about the signature) and the box the signature fills.
 * The PDF's properties (title, author, subject, keywords) name the site too.
 */
async function officialSourceArgs(outputPdf, language) {
  const url = `${SITE_URL}/${path.basename(path.dirname(outputPdf))}/${path.basename(outputPdf)}`;
  const short = isShort(outputPdf);
  const { protectedText, page, title, subject } = {
    ar: {
      protectedText: "هذا الملف محمي", page: `${SITE_URL}/cv-signature/`,
      title: short ? "السيرة الذاتية المختصرة" : "السيرة الذاتية",
      subject: `النسخة الرسمية المنشورة على ${url}`,
    },
    fr: {
      protectedText: "Ce PDF est protégé", page: `${SITE_URL}/fr/cv-signature/`,
      title: short ? "CV court" : "Curriculum vitae",
      subject: `Version officielle publiée sur ${url}`,
    },
    en: {
      protectedText: "This PDF is protected", page: `${SITE_URL}/cv-signature/`,
      title: short ? "Short CV" : "Curriculum Vitae",
      subject: `Official version published at ${url}`,
    },
  }[language];
  const args = [
    "-V", `title-meta=Omar AbedelKader — ${title}`,
    "-V", "author-meta=Omar AbedelKader",
    "-M", `subject=${subject}`,
    "-M", "keywords=Omar AbedelKader, CV, www.omarabedelkader.com",
  ];
  if (await signer()) args.push("-V", `include-after=\\cvsignatureblock{${latexEscape(protectedText)}}{${page}}`);
  return args;
}

/** The Markdown that Pandoc turns into the CV's LaTeX. */
export async function prepareMarkdown(markdown, outputPdf, language) {
  let text = injectPublications(markdown, BIB, language, { grouping: "rank" });
  text = styleInterestsHeading(text, language);
  text = styleDoiLinks(text);
  text = injectTeaching(text, language, "latex");
  text = await styleResumeEntries(text, language);
  if (language === "ar") {
    // The raw LaTeX header bypasses Pandoc's inline direction filter.
    const team = "EVREF - Inria / Progress - LaBRI";
    text = replaceEvery(text, team, `\\textenglish{${team}}`);
    text = text.replace(/\\href\{([^{}]+)\}\{([^{}]+)\}/g, (whole, url, label) =>
      (/[\u0600-\u06ff]/.test(label) ? whole : `\\href{${url}}{\\textenglish{${label}}}`));
  }
  // A separator after the last section has nothing to separate (and can push the
  // closing line onto a page of its own).
  text = text.trimEnd().replace(/(?:\n\s*-{3,}\s*)+$/, "");
  return text + otherLanguageNote(outputPdf, language);
}

export async function pandocArgs(outputPdf, language) {
  const arabic = language === "ar";
  return [
    "--pdf-engine=xelatex",
    "--citeproc",
    ...(arabic ? [ARABIC_FILTER] : []),
    `--lua-filter=${path.join(RESOURCES, "cv-indent.lua")}`,
    `--metadata=lang=${{ en: "en-US", fr: "fr-FR", ar: "ar" }[language]}`,
    `--bibliography=${BIB}`,
    `--csl=${path.join(RESOURCES, "apa.csl")}`,
    "-H", path.join(RESOURCES, "header.tex"),
    ...(arabic ? [
      "-H", path.join(RESOURCES, "header-ar.tex"), "-V", "dir=rtl",
      `--template=${path.join(RESOURCES, "cv-ar-template.tex")}`,
    ] : []),
    "-V", "documentclass=article",
    "-V", "papersize=a4",
    "-V", "fontsize=10pt",
    "-V", "geometry=margin=0.62in",
    ...(arabic && isShort(outputPdf) ? ["-V", "cv-compact=true"] : []),
    ...await officialSourceArgs(outputPdf, language),
  ];
}

async function renderPdf(markdown, outputPdf, language) {
  const prepared = await prepareMarkdown(markdown, outputPdf, language);
  await pandoc(prepared, "pdf", await pandocArgs(outputPdf, language), { output: outputPdf });
  await signPdf(outputPdf, language);
}

export async function buildCvs(languages = Object.keys(SOURCE_FILES)) {
  mkdirSync(FULL_CV_DIR, { recursive: true });
  mkdirSync(SHORT_CV_DIR, { recursive: true });
  const active = await signer();
  const englishCv = read(path.join(SOURCES, SOURCE_FILES.en));

  // Each PDF is an independent XeLaTeX run in its own temporary folder.
  await Promise.all(languages.map(async (language) => {
    const markdown = read(path.join(SOURCES, SOURCE_FILES[language]));
    const fullPdf = path.join(FULL_CV_DIR, `cv-${language}.pdf`);
    // Readable copy next to the PDF, with the publication list filled in. Edit sources/, not this file.
    writeFileSync(path.join(FULL_CV_DIR, `cv-${language}.md`),
      injectTeaching(injectPublications(markdown, BIB, language, { grouping: "rank" }), language, "markdown"));

    // Short CV: derived from the same sources, so it is refreshed on every build.
    const shortMarkdown = shorten(markdown, { reference: language === "en" ? undefined : englishCv, language });
    writeFileSync(path.join(SHORT_CV_DIR, `short-cv-${language}.md`), shortMarkdown);

    await Promise.all([
      renderPdf(markdown, fullPdf, language),
      renderPdf(shortMarkdown, path.join(SHORT_CV_DIR, `short-cv-${language}.pdf`), language),
    ]);
  }));
  console.log(`CVs generated successfully (${languages.join(", ")}): ${FULL_CV_DIR} and ${SHORT_CV_DIR}`);

  // The public half of the signing key, on the website, so anyone can check that a
  // CV's signature is the one published here (the fingerprint is what readers show).
  if (active) {
    writeFileSync(path.join(DOCS, "cv-signing-certificate.crt"), active.certificatePem);
    console.log("CVs signed; certificate SHA-256:", certificateFingerprint(active.certificatePem));
  }
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { language: { type: "string" } } });
  if (values.language && !SOURCE_FILES[values.language]) throw new Error("--language must be en, fr or ar");
  await buildCvs(values.language ? [values.language] : undefined);
}
