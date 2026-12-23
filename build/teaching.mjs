// One teaching dataset for both CV PDFs and the bilingual website.
import path from "node:path";
import { arabicLatexText, latexEscape } from "./cv-latex.mjs";
import { RESOURCES, decimalSum, escapeHtml, readJson, replaceEvery } from "./util.mjs";

const TOKEN = "{{TEACHING_FROM_DATA}}";
const SHORT_TOKEN = "{{TEACHING_SHORT_FROM_DATA}}";
const DATA = path.join(RESOURCES, "teaching.json");

/** With `short`: the established short-CV selection, two entries from the latest year. */
export function teachingRows(short = false) {
  const rows = readJson(DATA);
  return short ? rows.slice(0, 2) : rows;
}

const LABELS = {
  ar: ["الرمز", "المقرر", "السنة", "المؤسسة", "الساعات (EQTD)", "المستوى", "الطلاب", "اللغة"],
  fr: ["Code", "Intitulé", "Année", "Établissement", "Volume horaire (EQTD)", "Niveau", "Eff.", "Lang."],
  en: ["Code", "Course", "Year", "Institution", "Hours (EQTD)", "Level", "Students", "Lang."],
};
const KINDS = {
  ar: { TP: "تطبيقي", TD: "موجه", CM: "محاضرة", Projet: "مشروع" },
  fr: { TP: "TP", TD: "TD", CM: "CM", Projet: "Projet" },
  en: { TP: "Lab", TD: "Tutorial", CM: "Lecture", Projet: "Project" },
};
const TOTAL_LABELS = { ar: "إجمالي ساعات التدريس", fr: "Volume horaire total", en: "Total teaching hours" };

const hours = (value, language) => (language === "fr" ? String(value).replaceAll(".", ",") : String(value));
const totalHours = (rows, language) => hours(decimalSum(rows.map((row) => row.hours)), language);
const isMoodle = (row) => new URL(row.url).hostname === "moodle.univ-lille.fr";

function values(row, language) {
  const kind = KINDS[language][row.format];
  if (!kind) throw new Error(`${DATA}: unknown teaching format ${row.format}`);
  return [
    row.code, row.title[language], String(row.year), row.institution,
    `${kind} (${hours(row.hours, language)})`, row.level, String(row.students), row.language,
  ];
}

function renderLatex(rows, language, short) {
  const arabic = language === "ar";
  const escape = arabic ? (text) => arabicLatexText(text, latexEscape) : latexEscape;
  const headings = [...LABELS[language]];
  // Short header on one line, so the course column keeps the width.
  headings[4] = arabic ? "س. (EQTD)" : "H. (EQTD)";
  const lines = [
    "```{=latex}", `\\begingroup${short ? "\\footnotesize" : "\\small"}`,
    "\\setlength{\\tabcolsep}{3pt}", "\\setlength{\\aboverulesep}{1pt}",
    "\\setlength{\\belowrulesep}{1pt}", "\\renewcommand{\\arraystretch}{1}",
    `\\noindent\\begin{tabularx}{\\linewidth}{@{}l>{\\${arabic ? "raggedleft" : "raggedright"}\\arraybackslash}Xlllcrc@{}}`,
    short ? "" : "\\toprule",
    `${headings.map((label) => `\\textbf{${escape(label)}}`).join(" & ")} \\\\`, "\\midrule",
  ];
  let previousYear = null;
  for (const row of rows) {
    if (previousYear !== null && previousYear !== row.year) lines.push("\\midrule");
    const cells = values(row, language).map(escape);
    if (row.url) {
      cells[1] += `~\\href{${latexEscape(row.url)}}{\\icon{${isMoodle(row) ? "\\faGraduationCap" : "\\faUniversity"}}}`;
    }
    lines.push(`${cells.join(" & ")} \\\\`);
    previousYear = row.year;
  }
  if (short) {
    lines.push("\\bottomrule", "\\end{tabularx}\\par");
  } else {
    // The full CV ends on the total row; the section separator follows the table.
    lines.push(
      "\\midrule",
      `\\multicolumn{4}{@{}l}{\\textbf{${TOTAL_LABELS[language]}}} & \\textbf{${escape(totalHours(rows, language))}} & & & \\\\`,
      "\\end{tabularx}\\par\\vspace{0.6\\baselineskip}",
    );
  }
  lines.push("\\endgroup", "```");
  return lines.join("\n");
}

function renderHtml(rows, language, short) {
  const name = language === "fr" ? "Enseignements" : "Teaching courses";
  const headings = LABELS[language].map((label) => `<th scope="col">${escapeHtml(label)}</th>`).join("");
  const lines = [
    `<div class="teaching-table-scroll" role="region" aria-label="${name}" tabindex="0">`,
    `<table class="teaching-table"><caption class="visually-hidden">${name}</caption>`,
    `<thead><tr>${headings}</tr></thead>`,
  ];
  let previousYear = null;
  for (const row of rows) {
    if (previousYear !== row.year) {
      if (previousYear !== null) lines.push("</tbody>");
      lines.push("<tbody>");
    }
    const cells = values(row, language).map(escapeHtml);
    if (row.url) {
      const moodle = isMoodle(row);
      const icon = moodle ? "graduation-cap" : "university";
      const label = escapeHtml(`${moodle ? "Moodle" : row.institution}: ${row.title[language]}`);
      cells[1] += ` <a class="teaching-course-link" href="${escapeHtml(row.url)}" aria-label="${label}" title="${label}">`
        + `<span class="teaching-course-icon teaching-course-icon-${icon}" aria-hidden="true"></span></a>`;
    }
    lines.push(`<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`);
    previousYear = row.year;
  }
  lines.push("</tbody>");
  if (!short) {
    lines.push(`<tfoot><tr><th scope="row" colspan="4">${TOTAL_LABELS[language]}</th>`
      + `<td>${totalHours(rows, language)} (EQTD)</td><td colspan="3"></td></tr></tfoot>`);
  }
  lines.push("</table>", "</div>");
  return lines.join("\n");
}

function renderMarkdown(rows, language, short) {
  const line = (cells) => `| ${cells.join(" | ")} |`;
  const lines = [line(LABELS[language]), line(LABELS[language].map(() => "---"))];
  for (const row of rows) {
    const cells = values(row, language);
    if (row.url) cells[1] = `[${cells[1]}](${row.url})`;
    lines.push(line(cells));
  }
  if (!short) {
    lines.push(`| **${TOTAL_LABELS[language]}** | | | | **${totalHours(rows, language)} (EQTD)** | | | |`);
  }
  return lines.join("\n");
}

const RENDERERS = { latex: renderLatex, html: renderHtml, markdown: renderMarkdown };

/** `output` is "latex", "html" or "markdown". */
export function injectTeaching(markdown, language, output) {
  for (const [token, short] of [[TOKEN, false], [SHORT_TOKEN, true]]) {
    if (markdown.includes(token)) {
      markdown = replaceEvery(markdown, token, RENDERERS[output](teachingRows(short), language, short));
    }
  }
  return markdown;
}
