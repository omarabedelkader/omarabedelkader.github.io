"""Generate an evidence-based graph from the same bibliography as the publication list."""
from collections import defaultdict
import json
from pathlib import Path
import re
import unicodedata

from publications import _parse_bib_entries, _link_target


def identity(value):
    return " ".join("".join(c for c in unicodedata.normalize("NFD", value)
                            if unicodedata.category(c) != "Mn").casefold().split())


# Bibliography keywords encode venue rankings (A, C, Q2), not research topics.
# Only attach these topics when their terms actually occur in a paper's title.
TOPICS = (
    ("completion", "Code completion", "Complétion de code", r"\bcode completion\b"),
    ("pharo", "Pharo", "Pharo", r"\bpharo\b"),
    ("llm", "Large language models", "Grands modèles de langage", r"\b(?:llms?|large language models?)\b"),
    ("ux", "User experience", "Expérience utilisateur", r"\b(?:ux|user experience)\b"),
    ("context", "Repository context", "Contexte du dépôt", r"\b(?:repository|package|scoping)\b"),
)


def make_publication_graph(entries):
    nodes, edges = {}, []
    surnames = defaultdict(set)
    names = {}
    for entry in entries:
        for name in re.split(r"\s+and\s+", entry.get("author", "")):
            name = name.strip()
            if not name:
                continue
            key = identity(name)
            names.setdefault(key, name)
            if "," in name:
                surnames[identity(name.split(",")[0])].add(key)

    def author_node(raw):
        key = identity(raw)
        # Expand a surname-only entry only when the bibliography is unambiguous.
        if "," not in raw and len(surnames[key]) == 1:
            key = next(iter(surnames[key]))
        name = names[key]
        label = " ".join(reversed([part.strip() for part in name.split(",", 1)]))
        node = {"id": "author:" + key, "type": "author", "label": label}
        nodes.setdefault(node["id"], node)
        return node["id"]

    for entry in entries:
        paper_id = "paper:" + entry["key"]
        target = _link_target(entry.get("doi") or entry.get("url") or "")
        nodes[paper_id] = {
            "id": paper_id, "type": "paper", "label": entry.get("title", ""),
            "year": entry.get("year", ""),
            "url": target if target.startswith(("https://", "http://")) else "",
        }
        author_ids = set()
        for raw in re.split(r"\s+and\s+", entry.get("author", "")):
            if raw.strip():
                author_ids.add(author_node(raw.strip()))
        for author_id in sorted(author_ids):
            edges.append({"source": paper_id, "target": author_id, "relation": "authored_by"})
        venue = entry.get("journal") or entry.get("booktitle")
        if venue:
            venue_id = "venue:" + identity(venue)
            nodes.setdefault(venue_id, {"id": venue_id, "type": "venue", "label": venue})
            edges.append({"source": paper_id, "target": venue_id, "relation": "published_in"})
        for key, en, fr, pattern in TOPICS:
            if re.search(pattern, entry.get("title", ""), re.IGNORECASE):
                topic_id = "topic:" + key
                nodes.setdefault(topic_id, {"id": topic_id, "type": "topic", "label": en, "label_fr": fr})
                edges.append({"source": paper_id, "target": topic_id, "relation": "about"})
    return {"nodes": list(nodes.values()), "edges": edges}


def write_publication_graph(bib_path: Path, output: Path):
    graph = make_publication_graph(_parse_bib_entries(bib_path.read_text(encoding="utf-8")))
    output.write_text(json.dumps(graph, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    write_publication_graph(root / "resources/publications.bib", root / "docs/publication-graph.json")
