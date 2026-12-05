import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "build"))
from search_index import SearchPage, write_search_indexes


class SearchIndexTests(unittest.TestCase):
    def test_sections_links_and_excluded_chrome(self):
        page = SearchPage("fr/index.html", "Omar", site=True)
        page.feed('''<main data-section-pages='["./", "teaching.html"]'>
        <header>Ignore navigation</header><p>Ignore preamble</p>
        <h2 id="apropos">À propos</h2><h3 id="bio">Biographie</h3><p>IA &amp; logiciels</p>
        <h2 id="enseignement">Enseignement</h2><p>Cours à Lille</p><script>ignore()</script></main>''')
        self.assertEqual([r["url"] for r in page.records], ["fr/index.html#bio", "fr/teaching.html#enseignement"])
        self.assertEqual([r["section"] for r in page.records], [0, 1])
        self.assertNotIn("Ignore", str(page.records))
        self.assertNotIn("ignore()", str(page.records))
        self.assertIn("IA & logiciels", page.records[0]["text"])

    def test_long_passages_preserve_tail_and_overlap(self):
        page = SearchPage("blog/001/index.html", "A post")
        page.feed("<main><p>" + " ".join(f"word{i}" for i in range(200)) + "</p></main>")
        self.assertEqual(len(page.records), 3)
        self.assertIn("word199", page.records[-1]["text"])
        self.assertIn("word65", page.records[0]["text"])
        self.assertIn("word65", page.records[1]["text"])

    def test_blog_title_language_and_content_invalidation(self):
        with tempfile.TemporaryDirectory() as tmp:
            docs = Path(tmp)
            post = docs / "blog/001/index.html"
            post.parent.mkdir(parents=True)
            post.write_text('<main><header><h1>Models &amp; tools</h1></header><p>Training in Pharo</p></main>')
            write_search_indexes(docs)
            first = json.loads((docs / "search-index-en.json").read_text())
            self.assertEqual(first["documents"][0]["title"], "Models & tools")
            self.assertIsNone(first["documents"][0]["section"])
            self.assertFalse(json.loads((docs / "search-index-fr.json").read_text())["documents"])
            write_search_indexes(docs)
            self.assertEqual(first, json.loads((docs / "search-index-en.json").read_text()))
            post.write_text(post.read_text().replace("Training", "Inference"))
            write_search_indexes(docs)
            self.assertNotEqual(first["version"], json.loads((docs / "search-index-en.json").read_text())["version"])


if __name__ == "__main__":
    unittest.main()
