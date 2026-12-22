"""Open publication databases, used when Google Scholar refuses the request.

OpenAlex and HAL both have a public API. Papers are looked up by ORCID (and by
HAL identifier), never by name, so a namesake's paper is not picked up.

OpenAlex works without a key on a small daily budget shared by everyone on the
same network address. Set OPENALEX_API_KEY to use a personal free key instead.
"""
from __future__ import annotations

from dataclasses import dataclass, field
import os
import re
import time
import unicodedata

import requests

ORCID = "0009-0005-1339-5683"
HAL_ID = "omarabedelkader"
OWNER_SURNAME = "abedelkader"

OPENALEX_API = "https://api.openalex.org"
HAL_API = "https://api.archives-ouvertes.fr/search/"
RETRY_PAUSE_SECONDS = 3

# Everything else (datasets, supplementary material, posters, software...) is not a paper.
OPENALEX_PAPER_TYPES = {"article", "conference-paper", "preprint", "review", "book", "book-chapter"}
# A whole proceedings volume is filed under all its authors: it is not one of their papers.
OPENALEX_SKIPPED_RAW_TYPES = {"dataset", "conferenceproceeding", "proceedings", "software"}
HAL_CONFERENCE_TYPES = {"COMM"}
HAL_PAPER_TYPES = {"ART", "COMM", "COUV", "OUV", "OTHER", "UNDEFINED", "PREPRINT"}


class OpenSourceUnavailable(Exception):
    """The API could not be read, or its answer does not have the expected form."""


@dataclass(frozen=True)
class OpenPaper:
    source_id: str
    title: str
    year: str
    authors: tuple[str, ...] = field(default_factory=tuple)
    entry_type: str = "misc"
    venue: str = ""
    doi: str = ""
    url: str = ""
    source: str = ""


def fetch_json(url: str, params: dict[str, str], name: str) -> dict:
    """GET a JSON object. Errors never quote the URL: it can hold the API key, and CI logs are public."""
    error = ""
    for attempt in range(3):
        if attempt:
            time.sleep(RETRY_PAUSE_SECONDS * attempt)
        try:
            response = requests.get(url, params=params, timeout=30)
        except requests.RequestException as exc:
            error = type(exc).__name__
            continue
        if response.status_code == 200:
            try:
                data = response.json()
            except ValueError:
                error = "the answer is not JSON"
                continue
            if isinstance(data, dict):
                return data
            error = "unexpected answer"
            continue
        error = f"HTTP {response.status_code}"
        if 400 <= response.status_code < 500 and response.status_code != 429:
            break
    raise OpenSourceUnavailable(f"{name}: {error}")


def openalex_json(path: str, params: dict[str, str]) -> dict:
    key = os.environ.get("OPENALEX_API_KEY", "").strip()
    return fetch_json(f"{OPENALEX_API}/{path}", {**params, **({"api_key": key} if key else {})}, "OpenAlex")


def clean_doi(value: str | None) -> str:
    doi = re.sub(r"^https?://(?:dx\.)?doi\.org/", "", value or "", flags=re.IGNORECASE)
    return re.sub(r"^10\.48550/arxiv\.", "10.48550/arXiv.", doi, flags=re.IGNORECASE)


def openalex_author(item: dict) -> str:
    """Name as printed on the paper, as "First Last": OpenAlex's own author names have broken accents."""
    name = item.get("raw_author_name") or (item.get("author") or {}).get("display_name") or ""
    if name.count(",") == 1:
        last, first = (part.strip() for part in name.split(","))
        name = f"{first} {last}"
    words = [word.capitalize() if len(word) > 3 and word.isupper() else word for word in name.split()]
    return unicodedata.normalize("NFC", " ".join(words))


def written_by_owner(authors: tuple[str, ...]) -> bool:
    return any(OWNER_SURNAME in author.lower() for author in authors)


def parse_openalex(data: dict) -> list[OpenPaper]:
    if not isinstance(data.get("results"), list):
        raise OpenSourceUnavailable("OpenAlex: no list of works in the answer")
    papers = []
    for work in data["results"]:
        location = work.get("primary_location") or {}
        venue = location.get("source") or {}
        raw_type = (location.get("raw_type") or "").replace("-", "").replace(" ", "").lower()
        authors = tuple(name for item in work.get("authorships") or [] if (name := openalex_author(item)))
        doi = clean_doi(work.get("doi"))
        if (
            work.get("type") not in OPENALEX_PAPER_TYPES
            or raw_type in OPENALEX_SKIPPED_RAW_TYPES
            or work.get("is_retracted")
            or work.get("is_paratext")
            or not work.get("title")
            or not work.get("id")
            or not written_by_owner(authors)
        ):
            continue
        # A repository (arXiv, Zenodo, HAL) says where the file is, not where the paper was published.
        published = venue.get("type") in {"journal", "conference", "book series"}
        entry_type = "misc"
        if published:
            entry_type = "article" if venue["type"] == "journal" else "inproceedings"
        papers.append(
            OpenPaper(
                source_id=work["id"].rsplit("/", 1)[-1],
                title=work["title"],
                year=str(work.get("publication_year") or ""),
                authors=authors,
                entry_type=entry_type,
                # OpenAlex can name any repository that holds a copy of an arXiv paper.
                venue="arXiv" if "/arXiv." in doi and not published else venue.get("display_name") or "",
                doi=doi,
                url=location.get("landing_page_url") or work["id"],
                source=work["id"],
            )
        )
    return papers


def parse_hal(data: dict) -> list[OpenPaper]:
    documents = (data.get("response") or {}).get("docs")
    if not isinstance(documents, list):
        raise OpenSourceUnavailable("HAL: no list of documents in the answer")
    papers = []
    for item in documents:
        authors = tuple(item.get("authFullName_s") or ())
        titles = item.get("title_s") or []
        if item.get("docType_s") not in HAL_PAPER_TYPES or not titles or not item.get("halId_s"):
            continue
        if not written_by_owner(authors):
            continue
        journal, conference = item.get("journalTitle_s") or "", item.get("conferenceTitle_s") or ""
        if journal:
            entry_type, venue = "article", journal
        elif conference and item["docType_s"] in HAL_CONFERENCE_TYPES:
            entry_type, venue = "inproceedings", conference
        else:
            entry_type, venue = "misc", "HAL"
        url = f"https://hal.science/{item['halId_s']}"
        papers.append(
            OpenPaper(
                source_id=item["halId_s"],
                title=titles[0],
                year=str(item.get("producedDateY_i") or ""),
                authors=authors,
                entry_type=entry_type,
                venue=venue,
                doi=clean_doi(item.get("doiId_s")),
                url=url,
                source=url,
            )
        )
    return papers


def openalex_papers() -> list[OpenPaper]:
    return parse_openalex(
        openalex_json("works", {"filter": f"author.orcid:{ORCID}", "per-page": "100", "sort": "publication_date:desc"})
    )


def hal_papers() -> list[OpenPaper]:
    return parse_hal(
        fetch_json(
            HAL_API,
            {
                "q": f"authORCIDIdExt_s:{ORCID} OR authIdHal_s:{HAL_ID}",
                "fl": "halId_s,title_s,docType_s,producedDateY_i,doiId_s,authFullName_s,journalTitle_s,conferenceTitle_s",
                "rows": "100",
                "sort": "producedDate_tdate desc",
                "wt": "json",
            },
            "HAL",
        )
    )


def parse_openalex_metrics(data: dict) -> dict:
    stats = data.get("summary_stats") or {}
    values = {
        "citations": data.get("cited_by_count"),
        "h_index": stats.get("h_index"),
        "i10_index": stats.get("i10_index"),
    }
    if any(type(value) is not int or value < 0 for value in values.values()) or not data.get("id"):
        raise OpenSourceUnavailable("OpenAlex: incomplete author metrics")
    return {"source": data["id"], "source_name": "OpenAlex", **values}


def openalex_metrics() -> dict:
    return parse_openalex_metrics(
        openalex_json(f"authors/orcid:{ORCID}", {"select": "id,cited_by_count,summary_stats"})
    )
