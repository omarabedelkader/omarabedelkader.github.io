// Derive the one-page CV from the full CV.
//
// The short CV is never edited by hand: it is rebuilt from `sources/cv.md` (and
// its translations), `resources/publications.bib` and `resources/teaching.json`
// on every run, so it always follows the full CV.
//
// It is a summary rather than a cut-down copy: a line of key figures, then each
// section as dated rows (a narrow date column and one line of text per row),
// in the spirit of a classic academic CV.
import { existsSync } from "node:fs";
import path from "node:path";
import { arabicLatexText } from "./cv-latex.mjs";
import { RANK_ORDER, parseBibEntries, publicationRank } from "./publications.mjs";
import { teachingRows } from "./teaching.mjs";
import {
  RESOURCES, decimalSum, isoDate, partition, read, readJson, removeSuffix, sectionSlug, wholeWord,
} from "./util.mjs";

export const files = {
  bib: path.join(RESOURCES, "publications.bib"),
  // People who can vouch for the work, listed at the end of the short CV only.
  references: path.join(RESOURCES, "references.json"),
  profile: path.join(RESOURCES, "profile.json"),
  funding: path.join(RESOURCES, "funding.json"),
  serviceRanks: path.join(RESOURCES, "service-ranks.json"),
  metrics: path.join(RESOURCES, "research-metrics.json"),
};

const H2_RE = /^##\s+(.+?)\s*$/;
const H3_RE = /^###\s+(.+?)\s*$/;
const BULLET_RE = /^[-+]\s+(.*\S)\s*$/;
const EMPTY_LINK_RE = /\s*\[[^\]]*\]\(\s*\)/g;
const YEAR_RE = new RegExp(wholeWord(String.raw`(?:19|20)\d{2}`), "gu");
const ENTRY_RE = /^- \*\*(?<role>.+?)\*\*(?: · \*(?<dates>.+?)\*)?[ \t]*\n[ \t]+(?<organization>[^\n]+)/gm;

export const LABELS = {
  ar: {
    "key-figures": "أرقام رئيسية", "education": "التعليم",
    "experience": "الخبرة المهنية", "awards": "الجوائز", "funding": "التمويل",
    "publications": "المنشورات العلمية", "services": "الأنشطة المهنية",
    "students": "الإشراف على الطلاب", "talks": "المحاضرات", "volunteering": "التطوع",
    "languages": "اللغات", "references": "المراجع",
  },
  en: {
    "key-figures": "Key figures", "education": "Education",
    "experience": "Professional Experience", "awards": "Awards", "funding": "Funding",
    "publications": "Publications", "services": "Services",
    "students": "Supervision", "talks": "Talks", "volunteering": "Volunteering",
    "languages": "Languages", "references": "References",
  },
  fr: {
    "key-figures": "Chiffres clés", "education": "Formation",
    "experience": "Expériences professionnelles", "awards": "Distinctions", "funding": "Financements",
    "publications": "Publications", "services": "Activités professionnelles",
    "students": "Encadrement", "talks": "Présentations", "volunteering": "Bénévolat",
    "languages": "Langues", "references": "Références",
  },
};

export const UNRANKED_LABELS = { ar: "أخرى", en: "Other", fr: "Autre" };
// English and French keep the field's "shadow PC" jargon; Arabic uses the full CV's wording.
const SERVICE_ROLES_AR = {
  shadow: "عضو لجنة البرنامج الموازية", junior: "عضو مبتدئ في لجنة البرنامج",
  artifact: "عضو لجنة تقييم المخرجات", "": "عضو لجنة البرنامج",
};

// Research interests added after those of the full CV, on the short CV only.
const EXTRA_INTERESTS = {
  ar: ["توليد الشيفرة", "إكمال الشيفرة", "التعلم المعزز", "معالجة اللغات الطبيعية", "التعلم العميق"],
  en: ["Code Generation", "Code Completion", "Reinforcement Learning", "Natural Language Processing", "Deep Learning"],
  fr: [
    "Génération de code", "Complétion de code", "Apprentissage par renforcement",
    "Traitement automatique des langues", "Apprentissage profond",
  ],
};

const HEADER_BLOCK_RE = /```\{=latex\}\n\\cvheader\{(?<name>[^{}]+)\}.*?\n```/s;
const CONTACT_LINE_RE = /^.*(?:mailto:|\\cvwebsiteicon).*$/gm;

export function ageLabel(language, now = new Date()) {
  const { birth_year: year, birth_month: month, birth_day: day } = readJson(files.profile);
  // With month-only birth data, age advances in the birthday month.
  const birthdayPassed = now.getMonth() + 1 > month || (now.getMonth() + 1 === month && now.getDate() >= (day || 1));
  const age = now.getFullYear() - year - (birthdayPassed ? 0 : 1);
  return { en: `${age} years old`, fr: `${age} ans`, ar: `العمر ${age} سنة` }[language];
}

/** The full CV's header cut down to the name, the email and the website. */
function shortHeader(preamble, language) {
  const match = HEADER_BLOCK_RE.exec(preamble);
  if (!match) return preamble;
  const direction = language === "ar" ? (text) => arabicLatexText(text) : (text) => text;
  const updated = { en: "Updated", fr: "MàJ", ar: "آخر تحديث" }[language];
  const contacts = [
    `\\icon{\\faBirthdayCake}~${direction(ageLabel(language))}`,
    ...match[0].match(CONTACT_LINE_RE).map((line) => removeSuffix(removeSuffix(line.trim(), "}"), "\\\\").trim()),
    `\\icon{\\faSync}~${direction(`${updated}: ${isoDate(new Date())}`)}`,
  ];
  const block = `\`\`\`{=latex}\n\\cvheader{${match.groups.name}}{}{${contacts.join("\\\\\n")}}\n\`\`\``;
  return preamble.slice(0, match.index) + block + preamble.slice(match.index + match[0].length);
}

function moreInterests(heading, language) {
  const [label, , interests] = partition(heading, ":");
  const items = interests.split("·").map((item) => item.trim()).filter(Boolean);
  // `label` keeps its own spacing: French writes a space before the colon.
  return `${label}: ${[...new Set([...items, ...EXTRA_INTERESTS[language]])].join(" · ")}`;
}

/** The lines before the first `##`, and the [heading, body lines] sections. */
function splitSections(markdown) {
  const preamble = [];
  const sections = [];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("```")) inFence = !inFence;
    const heading = inFence ? null : H2_RE.exec(line);
    if (heading) sections.push([heading[1], []]);
    else (sections.at(-1)?.[1] ?? preamble).push(line);
  }
  return [preamble, sections];
}

// Icon links without a target (slides or video not published yet) would be dead links.
const clean = (text) => text.replace(EMPTY_LINK_RE, "").trim();

/** `###` groups of a section, each with the first line of its bullets: [title, items]. */
function groups(body) {
  const result = [];
  for (const line of body) {
    const heading = H3_RE.exec(line);
    const bullet = BULLET_RE.exec(line);
    if (heading) result.push([heading[1].replace(/:+$/, "").trim(), []]);
    else if (bullet && result.length) result.at(-1)[1].push(clean(bullet[1]));
  }
  return result.filter(([, items]) => items.length);
}

const bullets = (body) => body.flatMap((line) => {
  const match = BULLET_RE.exec(line);
  return match ? [clean(match[1])] : [];
});

function yearSpan(text) {
  const years = text.match(YEAR_RE) ?? [];
  if (!years.length) return "";
  return years[0] === years.at(-1) ? years[0] : `${years[0]}–${years.at(-1)}`;
}

/** One dated row; the PDF filter lays these lists out as a two-column block. */
export const row = (date, text) => `- [${date}]{.cvdate} ${text}`;

const plural = (count, singular, pluralForm) => `${count} ${count === 1 ? singular : pluralForm}`;

/** Arabic text takes the Arabic comma, which also reads in the right direction. */
const comma = (language) => (language === "ar" ? "، " : ", ");

/** Total teaching hours, without useless decimals. */
export function totalHoursText(language) {
  const total = decimalSum(teachingRows().map((item) => item.hours)).replace(/\.0+$/, "");
  return language === "fr" ? total.replace(".", ",") : total;
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

const MONTHS = {
  jan: 1, janv: 1, january: 1, feb: 2, fev: 2, february: 2,
  mar: 3, march: 3, mars: 3, apr: 4, april: 4, avr: 4,
  may: 5, mai: 5, jun: 6, june: 6, juin: 6,
  jul: 7, july: 7, juil: 7, aug: 8, august: 8, aout: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
};

export function monthSpan(text) {
  return text.split(/\s*[-–—]\s*/).map((part) => {
    part = part.trim();
    const numeric = /^(0?[1-9]|1[0-2])\/(\d{4})$/.exec(part);
    const named = /^([\p{L}\p{N}_]+)\.?\s+(\d{4})$/u.exec(part);
    const month = numeric ? Number(numeric[1]) : MONTHS[sectionSlug(named?.[1] ?? "")];
    return month ? `${String(month).padStart(2, "0")}/${(numeric ?? named)[2]}` : part;
  }).join("-");
}

function entryRows(body, span, language) {
  return [...body.join("\n").matchAll(ENTRY_RE)].map(({ groups: entry }) => {
    const organization = entry.organization.split(" · ")[0].trim();
    return row(span(entry.dates ?? ""), `**${entry.role.trim()}**${comma(language)}${organization}`);
  });
}

/** Awards are the "About Me" group whose English title is "Awards". */
function awardRows(body, englishBody) {
  const index = groups(englishBody).findIndex(([title]) => sectionSlug(title) === "awards");
  return (groups(body)[index]?.[1] ?? []).map((item) => row(yearSpan(item), item));
}

/** Referees aligned with section content, without a reserved date column. */
function referenceRows(language) {
  if (!existsSync(files.references)) return [];
  const rows = readJson(files.references).map((person) => {
    const email = (person.email ?? "").trim();
    return `**${person.name}**${comma(language)}${person.position[language] ?? person.position.en}`
      + `${email && ` — [${email}](mailto:${email})`}.`;
  });
  return rows.length ? [rows.join("\\\n")] : [];
}

const fundingRows = (language) => readJson(files.funding).map((item) => row(item.dates, item.description[language]));

/** Count only documented student entries in the source CV. */
export function supervisionCounts(english) {
  const counts = { bachelor_internship: 0, gsoc: 0, other_students: 0 };
  for (const student of bullets(english.students ?? [])) {
    if (/Google Summer of Code|\bGSoC\b/i.test(student)) counts.gsoc += 1;
    else if (/\bBachelor\b/i.test(student)) counts.bachelor_internship += 1;
    else counts.other_students += 1;
  }
  return counts;
}

const SUPERVISION_LABELS = {
  en: {
    bachelor_internship: ["bachelor internship student", "bachelor internship students"],
    gsoc: ["GSoC student", "GSoC students"], other_students: ["other student", "other students"],
  },
  fr: {
    bachelor_internship: ["stagiaire de licence", "stagiaires de licence"],
    gsoc: ["étudiant GSoC", "étudiants GSoC"], other_students: ["autre étudiant", "autres étudiants"],
  },
  ar: {
    bachelor_internship: ["متدرب بكالوريوس", "طلاب تدريب بكالوريوس"],
    gsoc: ["طالب GSoC", "طلاب GSoC"], other_students: ["طالب آخر", "طلاب آخرون"],
  },
};

export function supervisionSummary(english, language) {
  return Object.entries(supervisionCounts(english)).filter(([, count]) => count)
    .map(([category, count]) => plural(count, ...SUPERVISION_LABELS[language][category])).join(comma(language));
}

export function serviceSummary(english, language) {
  const ranks = readJson(files.serviceRanks);
  const grouped = new Map();
  let organizing = 0;
  for (const [year, items] of groups(english.services ?? [])) {
    if (year.search(YEAR_RE) === -1) continue;
    for (const item of items) {
      if (/organi[sz]ing committee/i.test(item)) organizing += 1;
      if (!/\bPC\b|program committee/i.test(item)) continue;
      const venue = /\bat\s+([\p{L}\p{N}_]+)/u.exec(item)?.[1] ?? "";
      const kind = ["Shadow", "Junior", "Artifact"].find((word) => item.includes(word))?.toLowerCase() ?? "";
      const role = language === "ar" ? SERVICE_ROLES_AR[kind] : `${kind} PC`.trim();
      const rank = ranks[venue]?.rank;
      const label = rank ? `CORE ${rank}` : { en: "Other", fr: "Autres", ar: "أخرى" }[language];
      if (!grouped.has(label)) grouped.set(label, []);
      grouped.get(label).push(`${venue} ${year}${comma(language)}${role}`);
    }
  }
  const rankOrder = ["CORE A*", "CORE A", "CORE B", "CORE C"];
  const position = ([label]) => (rankOrder.includes(label) ? rankOrder.indexOf(label) : rankOrder.length);
  const parts = [...grouped].sort((a, b) => position(a) - position(b)).map(([label, items]) => (language === "ar"
    ? `${items.length} ${label} — ${items.join("؛ ")}`
    : `${items.length} ${label} (${items.join("; ")})`));
  if (organizing) {
    parts.push({
      en: `${organizing} organizing committees`, fr: `${organizing} comités d’organisation`, ar: `${organizing} لجان تنظيم`,
    }[language]);
  }
  if (!parts.length) return [];
  const link = { en: "Full service list", fr: "Liste complète des activités", ar: "قائمة الأنشطة الكاملة" }[language];
  return [`${parts.join(" · ")}.\\`, `[${link}](https://www.omarabedelkader.com/services.html).`];
}

function researchMetrics(language) {
  if (!existsSync(files.metrics)) return "";
  const metrics = readJson(files.metrics);
  const [citations, checked] = {
    en: ["citations", "checked"], fr: ["citations", "vérifié le"], ar: ["استشهادات", "تم التحقق في"],
  }[language];
  return `[${metrics.source_name ?? "Google Scholar"}](${metrics.source}): **h-index ${metrics.h_index}** · `
    + `${metrics.citations} ${citations} · i10-index ${metrics.i10_index} · ${checked} ${metrics.checked_on}.`;
}

/** Read the current bibliography on every build, never a saved count. */
export function publicationSummary(language) {
  const label = {
    en: "Full publication list", fr: "Liste complète des publications", ar: "القائمة الكاملة للمنشورات",
  }[language];
  return [
    `**${publicationCounts(language)}.**\\`,
    `${label}: [www.omarabedelkader.com/publications.html](https://www.omarabedelkader.com/publications.html).`,
  ];
}

function rankLabel(rank, count, language) {
  if (rank === "unranked") return UNRANKED_LABELS[language];
  // Escaped: the label is written inside bold text.
  const name = rank.toUpperCase().replace("*", "\\*");
  if (!rank.startsWith("q")) return `CORE ${name}`;
  const s = count > 1 ? "s" : "";
  return { ar: `مجلة ${name}`, fr: `revue${s} ${name}`, en: `${name} journal${s}` }[language];
}

/** Total and rank breakdown shared by every translated short CV. */
export function publicationCounts(language) {
  const ranks = parseBibEntries(read(files.bib)).map(publicationRank);
  const parts = RANK_ORDER.flatMap((rank) => {
    const count = ranks.filter((value) => value === rank).length;
    return count ? [`${count} ${rankLabel(rank, count, language)}`] : [];
  });
  if (language === "ar") return [`${ranks.length} منشورات علمية`, ...parts].join(" · ");
  return plural(ranks.length, "publication", "publications") + (parts.length ? ` (${parts.join(", ")})` : "");
}

/** Other activity counts; publication counts live beside their full-list link. */
function keyFigures(english, language) {
  const parts = [];
  const about = english["about-me"] ?? [];
  const bestPapers = awardRows(about, about).filter((item) => /best paper/i.test(item)).length;
  if (bestPapers) {
    parts.push({
      ar: `${bestPapers} جائزة أفضل ورقة بحثية`,
      fr: `${bestPapers} prix du meilleur article`,
      en: plural(bestPapers, "best paper award", "best paper awards"),
    }[language]);
  }

  const teaching = teachingRows();
  if (teaching.length) {
    const hours = totalHoursText(language);
    const scheduled = teaching.some((item) => Number(item.year) > new Date().getFullYear());
    parts.push({
      ar: `${hours} ساعة تدريس${scheduled ? " (بما في ذلك التدريس المقرر)" : ""}`,
      fr: `${hours} h d’enseignement`,
      en: `${hours} h of teaching${scheduled ? " (including scheduled teaching)" : ""}`,
    }[language]);
  }

  const students = Object.values(supervisionCounts(english)).reduce((sum, count) => sum + count, 0);
  if (students) {
    parts.push({
      ar: `الإشراف على ${students} من الطلاب`,
      fr: plural(students, "étudiant encadré", "étudiants encadrés"),
      en: plural(students, "student supervised", "students supervised"),
    }[language]);
  }
  return `${parts.join(" · ")}.`;
}

/**
 * Build the one-page CV.
 *
 * `reference` is the English CV when `markdown` is a translation: the sections
 * are in the same order in both files, so the English headings identify them.
 */
export function shorten(markdown, { reference, language = "en" } = {}) {
  const [preamble, sections] = splitSections(markdown);
  const englishSections = reference === undefined ? sections : splitSections(reference)[1];
  if (englishSections.length !== sections.length) {
    throw new Error("The translated CV does not have the same sections as the English CV");
  }
  const local = {};
  const english = {};
  let interests;
  sections.forEach(([heading, body], index) => {
    const [englishHeading, englishBody] = englishSections[index];
    const slug = sectionSlug(englishHeading.split(":")[0]);
    if (slug === "interests") interests = heading;
    local[slug] = body;
    english[slug] = englishBody;
  });

  const supervision = supervisionSummary(english, language);
  const blocks = {
    education: entryRows(local.education ?? [], yearSpan, language),
    // Dates, role and place only: what was done is in the full CV.
    experience: entryRows(local["professional-experience"] ?? [], monthSpan, language),
    awards: awardRows(local["about-me"] ?? [], english["about-me"] ?? []),
    funding: fundingRows(language),
    publications: publicationSummary(language),
    services: serviceSummary(english, language),
    // No Teaching section here: the hours are in the key figures and the
    // lecturer positions in the experience section.
    students: supervision ? [`${supervision}.`] : [],
    references: referenceRows(language),
  };

  const labels = LABELS[language];
  const metrics = researchMetrics(language);
  const figures = (metrics && `${metrics}\\\n`) + keyFigures(english, language);
  const alignment = language === "ar" ? "raggedleft" : "raggedright";
  return [
    shortHeader(preamble.join("\n").trimEnd(), language),
    // Compact headings with a full-width rule, for this page only.
    "```{=latex}\n\\cvcompactlayout\n```",
    interests && `## ${moreInterests(interests, language)}`,
    `## ${labels["key-figures"]}\n\n\`\`\`{=latex}\n\\small\\${alignment}\n\`\`\`\n\n${figures}`,
    ...Object.entries(blocks).map(([slug, rows]) => rows.length && `## ${labels[slug]}\n\n${rows.join("\n")}`),
  ].filter(Boolean).join("\n\n") + "\n";
}
