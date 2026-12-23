// Build the website under docs/: both languages, the section pages, the short CV,
// the blog and its feeds, the sitemap, the search indexes and the publication graph.
import { cpSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { certificateFingerprint } from "./cv-signing.mjs";
import { boolish, splitFrontmatter } from "./frontmatter.mjs";
import { pandoc } from "./pandoc.mjs";
import { writePublicationGraph } from "./publication-graph.mjs";
import { injectPublications } from "./publications.mjs";
import { writeSearchIndexes } from "./search-index.mjs";
import { injectTeaching } from "./teaching.mjs";
import {
  DOCS, EN_MONTHS, RESOURCES, ROOT, SOURCES, charLength, charSlice, escapeHtml, isMain, isoDate, lastUpdatedLabel,
  modifiedDate, read, removeSuffix, replaceEvery, replaceFirst, sectionSlug, splitLines,
} from "./util.mjs";

const TEMPLATES = path.join(ROOT, "templates");
const FULL_CV_DIR = path.join(ROOT, "cv-full");
const SHORT_CV_DIR = path.join(ROOT, "cv-short");
const BIB = path.join(RESOURCES, "publications.bib");
const BLOG_DIRS = { en: path.join(SOURCES, "blog"), fr: path.join(SOURCES, "blog-fr") };

// The custom domain in docs/CNAME; omarabedelkader.github.io only redirects to it.
const SITE_URL = "https://www.omarabedelkader.com/";
const ISSUES_NEW_URL = "https://github.com/omarabedelkader/omarabedelkader.github.io/issues/new";
const LANGUAGES = ["en", "fr"];
const other = (lang) => (lang === "fr" ? "en" : "fr");

/** The folder holding a language's pages. */
const langDir = (lang) => (lang === "fr" ? path.join(DOCS, "fr") : DOCS);
const indexIn = (lang, ...folders) => path.join(langDir(lang), ...folders, "index.html");
const cvSource = (lang) => path.join(SOURCES, lang === "fr" ? "cv-fr.md" : "cv.md");

const SITES = {
  en: {
    source: path.join(SOURCES, "site.md"),
    pagetitle: "Omar AbedelKader",
    description: "Official website of Omar AbedelKader, AI engineer and researcher. Projects, publications, CV, and contact details.",
  },
  fr: {
    source: path.join(SOURCES, "site-fr.md"),
    pagetitle: "Omar AbedelKader — Version française",
    description: "Site officiel d'Omar AbedelKader, ingénieur et chercheur en IA. Projets, publications, CV et coordonnées.",
  },
};

const BLOG_FEED_LIMIT = 20;
const VIEWPORT_META = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />';
const NEWS_TOKEN = "{{NEWS_FROM_SOURCES}}";
const BLOG_TOKEN = "{{BLOG_FROM_SOURCES}}";
const H2_RE = /^##\s+(.+?)\s*$/;

// Sections that do not get a `<section>.html` page: the blog has its own archive
// under `blog/`, and the other names are files that already exist in `docs/`.
const SECTION_PAGE_EXCLUDED = new Set(["", "blog", "index", "404", "conf"]);
// Sections where a `*` at the start of a bullet marks a current item.
const CURRENT_MARKED_SECTIONS = new Set([
  "services", "students", "etudiants", "public-talks", "presentations-publiques",
]);
// `[\icon{\faLink}](url)` is the CV (LaTeX) way to write a link and renders as nothing
// in HTML. These are the web equivalents, so such a link is visible wherever it is written.
const WEB_ICONS = { "\\faLink": "🔗", "\\faGithub": "GitHub", "\\faFilePdf": "📄", "\\faVideo": "🎥" };

const FR_MONTHS = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];

// ======================================================
// Static files
// ======================================================

function copyStaticFiles() {
  for (const folder of ["awards", "cv-full", "cv-short", "fr"]) mkdirSync(path.join(DOCS, folder), { recursive: true });
  for (const name of ["style.css", "main.js", "favicon.ico", "search-core.mjs", "search-worker.mjs", "publication-graph.mjs"]) {
    copyFileSync(path.join(TEMPLATES, name), path.join(DOCS, name));
  }
  const assets = path.join(TEMPLATES, "assets");
  if (existsSync(assets)) cpSync(assets, path.join(DOCS, "assets"), { recursive: true });
  // Keep the award certificate available at the URL used by both language pages.
  copyFileSync(path.join(RESOURCES, "iwst-25.pdf"), path.join(DOCS, "awards", "iwst-25.pdf"));
  for (const [from, to] of [[FULL_CV_DIR, "cv-full"], [SHORT_CV_DIR, "cv-short"]]) {
    for (const name of readdirSync(from).filter((file) => file.endsWith(".pdf"))) {
      copyFileSync(path.join(from, name), path.join(DOCS, to, name));
    }
  }
}

// ======================================================
// Shared helpers
// ======================================================

/** `YYYY-MM-DD` as "December 22, 2026" or "22 décembre 2026". */
function formatDate(date, lang) {
  const [year, month, day] = date.split("-").map(Number);
  return lang === "fr" ? `${day} ${FR_MONTHS[month - 1]} ${year}` : `${EN_MONTHS[month - 1]} ${day}, ${year}`;
}

const rssDate = (date) => new Date(`${date}T00:00:00Z`).toUTCString();

function urlPath(htmlPath) {
  // The host (Cloudflare) 308-redirects `page.html` to `page`, so public URLs
  // must be extensionless or Google sees every canonical as a redirect.
  const relative = path.relative(DOCS, htmlPath).split(path.sep).join("/");
  if (relative === "index.html") return "";
  return relative.endsWith("/index.html") ? removeSuffix(relative, "index.html") : removeSuffix(relative, ".html");
}

const absoluteUrl = (htmlPath) => SITE_URL + urlPath(htmlPath);

function relativeUrl(fromHtml, to) {
  const relative = path.relative(path.dirname(fromHtml), to).split(path.sep).join("/");
  if (relative === "index.html") return "./";
  return relative.endsWith("/index.html") ? removeSuffix(relative, "index.html") : relative;
}

/** Sentence inviting readers to report a problem, with the page prefilled in the issue. */
function issueLineHtml(lang, htmlPath, title, isPost) {
  const url = absoluteUrl(htmlPath);
  const wording = lang === "fr" ? {
    title: `Problème avec ${isPost ? "le billet" : "la page"} : ${title}`,
    body: `J'ai trouvé un problème sur ${isPost ? "ce billet" : "cette page"} :\n\n${url}\n\nProblème :\n`,
    text: `Si vous pensez qu'il y a un problème avec ${isPost ? "ce billet" : "cette page"}, veuillez `,
    link: "ouvrir une issue",
  } : {
    title: `Problem with ${isPost ? "blog post" : "page"}: ${title}`,
    body: `I found a problem on this ${isPost ? "blog post" : "page"}:\n\n${url}\n\nProblem:\n`,
    text: `If you think there is a problem with this ${isPost ? "post" : "page"}, please `,
    link: "create an issue",
  };
  const href = `${ISSUES_NEW_URL}?${new URLSearchParams({ title: wording.title, body: wording.body })}`;
  return `${wording.text}<a href="${escapeHtml(href)}">${wording.link}</a>.`;
}

/** The one footer of the site: report-a-problem line, last update, copyright. */
function footerHtml(lang, sourcePath, htmlPath, title, isPost = false) {
  return `<footer class='site-footer'>${issueLineHtml(lang, htmlPath, title, isPost)}`
    + `<br>${lang === "fr" ? "Dernière MàJ" : "Last updated"}: ${lastUpdatedLabel(sourcePath)}`
    + "<br>Copyright © 2024 Omar AbedelKader</footer>";
}

function languageSwitchHtml(lang, htmlPath, alternatePath) {
  const [nav, label, flag] = lang === "fr"
    ? ["Langue", "Voir en anglais", "🇬🇧"]
    : ["Language", "Voir en français", "🇫🇷"];
  return `<nav class="blog-header-actions" aria-label="${nav}">`
    + `<a class="topbar-btn blog-language-switch" href="${escapeHtml(relativeUrl(htmlPath, alternatePath))}" `
    + `aria-label="${label}" title="${label}">${flag}</a></nav>`;
}

/** Canonical address, the same page in the other language, and the sharing tags. */
function headHtml({ htmlPath, alternatePath, lang, title, description, type, feed, post }) {
  const canonical = absoluteUrl(htmlPath);
  const [enPath, frPath] = lang === "en" ? [htmlPath, alternatePath] : [alternatePath, htmlPath];
  const property = (name, value) => `<meta property="${name}" content="${escapeHtml(value)}" />`;
  const lines = [
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    `<link rel="icon" href="${escapeHtml(relativeUrl(htmlPath, path.join(DOCS, "favicon.ico")))}" />`,
    `<link rel="alternate" hreflang="en" href="${escapeHtml(absoluteUrl(enPath))}" />`,
    `<link rel="alternate" hreflang="fr" href="${escapeHtml(absoluteUrl(frPath))}" />`,
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(absoluteUrl(enPath))}" />`,
  ];
  if (feed) {
    lines.push('<link rel="alternate" type="application/rss+xml" title="Omar AbedelKader — Blog" '
      + `href="${escapeHtml(absoluteUrl(feed))}" />`);
  }
  lines.push(
    property("og:type", type), property("og:title", title),
    property("og:description", description), property("og:url", canonical),
    '<meta name="twitter:card" content="summary" />',
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
  );
  if (post) {
    lines.push(property("article:published_time", post.published));
    if (post.updated) lines.push(property("article:modified_time", post.updated));
    lines.push(...post.tags.map((tag) => property("article:tag", tag)));
    const data = {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: post.title,
      description: post.description,
      datePublished: post.published,
      dateModified: post.updated ?? post.published,
      author: { "@type": "Person", name: "Omar AbedelKader", url: SITE_URL },
      mainEntityOfPage: canonical,
      inLanguage: lang,
      keywords: post.tags,
    };
    lines.push(`<script type="application/ld+json">${JSON.stringify(data).replaceAll("</", "<\\/")}</script>`);
  }
  return lines.join("\n  ");
}

/** A complete HTML page from Markdown, with the options every page shares. */
async function renderHtml(markdown, htmlPath, { lang, title, pagetitle, description, keywords, head, extraArgs = [] }) {
  const html = await pandoc(markdown, "html5", [
    "--standalone",
    `--metadata=lang=${lang}`,
    "--citeproc",
    `--resource-path=${RESOURCES}`,
    "--bibliography=publications.bib",
    "--csl=apa.csl",
    "--metadata=link-citations:true",
    `--css=${relativeUrl(htmlPath, path.join(DOCS, "style.css"))}`,
    `--metadata=pagetitle=${pagetitle}`,
    `--metadata=title=${title}`,
    `--metadata=description=${description}`,
    `--metadata=keywords=Omar AbedelKader,Omar Abdelkader,Omar Abedelkader,AI engineer,machine learning,${keywords}`,
    ...extraArgs,
  ]);
  return replaceFirst(
    replaceFirst(html, /<meta name="viewport" content="[^"]*" \/>/, VIEWPORT_META),
    "</head>", `  ${head}\n</head>`);
}

// ======================================================
// Blog source model
// ======================================================

// A post is { slug, lang, sourcePath, title, description, published, updated, tags, body, draft };
// dates are `YYYY-MM-DD` text.

function postDate(value, sourcePath, field) {
  const text = String(value ?? "").slice(0, 10);
  if (!text) return isoDate(modifiedDate(sourcePath));
  const date = new Date(`${text}T00:00:00Z`);
  // The round trip refuses dates that do not exist, such as 2026-02-30.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new Error(`${sourcePath}: invalid blog \`${field}\` date ${JSON.stringify(value)}; use YYYY-MM-DD`);
  }
  return text;
}

function removeLeadingDuplicateH1(markdown, title) {
  const match = /^\s*#\s+([^\n]+?)\s*#*\s*\n+/.exec(markdown);
  return match && sectionSlug(match[1]) === sectionSlug(title) ? markdown.slice(match[0].length) : markdown;
}

function markdownExcerpt(markdown, limit = 180) {
  const text = markdown
    .replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^[ \t#>*+-]+/gm, " ")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ").trim();
  return charLength(text) <= limit ? text : `${charSlice(text, 0, limit - 1).trimEnd()}…`;
}

function normalizeTags(value) {
  const parts = typeof value === "string" ? value.split(",") : [value ?? []].flat();
  return parts.map((part) => String(part).trim()).filter(Boolean);
}

function readBlogPost(sourcePath, lang, slugOverride) {
  const [metadata, source] = splitFrontmatter(read(sourcePath), sourcePath);
  for (const required of ["title", "date"]) {
    if (!(required in metadata)) {
      throw new Error(`${sourcePath}: blog posts must start with YAML front matter containing at least \`title\` and \`date\` (missing: \`${required}\`)`);
    }
  }
  const slug = sectionSlug(String(slugOverride ?? (metadata.slug || path.basename(sourcePath, ".md"))));
  if (!slug) throw new Error(`${sourcePath}: blog slug cannot be empty`);
  const title = String(metadata.title ?? "").trim();
  if (!title) throw new Error(`${sourcePath}: blog title cannot be empty`);
  const body = removeLeadingDuplicateH1(source, title).trim();
  return {
    slug, lang, sourcePath, title, body,
    description: String(metadata.description || metadata.summary || markdownExcerpt(body)).trim(),
    published: postDate(metadata.date, sourcePath, "date"),
    updated: metadata.updated ? postDate(metadata.updated, sourcePath, "updated") : null,
    tags: normalizeTags(metadata.tags),
    draft: boolish(metadata.draft),
  };
}

function checkUniqueSlugs(posts) {
  const seen = new Map();
  for (const post of posts) {
    if (seen.has(post.slug)) {
      throw new Error(`Duplicate ${post.lang} blog slug \`${post.slug}\` in ${seen.get(post.slug)} and ${post.sourcePath}`);
    }
    seen.set(post.slug, post.sourcePath);
  }
}

/** Published posts by language, newest first. */
function collectBlogPosts() {
  const posts = { en: [], fr: [] };
  const missing = [];
  const names = existsSync(BLOG_DIRS.en) ? readdirSync(BLOG_DIRS.en) : [];
  for (const name of names.filter((file) => file.endsWith(".md") && !file.startsWith("_")).sort()) {
    const english = readBlogPost(path.join(BLOG_DIRS.en, name), "en");
    if (english.draft) continue;
    const frenchPath = path.join(BLOG_DIRS.fr, name);
    if (!existsSync(frenchPath)) {
      missing.push(name);
      continue;
    }
    posts.en.push(english);
    const french = readBlogPost(frenchPath, "fr", english.slug);
    if (french.draft) throw new Error(`${frenchPath}: is a draft, but the English post is published`);
    posts.fr.push(french);
  }
  if (missing.length) {
    throw new Error("Missing generated French blog translations. Run `npm run translate:blog` (or `npm run build`) "
      + `to create them first.\n${missing.map((name) => `- sources/blog/${name}`).join("\n")}`);
  }
  const sortKey = (post) => `${post.published} ${post.title.toLowerCase()}`;
  for (const lang of LANGUAGES) {
    checkUniqueSlugs(posts[lang]);
    posts[lang].sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : sortKey(a) > sortKey(b) ? -1 : 0));
  }
  return posts;
}

const postPath = (post) => indexIn(post.lang, "blog", post.slug);
const feedPath = (lang) => path.join(langDir(lang), "blog", "feed.xml");

function latestBlogSource(posts) {
  if (!posts.length) return SITES.en.source;
  const time = (post) => statSync(post.sourcePath).mtimeMs;
  return posts.reduce((latest, post) => (time(post) > time(latest) ? post : latest)).sourcePath;
}

// ======================================================
// Markdown preprocessing
// ======================================================

function markCurrentItems(markdown) {
  let marked = false;
  return splitLines(markdown, true).map((line) => {
    const heading = H2_RE.exec(line);
    if (heading) marked = CURRENT_MARKED_SECTIONS.has(sectionSlug(heading[1]));
    if (!marked) return line;
    return line.replace(/^(\s*[-+]\s+)\*(?![\s*])(?=.)/,
      '$1<span class="current-item-marker" data-current-item="true"></span>');
  }).join("");
}

function injectNews(markdown, lang) {
  const file = path.join(SOURCES, lang === "fr" ? "news-fr.md" : "news.md");
  const fallback = lang === "fr" ? "- Aucune actualité." : "- No news.";
  return replaceEvery(markdown, NEWS_TOKEN, existsSync(file) ? read(file).trim() : fallback);
}

function injectBlogSummary(markdown, lang, posts) {
  if (!posts.length) {
    return replaceEvery(markdown, BLOG_TOKEN,
      lang === "fr" ? "- Aucun billet publié pour le moment." : "- No blog posts published yet.");
  }
  const oneLine = (text) => text.replaceAll("\n", " ");
  const lines = posts.slice(0, 5).map((post) =>
    `- [${oneLine(post.title)}](blog/${post.slug}/) — ${formatDate(post.published, lang)}. ${oneLine(post.description)}`);
  lines.push("", lang === "fr" ? "[Voir tous les billets](blog/)" : "[View all posts](blog/)");
  return replaceEvery(markdown, BLOG_TOKEN, lines.join("\n"));
}

function webIconLinks(markdown) {
  for (const [icon, text] of Object.entries(WEB_ICONS)) markdown = replaceEvery(markdown, `\\icon{${icon}}`, text);
  return markdown;
}

// ======================================================
// Home and section pages
// ======================================================

const sectionTitles = (markdown) => markdown.split("\n").flatMap((line) => H2_RE.exec(line)?.[1] ?? []);

/**
 * File name of each section's own page, in section order (null: no page).
 *
 * The names come from the English headings so that both languages share the
 * same URLs: `publications.html` and `fr/publications.html`.
 */
const sectionPageNames = () => sectionTitles(read(SITES.en.source)).map(sectionSlug)
  .map((slug) => (SECTION_PAGE_EXCLUDED.has(slug) ? null : `${slug}.html`));

async function renderSitePage(markdown, lang, name, pagetitle, description, mainAttributes) {
  const { source } = SITES[lang];
  const htmlPath = path.join(langDir(lang), name);
  // Keep the Markdown link portable across translations; open the local-language PDF.
  const shortCv = relativeUrl(htmlPath, path.join(DOCS, "cv-short", `short-cv-${lang}.pdf`));
  let html = await renderHtml(replaceEvery(markdown, "](cv-short/)", `](${shortCv})`), htmlPath, {
    lang, title: "Omar AbedelKader", pagetitle, description, keywords: "publications,CV,blog",
    head: headHtml({
      htmlPath, alternatePath: path.join(langDir(other(lang)), name), lang, title: pagetitle, description, type: "website",
    }),
    extraArgs: [`--include-in-header=${path.join(RESOURCES, "seo_head.html")}`],
  });
  const attributes = Object.entries(mainAttributes).map(([key, value]) => ` ${key}='${escapeHtml(value)}'`).join("");
  html = replaceFirst(html, "<body>", `<body><main class='cv' id='cv'${attributes}>`);
  html = replaceFirst(html, "</body>", `</main>${footerHtml(lang, source, htmlPath, pagetitle)}`
    + `<script src='${relativeUrl(htmlPath, path.join(DOCS, "main.js"))}' defer></script></body>`);
  writeFileSync(htmlPath, html);
  return htmlPath;
}

/** Write a language's home and section pages; returns the section pages. */
async function buildSite(lang, posts) {
  const { source, pagetitle, description } = SITES[lang];
  let markdown = injectPublications(read(source), BIB, lang, { rankMarker: true });
  markdown = injectTeaching(markdown, lang, "html");
  markdown = injectNews(markdown, lang);
  markdown = injectBlogSummary(markdown, lang, posts);
  markdown = markCurrentItems(webIconLinks(markdown));

  const titles = sectionTitles(markdown);
  const names = sectionPageNames();
  if (names.length !== titles.length) throw new Error(`${source}: expected the same \`##\` sections as sources/site.md`);

  // main.js reads this list: where each tab lives.
  const urls = names.map((name, index) => JSON.stringify(index === 0 ? "./" : name));
  const tabUrls = `[${urls.join(", ")}]`;

  // The home page holds every section, as tabs. Every section URL also loads the
  // full site, so tabs and search retain all content.
  const [, ...sectionPages] = await Promise.all([
    renderSitePage(markdown, lang, "index.html", pagetitle, description, { "data-section-pages": tabUrls }),
    ...names.flatMap((name, index) => (name === null ? [] : [
      renderSitePage(markdown, lang, name, `${titles[index]} | Omar AbedelKader`, `${titles[index]} — ${description}`,
        { "data-section-pages": tabUrls, "data-initial-section": String(index) }),
    ])),
  ]);
  return sectionPages;
}

// ======================================================
// Standalone pages: blog, short CV, CV signature
// ======================================================

async function writePage({
  markdown, htmlPath, alternatePath, lang, title, pagetitle, description, head, mainClass, mainId,
  beforeContent = "", toolbar = "", afterTitle = "", footerSource,
}) {
  mkdirSync(path.dirname(htmlPath), { recursive: true });
  let html = await renderHtml(markdown, htmlPath, {
    lang, title, pagetitle, description, head, keywords: "software engineering,Pharo,blog",
  });
  // Relative image paths also work when the page is opened directly from disk.
  html = replaceEvery(html, 'src="/assets/', `src="${relativeUrl(htmlPath, path.join(DOCS, "assets"))}/`);
  html = replaceFirst(html, "</header>", `${toolbar}${languageSwitchHtml(lang, htmlPath, alternatePath)}\n</header>`
    + (afterTitle && `\n${afterTitle}`));
  html = replaceFirst(html, "<body>", `<body><main class='cv ${mainClass}' id='${mainId}'>\n${beforeContent}`);
  html = replaceFirst(html, "</body>",
    `\n</main>${footerHtml(lang, footerSource, htmlPath, title, mainId === "blog-post")}</body>`);
  writeFileSync(htmlPath, html);
  return htmlPath;
}

const homeLink = (lang, htmlPath) =>
  `<a href="${escapeHtml(relativeUrl(htmlPath, indexIn(lang)))}">${lang === "fr" ? "Accueil" : "Home"}</a>`;

async function buildShortCvPage(lang) {
  const source = path.join(SHORT_CV_DIR, `short-cv-${lang}.md`);
  if (!existsSync(source)) return [];
  const french = lang === "fr";
  const htmlPath = indexIn(lang, "cv-short");
  const alternatePath = indexIn(other(lang), "cv-short");
  const title = french ? "CV court" : "Short CV";
  const description = french
    ? "CV court d'Omar AbedelKader : l'essentiel sur une page."
    : "Short CV of Omar AbedelKader: the essentials on one page.";
  const pdfLink = (folder, name, label) =>
    `<a href="${escapeHtml(relativeUrl(htmlPath, path.join(DOCS, folder, name)))}">${label}</a>`;

  // Icon-only links without a target (slides or video not published yet) would render as dead links.
  const body = webIconLinks(splitFrontmatter(read(source), source)[1]).replace(/\s*\[[^\]]*\]\(\s*\)/g, "");
  return [await writePage({
    markdown: injectTeaching(injectPublications(body, BIB, lang), lang, "html"),
    htmlPath, alternatePath, lang, description,
    title: `Omar AbedelKader — ${title}`,
    pagetitle: `${title} | Omar AbedelKader`,
    head: headHtml({ htmlPath, alternatePath, lang, title, description, type: "profile" }),
    mainClass: "blog-page short-cv-page",
    mainId: "short-cv",
    afterTitle: `<p class="blog-post-meta">${homeLink(lang, htmlPath)}`
      + pdfLink("cv-short", `short-cv-${lang}.pdf`, french ? "CV court (PDF)" : "Short CV (PDF)")
      + `${pdfLink("cv-full", `cv-${lang}.pdf`, french ? "CV complet (PDF)" : "Full CV (PDF)")}</p>`,
    footerSource: cvSource(lang),
  })];
}

const SIGNING_CERTIFICATE = path.join(DOCS, "cv-signing-certificate.crt");

function signatureMarkdown(lang, htmlPath, fingerprint) {
  const link = (...parts) => relativeUrl(htmlPath, path.join(DOCS, ...parts));
  const [fullEn, fullFr] = [link("cv-full", "cv-en.pdf"), link("cv-full", "cv-fr.pdf")];
  const [shortEn, shortFr] = [link("cv-short", "short-cv-en.pdf"), link("cv-short", "short-cv-fr.pdf")];
  const certificate = relativeUrl(htmlPath, SIGNING_CERTIFICATE);
  if (lang === "fr") {
    return `Les CV en PDF publiés sur ce site sont **signés numériquement** par moi, Omar AbedelKader.
La signature certifie le fichier : aucune modification n’est autorisée après la signature. Si quelqu’un
modifie une copie, même d’un seul caractère, les lecteurs PDF indiquent que la signature n’est plus valide.

## Versions officielles

- CV complet : [français](${fullFr}) · [anglais](${fullEn})
- CV court : [français](${shortFr}) · [anglais](${shortEn})

## Vérifier une copie

1. Ouvrez le PDF dans Adobe Acrobat Reader (ou un autre lecteur qui affiche les signatures) et ouvrez le panneau **Signatures**.
2. Il doit indiquer que le document a été certifié par **Omar AbedelKader** et n’a pas été modifié depuis.
3. Le certificat est le mien, et non celui d’une autorité de certification : le lecteur peut donc dire que l’identité du signataire est inconnue. Pour vérifier qu’il s’agit bien du mien, comparez son empreinte SHA-256 avec celle ci-dessous.

## Certificat

- Signataire : Omar AbedelKader
- Empreinte SHA-256 : \`${fingerprint}\`
- [Télécharger le certificat](${certificate})
`;
  }
  return `The PDF versions of my CV published on this website are **digitally signed** by me, Omar AbedelKader.
The signature certifies the file: no change is allowed after signing. If anyone edits a copy, even a
single character, PDF readers show that the signature is no longer valid.

## Official versions

- Full CV: [English](${fullEn}) · [French](${fullFr})
- Short CV: [English](${shortEn}) · [French](${shortFr})

## Checking a copy

1. Open the PDF in Adobe Acrobat Reader (or another reader that shows signatures) and open the **Signatures** panel.
2. It should say the document was certified by **Omar AbedelKader** and has not been modified since.
3. The certificate is my own, not one issued by a certificate authority, so the reader may say the signer's identity is unknown. To confirm it is mine, compare its SHA-256 fingerprint with the one below.

## Certificate

- Signer: Omar AbedelKader
- SHA-256 fingerprint: \`${fingerprint}\`
- [Download the certificate](${certificate})
`;
}

/** The page behind the link "This PDF is protected" in the CVs. */
async function buildSignaturePage(lang) {
  if (!existsSync(SIGNING_CERTIFICATE)) return [];
  const htmlPath = indexIn(lang, "cv-signature");
  const alternatePath = indexIn(other(lang), "cv-signature");
  const title = lang === "fr" ? "CV signé" : "Signed CV";
  const description = lang === "fr"
    ? "Les CV en PDF d'Omar AbedelKader sont signés numériquement : comment vérifier une copie."
    : "Omar AbedelKader's CV PDFs are digitally signed: how to check a copy.";
  return [await writePage({
    markdown: signatureMarkdown(lang, htmlPath, certificateFingerprint(read(SIGNING_CERTIFICATE))),
    htmlPath, alternatePath, lang, description,
    title: `Omar AbedelKader — ${title}`,
    pagetitle: `${title} | Omar AbedelKader`,
    head: headHtml({ htmlPath, alternatePath, lang, title, description, type: "website" }),
    mainClass: "blog-page",
    mainId: "cv-signature",
    afterTitle: `<p class="blog-post-meta">${homeLink(lang, htmlPath)}</p>`,
    footerSource: cvSource(lang),
  })];
}

// ======================================================
// Blog
// ======================================================

function tagsHtml(tags) {
  if (!tags.length) return "";
  return `<span class="blog-tags">${tags.map((tag) => `<span class="blog-tag">${escapeHtml(tag)}</span>`).join("")}</span>`;
}

const tagSlug = (tag) => sectionSlug(tag) || "tag";

function blogCardHtml(post, indexPath) {
  const search = [post.title, post.description, post.tags.join(" ")].join(" ").toLowerCase();
  return '<article class="blog-card" role="listitem" data-blog-card '
    + `data-year="${post.published.slice(0, 4)}" data-tags="${escapeHtml(post.tags.map(tagSlug).join(" "))}" `
    + `data-search="${escapeHtml(search)}">`
    + `<h3><a href="${escapeHtml(relativeUrl(indexPath, postPath(post)))}">${escapeHtml(post.title)}</a></h3>`
    + `<p class="blog-card-meta"><time datetime="${post.published}">${formatDate(post.published, post.lang)}</time>${tagsHtml(post.tags)}</p>`
    + `<p>${escapeHtml(post.description)}</p></article>`;
}

const BLOG_WORDING = {
  en: {
    description: "Posts by Omar AbedelKader on AI, software engineering, Pharo, and research practice.",
    feed: "Posts on AI, software engineering, Pharo, and research practice.",
    empty: "No blog posts published yet.", noMatches: "No posts match these filters.",
    allYears: "All years", allTags: "All topics", year: "Year", tag: "Topic", result: "Showing",
    singular: "post", plural: "posts", search: "Search", placeholder: "Search posts",
    view: "View", grid: "Grid", list: "List", byYear: "Filter by year", byTag: "Filter by topic",
  },
  fr: {
    description: "Billets d'Omar AbedelKader sur l'IA, le génie logiciel, Pharo et la pratique de la recherche.",
    feed: "Billets sur l'IA, le génie logiciel, Pharo et la pratique de la recherche.",
    empty: "Aucun billet publié pour le moment.", noMatches: "Aucun billet ne correspond à ces filtres.",
    allYears: "Toutes les années", allTags: "Tous les sujets", year: "Année", tag: "Sujet", result: "Affichage de",
    singular: "billet", plural: "billets", search: "Rechercher", placeholder: "Rechercher dans les billets",
    view: "Affichage", grid: "Grille", list: "Liste", byYear: "Filtrer par année", byTag: "Filtrer par sujet",
  },
};

/** [year, posts] groups, in the order of the posts (newest first). */
function postsByYear(posts) {
  const years = new Map();
  for (const post of posts) {
    const year = post.published.slice(0, 4);
    if (!years.has(year)) years.set(year, []);
    years.get(year).push(post);
  }
  return [...years];
}

function blogToolbarHtml(posts, words) {
  const select = (name, label, all, options) => [
    `<select class="blog-filter-select" data-blog-${name}-filter aria-label="${escapeHtml(label)}">`,
    `<option value="all">${escapeHtml(all)}</option>`, ...options, "</select>",
  ];
  const viewButton = (view, label, active) =>
    `<button type="button" class="blog-view-button${active ? " is-active" : ""}" data-blog-view="${view}" `
    + `aria-pressed="${active}">${escapeHtml(label)}</button>`;
  const folded = (tag) => tag.toLowerCase();
  const tags = [...new Set(posts.flatMap((post) => post.tags))].sort((a, b) => (folded(a) < folded(b) ? -1 : 1));
  return [
    '<div class="blog-toolbar">',
    '<label class="blog-search-label">',
    `<span>${escapeHtml(words.search)}</span>`,
    `<input type="search" data-blog-search placeholder="${escapeHtml(words.placeholder)}" autocomplete="off" spellcheck="false" />`,
    "</label>",
    ...select("year", words.byYear, words.allYears,
      postsByYear(posts).map(([year, items]) => `<option value="${year}">${year} (${items.length})</option>`)),
    ...(tags.length ? select("tag", words.byTag, words.allTags, tags.map((tag) =>
      `<option value="${escapeHtml(tagSlug(tag))}" data-label="${escapeHtml(tag)}">`
      + `${escapeHtml(tag)} (${posts.filter((post) => post.tags.includes(tag)).length})</option>`)) : []),
    `<div class="blog-view-toggle" role="group" aria-label="${escapeHtml(words.view)}">`,
    viewButton("grid", words.grid, true), viewButton("list", words.list, false),
    "</div>",
    "</div>",
  ].join("\n");
}

function blogArchiveHtml(posts, htmlPath, words) {
  const sections = postsByYear(posts).map(([year, items]) =>
    `<section class="blog-year-section" data-blog-year-section data-blog-year="${year}" data-count="${items.length}">`
    + `<h2>${year}</h2><div class="blog-index-list" role="list">`
    + `${items.map((post) => blogCardHtml(post, htmlPath)).join("\n")}</div></section>`);
  return `<div class="blog-archive" data-blog-archive data-total="${posts.length}" `
    + `data-year-label="${escapeHtml(words.year)}" data-tag-label="${escapeHtml(words.tag)}" `
    + `data-result-label="${escapeHtml(words.result)}" data-no-matches="${escapeHtml(words.noMatches)}" `
    + `data-singular="${escapeHtml(words.singular)}" data-plural="${escapeHtml(words.plural)}">`
    + `<p class="blog-archive-count" data-blog-count>${escapeHtml(words.result)} ${posts.length} `
    + `${posts.length === 1 ? words.singular : words.plural}</p>`
    + `<div class="blog-archive-years">${sections.join("\n")}</div>`
    + '<p class="blog-empty" data-blog-empty hidden></p>'
    + `${read(path.join(TEMPLATES, "blog-archive.html"))}</div>`;
}

const backLinkHtml = (htmlPath, target, label) =>
  `<p class="blog-back"><a href="${escapeHtml(relativeUrl(htmlPath, target))}">← ${label}</a></p>`;

function buildBlogIndex(posts, lang) {
  const words = BLOG_WORDING[lang];
  const { description } = words;
  const htmlPath = indexIn(lang, "blog");
  const alternatePath = indexIn(other(lang), "blog");
  return writePage({
    markdown: posts.length ? blogArchiveHtml(posts, htmlPath, words) : `<p class="blog-empty">${words.empty}</p>`,
    htmlPath, alternatePath, lang, description,
    title: "Blog",
    pagetitle: "Blog | Omar AbedelKader",
    head: headHtml({ htmlPath, alternatePath, lang, title: "Blog", description, type: "website", feed: feedPath(lang) }),
    mainClass: "blog-index",
    mainId: "blog-index",
    beforeContent: backLinkHtml(htmlPath, indexIn(lang), lang === "fr" ? "Accueil" : "Home"),
    toolbar: posts.length ? blogToolbarHtml(posts, words) : "",
    footerSource: latestBlogSource(posts),
  });
}

function buildBlogPost(post) {
  const { lang, title, description } = post;
  const htmlPath = postPath(post);
  const alternatePath = postPath({ ...post, lang: other(lang) });
  const updated = post.updated
    ? `<span>${lang === "fr" ? "Mis à jour" : "Updated"}: ${formatDate(post.updated, lang)}</span>` : "";
  return writePage({
    markdown: post.body,
    htmlPath, alternatePath, lang, title, description,
    pagetitle: `${title} | Omar AbedelKader`,
    head: headHtml({ htmlPath, alternatePath, lang, title, description, type: "article", feed: feedPath(lang), post }),
    mainClass: "blog-page",
    mainId: "blog-post",
    beforeContent: backLinkHtml(htmlPath, indexIn(lang, "blog"), lang === "fr" ? "Tous les billets" : "All posts"),
    afterTitle: `<div class="blog-post-meta"><time datetime="${post.published}">${formatDate(post.published, lang)}</time>`
      + `${updated}${tagsHtml(post.tags)}</div>`,
    footerSource: post.sourcePath,
  });
}

function writeBlogFeed(posts, lang) {
  const latest = posts[0]?.published ?? isoDate(modifiedDate(SITES.en.source));
  const items = posts.slice(0, BLOG_FEED_LIMIT).map((post) => {
    const link = escapeHtml(absoluteUrl(postPath(post)));
    return `  <item>
    <title>${escapeHtml(post.title)}</title>
    <link>${link}</link>
    <guid isPermaLink="true">${link}</guid>
    <pubDate>${rssDate(post.published)}</pubDate>
    <description>${escapeHtml(post.description)}</description>
  </item>`;
  });
  writeFileSync(feedPath(lang), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>Omar AbedelKader — Blog</title>
  <link>${escapeHtml(absoluteUrl(indexIn(lang, "blog")))}</link>
  <description>${escapeHtml(BLOG_WORDING[lang].feed)}</description>
  <language>${lang}</language>
  <lastBuildDate>${rssDate(latest)}</lastBuildDate>
${items.join("\n")}
</channel>
</rss>
`);
}

async function buildBlog(posts, lang) {
  const folder = path.join(langDir(lang), "blog");
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  await Promise.all([buildBlogIndex(posts, lang), ...posts.map(buildBlogPost)]);
  writeBlogFeed(posts, lang);
}

// ======================================================
// SEO
// ======================================================

function writeSeoFiles(posts, pages) {
  writeFileSync(path.join(DOCS, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`);

  const built = isoDate(modifiedDate(indexIn("en")));
  const entries = [
    [indexIn("en"), built, "monthly", "1.0"],
    [indexIn("fr"), built, "monthly", "0.9"],
    [indexIn("en", "blog"), built, "weekly", "0.8"],
    [indexIn("fr", "blog"), built, "weekly", "0.8"],
    ...pages.map((page) => [page, built, "monthly", "0.6"]),
    ...[...posts.en, ...posts.fr].map((post) => [postPath(post), post.updated ?? post.published, "monthly", "0.7"]),
  ].map(([page, modified, frequency, priority]) => `  <url>
    <loc>${escapeHtml(absoluteUrl(page))}</loc>
    <lastmod>${modified}</lastmod>
    <changefreq>${frequency}</changefreq>
    <priority>${priority}</priority>
  </url>`);
  writeFileSync(path.join(DOCS, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join("\n")}
</urlset>
`);
}

export async function buildWebsite() {
  const posts = collectBlogPosts();
  copyStaticFiles();
  const pages = [];
  for (const lang of LANGUAGES) pages.push(...await buildSite(lang, posts[lang]));
  for (const lang of LANGUAGES) await buildBlog(posts[lang], lang);
  for (const build of [buildShortCvPage, buildSignaturePage]) {
    pages.push(...(await Promise.all(LANGUAGES.map(build))).flat());
  }
  writeSeoFiles(posts, pages);
  writeSearchIndexes();
  writePublicationGraph(BIB, path.join(DOCS, "publication-graph.json"));
  console.log("Site and blog built successfully.");
}

if (isMain(import.meta.url)) await buildWebsite();
