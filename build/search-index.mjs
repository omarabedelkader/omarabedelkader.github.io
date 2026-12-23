// Build a small, language-specific search corpus from the rendered website.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { decodeHTML } from "entities";
import { Parser } from "htmlparser2";
import { DOCS, isMain, read } from "./util.mjs";

const IGNORED_TAGS = new Set(["script", "style", "nav", "header", "footer"]);
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4"]);
const words = (text) => text.split(/\s+/).filter(Boolean);

/** Searchable passages of one page. `site`: the page holds every section of the website as tabs. */
export function searchRecords(html, url, title, site = false) {
  const records = [];
  let inside = false;
  let ignored = 0;
  let heading = null;
  let text = "";
  let section = -1;
  let sectionTitle = "";
  let pages = [];
  let anchor = "";

  const flush = () => {
    const passage = words(text);
    text = "";
    if (!passage.length || (site && section < 0)) return;
    // Short overlapping passages keep the relevant material within the model's
    // token window instead of embedding a whole, truncated page.
    for (let start = 0; start < passage.length; start += 65) {
      records.push({
        title,
        text: passage.slice(start, start + 85).join(" "),
        url: url + (anchor ? `#${anchor}` : ""),
        section: site ? section : null,
        anchor,
      });
      if (start + 85 >= passage.length) break;
    }
  };

  const parser = new Parser({
    onopentag(tag, attributes) {
      if (tag === "main") {
        inside = true;
        pages = JSON.parse(attributes["data-section-pages"] ?? "[]");
      }
      if (!inside) return;
      if (IGNORED_TAGS.has(tag)) ignored += 1;
      if (ignored) return;
      if (HEADING_TAGS.has(tag)) {
        flush();
        heading = { tag, id: attributes.id ?? "", text: "" };
      } else if (!heading) {
        // Text on either side of any tag is kept apart, as in "<b>a</b><i>b</i>".
        text += " ";
      }
    },
    onclosetag(tag) {
      if (!inside) return;
      if (IGNORED_TAGS.has(tag) && ignored) {
        ignored -= 1;
        return;
      }
      if (ignored) return;
      if (heading && tag === heading.tag) {
        const headingTitle = words(heading.text).join(" ");
        anchor = heading.id;
        if (site && tag === "h2") {
          section += 1;
          sectionTitle = headingTitle;
          const route = pages[section];
          url = (url.startsWith("fr/") ? "fr/" : "") + (route && route !== "./" ? route : "index.html");
        }
        title = site && tag !== "h2" && section >= 0 ? `${sectionTitle} — ${headingTitle}` : headingTitle;
        heading = null;
      } else if (tag === "main") {
        flush();
        inside = false;
      } else if (!heading) {
        text += " ";
      }
    },
    ontext(data) {
      if (!inside || ignored) return;
      if (heading) heading.text += data;
      else text += data;
    },
  });
  parser.end(html);
  return records;
}

export function writeSearchIndexes(docs = DOCS) {
  for (const lang of ["en", "fr"]) {
    const base = lang === "fr" ? path.join(docs, "fr") : docs;
    const blog = path.join(base, "blog");
    const posts = existsSync(blog) ? readdirSync(blog).sort() : [];
    const home = path.join(base, "index.html");
    const pages = [
      home, ...posts.map((post) => path.join(blog, post, "index.html")),
      path.join(base, "cv-short", "index.html"), path.join(base, "cv-signature", "index.html"),
    ];
    const documents = pages.filter((page) => existsSync(page)).flatMap((page) => {
      const source = read(page);
      const heading = /<h1\b[^>]*>(.*?)<\/h1>/s.exec(source);
      const title = heading ? words(decodeHTML(heading[1].replace(/<[^>]+>/g, ""))).join(" ") : "CV";
      return searchRecords(source, path.relative(docs, page).split(path.sep).join("/"), title, page === home);
    });
    const version = createHash("sha256").update(JSON.stringify(documents)).digest("hex").slice(0, 16);
    writeFileSync(path.join(docs, `search-index-${lang}.json`), JSON.stringify({ version, lang, documents }));
  }
}

if (isMain(import.meta.url)) writeSearchIndexes();
