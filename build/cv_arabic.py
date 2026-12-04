"""Keep Latin names, identifiers and date ranges ordered within Arabic LaTeX."""
import re

LATIN_RUN = re.compile(r"[A-Za-zÀ-ž0-9]+(?:[ .,:;/’'–—()_\-]+[A-Za-zÀ-ž0-9]+)*")


def latex_text(text: str, escape) -> str:
    parts = []
    end = 0
    for match in LATIN_RUN.finditer(text):
        parts.append(escape(text[end:match.start()]))
        parts.append(r"\textenglish{" + escape(match.group()) + "}")
        end = match.end()
    parts.append(escape(text[end:]))
    return "".join(parts)
