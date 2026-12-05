from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "build"))
from publication_graph import make_publication_graph
from publications import _parse_bib_entries


class PublicationGraphTests(unittest.TestCase):
    def test_real_bibliography_preserves_papers_and_resolves_unique_surname(self):
        entries = _parse_bib_entries((Path(__file__).resolve().parents[1] / "resources/publications.bib").read_text())
        graph = make_publication_graph(entries)
        papers = [n for n in graph["nodes"] if n["type"] == "paper"]
        self.assertEqual(len(papers), len(entries))
        names = [n["label"] for n in graph["nodes"] if n["type"] == "author"]
        self.assertEqual(sum("Zaitsev" in name for name in names), 1)
        self.assertEqual(sum("abedelkader" in name.lower() for name in names), 1)
        ids = {n["id"] for n in graph["nodes"]}
        self.assertEqual(len(ids), len(graph["nodes"]))
        self.assertTrue(all(e["source"] in ids and e["target"] in ids for e in graph["edges"]))
        self.assertEqual(len({(e["source"], e["target"]) for e in graph["edges"]}), len(graph["edges"]))

    def test_ambiguous_surnames_are_not_merged(self):
        entries = [{"key": "a", "author": "Smith, Alice and Smith, Bob and Smith", "title": "Test"}]
        graph = make_publication_graph(entries)
        self.assertEqual(len([n for n in graph["nodes"] if n["type"] == "author"]), 3)

    def test_relationships_are_grounded_and_links_are_safe(self):
        entry = {"key": "a", "title": "Code Completion in Pharo", "author": "Doe, Jane",
                 "booktitle": "Conference", "keywords": "q2, imaginary topic", "url": "javascript:alert(1)"}
        graph = make_publication_graph([entry])
        topics = {n["label"] for n in graph["nodes"] if n["type"] == "topic"}
        self.assertEqual(topics, {"Pharo", "Code completion"})
        self.assertEqual(graph["nodes"][0]["url"], "")
        self.assertEqual({e["relation"] for e in graph["edges"]}, {"authored_by", "about", "published_in"})
        self.assertEqual(make_publication_graph([]), {"nodes": [], "edges": []})


if __name__ == "__main__":
    unittest.main()
