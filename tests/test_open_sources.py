from datetime import date, timedelta
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

BUILD = Path(__file__).resolve().parents[1] / "build"
sys.path.insert(0, str(BUILD))
import open_sources
import research_metrics
from publications import _parse_bib_entries

if "sync_updates" in sys.modules:
    sync_updates = sys.modules["sync_updates"]
else:
    spec = spec_from_file_location("sync_updates", BUILD / "sync-updates.py")
    sync_updates = module_from_spec(spec)
    sys.modules["sync_updates"] = sync_updates
    spec.loader.exec_module(sync_updates)


def work(**changes):
    base = {
        "id": "https://openalex.org/W1", "title": "A New Paper", "type": "article", "publication_year": 2026,
        "doi": "https://doi.org/10.1000/x", "authorships": [
            {"author": {"display_name": "Omar AbedelKader"}}, {"author": {"display_name": "Ada Lovelace"}}],
        "primary_location": {"raw_type": "journal-article", "source": {"type": "journal", "display_name": "Some Journal"}},
    }
    return {**base, **changes}


def sync(papers, bib="", state=None):
    state = {} if state is None else state
    texts, report = {sync_updates.BIB_FILE: bib}, sync_updates.Report()
    sync_updates.import_open_papers("OpenAlex", papers, state, texts, report)
    return texts[sync_updates.BIB_FILE], report, state


class OpenAlexTests(unittest.TestCase):
    def test_keeps_papers_only(self):
        proceedings = {"raw_type": "ConferenceProceeding", "source": {"type": "repository"}}
        rejected = [
            work(type="dataset"), work(type="supplementary-materials"), work(is_retracted=True), work(title=None),
            work(type="conference-paper", primary_location=proceedings),
            work(authorships=[{"author": {"display_name": "Someone Else"}}]),
        ]
        papers = open_sources.parse_openalex({"results": [*rejected, work()]})
        self.assertEqual([(p.title, p.entry_type, p.doi) for p in papers], [("A New Paper", "article", "10.1000/x")])

    def test_author_names_are_cleaned(self):
        names = {"ABEDELKADER, Omar": "Omar Abedelkader", "Ste\u0301phane Ducasse": "Stéphane Ducasse", "Ada Lovelace": "Ada Lovelace"}
        for raw, expected in names.items():
            self.assertEqual(open_sources.openalex_author({"raw_author_name": raw}), expected)

    def test_a_repository_is_not_a_venue(self):
        arxiv = {"raw_type": "text", "source": {"type": "repository", "display_name": "arXiv"}}
        [paper] = open_sources.parse_openalex(
            {"results": [work(type="preprint", doi="https://doi.org/10.48550/arxiv.2601.1", primary_location=arxiv)]})
        self.assertEqual((paper.entry_type, paper.doi), ("misc", "10.48550/arXiv.2601.1"))

    def test_key_never_reaches_the_error_message(self):
        with patch.dict("os.environ", {"OPENALEX_API_KEY": "secret-key"}), \
             patch.object(open_sources.requests, "get", return_value=Mock(status_code=403)) as get:
            with self.assertRaises(open_sources.OpenSourceUnavailable) as caught:
                open_sources.openalex_papers()
        self.assertEqual(get.call_args.kwargs["params"]["api_key"], "secret-key")
        self.assertNotIn("secret-key", str(caught.exception))


class HalTests(unittest.TestCase):
    def test_reads_papers_and_skips_other_documents(self):
        paper = {"halId_s": "hal-1", "title_s": ["T"], "docType_s": "COMM", "conferenceTitle_s": "ICSE",
                 "producedDateY_i": 2026, "authFullName_s": ["Omar Abedelkader"]}
        found = open_sources.parse_hal({"response": {"docs": [paper, {**paper, "docType_s": "SOFTWARE"}]}})
        self.assertEqual([(p.source_id, p.entry_type, p.venue) for p in found], [("hal-1", "inproceedings", "ICSE")])


class ImportTests(unittest.TestCase):
    papers = open_sources.parse_openalex({"results": [work()]})

    def test_new_paper_is_added_once(self):
        bib, report, state = sync(self.papers)
        [entry] = _parse_bib_entries(bib)
        self.assertEqual(entry["title"], "A New Paper")
        self.assertIn("AbedelKader, Omar and Lovelace, Ada", bib)
        self.assertEqual(len(report.added), 1)
        again, report, _ = sync(self.papers, bib, state)
        self.assertEqual((again, report.added), (bib, []))

    def test_known_title_is_not_duplicated(self):
        known = "@article{mine,\n  title = {A new paper},\n  year = {2026}\n}\n"
        bib, _, state = sync(self.papers, known)
        self.assertEqual(bib, known)
        self.assertEqual(state["openalex"]["W1"]["bibkey"], "mine")

    def test_one_source_down_does_not_stop_the_other(self):
        report = sync_updates.Report()
        with patch.object(sync_updates, "openalex_papers", side_effect=open_sources.OpenSourceUnavailable("OpenAlex: HTTP 429")), \
             patch.object(sync_updates, "hal_papers", return_value=[]):
            sync_updates.sync_open_sources({}, {sync_updates.BIB_FILE: ""}, report)
        self.assertEqual((report.checked, len(report.warnings)), (["HAL"], 1))


class BackupMetricsTests(unittest.TestCase):
    openalex = {"source": "https://openalex.org/A1", "source_name": "OpenAlex", "citations": 7, "h_index": 2, "i10_index": 0}

    def run_backup(self, saved):
        with TemporaryDirectory() as directory, \
             patch.object(research_metrics, "openalex_metrics", return_value=dict(self.openalex)):
            path = Path(directory) / "metrics.json"
            path.write_text(json.dumps(saved))
            result = research_metrics.save_backup_metrics(path)
            return result, json.loads(path.read_text())

    def test_recent_scholar_figures_are_kept(self):
        saved = {"citations": 6, "checked_on": (date.today() - timedelta(days=30)).isoformat()}
        self.assertEqual(self.run_backup(saved), (None, saved))

    def test_old_scholar_figures_are_replaced_under_the_openalex_name(self):
        saved = {"citations": 6, "checked_on": (date.today() - timedelta(days=31)).isoformat()}
        _, written = self.run_backup(saved)
        self.assertEqual(written, {**self.openalex, "checked_on": date.today().isoformat()})

    def test_unchanged_figures_do_not_get_a_new_date_every_run(self):
        saved = {**self.openalex, "checked_on": (date.today() - timedelta(days=6)).isoformat()}
        self.assertEqual(self.run_backup(saved)[1], saved)
        saved["checked_on"] = (date.today() - timedelta(days=7)).isoformat()
        self.assertEqual(self.run_backup(saved)[1]["checked_on"], date.today().isoformat())

    def test_incomplete_answer_is_refused(self):
        with self.assertRaises(open_sources.OpenSourceUnavailable):
            open_sources.parse_openalex_metrics({"id": "x", "cited_by_count": 3})


if __name__ == "__main__":
    unittest.main()
