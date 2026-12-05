"""Build a small, language-specific search corpus from the rendered website."""
from hashlib import sha256
from html import unescape
from html.parser import HTMLParser
import json
from pathlib import Path
import re


class SearchPage(HTMLParser):
    def __init__(self, url, title, site=False):
        super().__init__(convert_charrefs=True)
        self.url, self.title, self.site = url, title, site
        self.inside = False
        self.ignored = 0
        self.heading = None
        self.parts = []
        self.records = []
        self.section = -1
        self.pages = []
        self.anchor = ""

    def flush(self):
        text = re.sub(r"\s+", " ", " ".join(self.parts)).strip()
        self.parts = []
        if not text or (self.site and self.section < 0):
            return
        words = text.split()
        # Short overlapping passages keep the relevant material within the model's
        # token window instead of embedding a whole, truncated page.
        for start in range(0, len(words), 65):
            self.records.append({
                "title": self.title,
                "text": " ".join(words[start:start + 85]),
                "url": self.url + ("#" + self.anchor if self.anchor else ""),
                "section": self.section if self.site else None,
                "anchor": self.anchor,
            })
            if start + 85 >= len(words):
                break

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "main":
            self.inside = True
            self.pages = json.loads(attrs.get("data-section-pages", "[]"))
        if not self.inside:
            return
        if tag in {"script", "style", "nav", "header", "footer"}:
            self.ignored += 1
        if self.ignored:
            return
        if tag in {"h1", "h2", "h3", "h4"}:
            self.flush()
            self.heading = {"tag": tag, "id": attrs.get("id", ""), "text": []}
        elif tag in {"p", "li", "br", "div", "tr"}:
            self.parts.append(" ")

    def handle_endtag(self, tag):
        if not self.inside:
            return
        if tag in {"script", "style", "nav", "header", "footer"} and self.ignored:
            self.ignored -= 1
            return
        if self.ignored:
            return
        if self.heading and tag == self.heading["tag"]:
            title = " ".join("".join(self.heading["text"]).split())
            self.anchor = self.heading["id"]
            if self.site and tag == "h2":
                self.section += 1
                self.section_title = title
                prefix = "fr/" if self.url.startswith("fr/") else ""
                route = self.pages[self.section] if self.section < len(self.pages) else None
                self.url = prefix + (route if route and route != "./" else "index.html")
            self.title = (self.section_title + " — " + title
                          if self.site and tag != "h2" and self.section >= 0 else title)
            self.heading = None
        elif tag == "main":
            self.flush()
            self.inside = False
        elif tag in {"p", "li", "div", "tr"}:
            self.parts.append(" ")

    def handle_data(self, data):
        if self.inside and not self.ignored:
            if self.heading:
                self.heading["text"].append(data)
            else:
                self.parts.append(data)


def write_search_indexes(docs: Path):
    for lang in ("en", "fr"):
        base = docs / "fr" if lang == "fr" else docs
        pages = [base / "index.html", *sorted((base / "blog").glob("*/index.html")),
                 base / "cv-short/index.html", base / "cv-signature/index.html"]
        records = []
        for page in pages:
            if not page.exists():
                continue
            source = page.read_text(encoding="utf-8")
            heading = re.search(r"<h1\b[^>]*>(.*?)</h1>", source, re.DOTALL)
            title = unescape(re.sub(r"<[^>]+>", "", heading[1])) if heading else "CV"
            parser = SearchPage(page.relative_to(docs).as_posix(), " ".join(title.split()), page == base / "index.html")
            parser.feed(source)
            records.extend(parser.records)
        payload = json.dumps(records, ensure_ascii=False, separators=(",", ":"))
        index = {"version": sha256(payload.encode()).hexdigest()[:16], "lang": lang, "documents": records}
        (docs / f"search-index-{lang}.json").write_text(
            json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    write_search_indexes(Path(__file__).resolve().parents[1] / "docs")
