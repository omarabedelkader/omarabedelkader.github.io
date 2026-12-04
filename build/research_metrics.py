"""Refresh dated, all-time Scholar metrics; retain the last observation on failure."""
from datetime import date
from html import unescape
import argparse
import json
from pathlib import Path
import re

import requests

METRICS = Path(__file__).resolve().parents[1] / "resources" / "research-metrics.json"
SCHOLAR_URL = "https://scholar.google.com/citations?user=Wl01zhQAAAAJ&hl=en"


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


def save_metrics(html: str, output: Path = METRICS) -> dict:
    values = parse_metrics(html)
    observation = {"source": SCHOLAR_URL, "checked_on": date.today().isoformat(), **values}
    output.write_text(json.dumps(observation, indent=2) + "\n", encoding="utf-8")
    return observation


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
        print(f"Warning: {error}; retaining the last dated metrics, if any.")


if __name__ == "__main__":
    main()
