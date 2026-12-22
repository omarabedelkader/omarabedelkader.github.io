"""Refresh dated, all-time citation metrics.

Google Scholar comes first. When it refuses the request, its last figures stay
for MAX_AGE_DAYS, then OpenAlex replaces them under its own name: the two count
citations differently, so the CV must not jump from one to the other every day.
"""
from datetime import date
from html import unescape
import argparse
import json
from pathlib import Path
import re

import requests

from open_sources import OpenSourceUnavailable, openalex_metrics

METRICS = Path(__file__).resolve().parents[1] / "resources" / "research-metrics.json"
SCHOLAR_URL = "https://scholar.google.com/citations?user=Wl01zhQAAAAJ&hl=en"
MAX_AGE_DAYS = 30
# Unchanged figures get a new date at most this often. Without it, every CI run
# would publish new CVs only to change the date.
REFRESH_DATE_DAYS = 7


def parse_metrics(html: str) -> dict[str, int]:
    table = re.search(r'<table\b[^>]*\bid=["\']gsc_rsb_st["\'][^>]*>(.*?)</table>', html, re.S)
    if not table:
        raise ValueError("Google Scholar metrics table unavailable")
    names = {"Citations": "citations", "h-index": "h_index", "i10-index": "i10_index"}
    result = {}
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table[1], re.S):
        cells = [unescape(re.sub(r"<[^>]+>", "", cell)).strip()
                 for cell in re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.S)]
        if len(cells) >= 2 and cells[0] in names:
            value = cells[1].replace(",", "")
            if not value.isdigit():
                raise ValueError(f"Invalid Scholar value for {cells[0]}")
            result[names[cells[0]]] = int(value)
    if set(result) != set(names.values()):
        raise ValueError("Incomplete Google Scholar metrics")
    return result


def load_metrics(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def age_in_days(metrics: dict) -> int | None:
    try:
        return (date.today() - date.fromisoformat(metrics["checked_on"])).days
    except (KeyError, TypeError, ValueError):
        return None


def write_metrics(values: dict, output: Path) -> dict:
    previous = load_metrics(output)
    age = age_in_days(previous)
    if age is not None and age < REFRESH_DATE_DAYS and all(previous.get(name) == value for name, value in values.items()):
        return previous
    observation = {**values, "checked_on": date.today().isoformat()}
    output.write_text(json.dumps(observation, indent=2) + "\n", encoding="utf-8")
    return observation


def save_metrics(html: str, output: Path = METRICS) -> dict:
    return write_metrics({"source": SCHOLAR_URL, "source_name": "Google Scholar", **parse_metrics(html)}, output)


def save_backup_metrics(output: Path = METRICS) -> dict | None:
    """Use OpenAlex, unless the saved Google Scholar figures are recent enough to keep."""
    previous = load_metrics(output)
    age = age_in_days(previous)
    if previous.get("source_name", "Google Scholar") == "Google Scholar" and age is not None and age <= MAX_AGE_DAYS:
        return None
    return write_metrics(openalex_metrics(), output)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, help="Read an already downloaded Scholar profile")
    args = parser.parse_args()
    try:
        if args.html:
            raw = args.html.read_bytes()
            charset = re.search(rb'charset=["\']?([\w-]+)', raw)
            html = raw.decode(charset[1].decode("ascii") if charset else "utf-8")
        else:
            response = requests.get(SCHOLAR_URL, timeout=25)
            response.raise_for_status()
            html = response.text
        print("Scholar metrics:", save_metrics(html))
    except (requests.RequestException, ValueError) as error:
        print(f"Warning: {error}")
        if args.html:
            return
        try:
            backup = save_backup_metrics()
        except OpenSourceUnavailable as backup_error:
            print(f"Warning: {backup_error}; retaining the last dated metrics, if any.")
            return
        print("OpenAlex metrics:" if backup else "Recent Google Scholar metrics kept.", backup or "")


if __name__ == "__main__":
    main()
