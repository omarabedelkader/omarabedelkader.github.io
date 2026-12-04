"""The one-page CV is generated from the full CV in both languages; no network required."""
from pathlib import Path
import re
import sys
import unittest
from unittest.mock import patch
from tempfile import TemporaryDirectory
from datetime import date

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "build"))
import short_cv  # noqa: E402

ENGLISH = (ROOT / "sources" / "cv.md").read_text(encoding="utf-8")
FRENCH = (ROOT / "sources" / "cv-fr.md").read_text(encoding="utf-8")
ROW_RE = re.compile(r"^- \[[^\]]*\]\{\.cvdate\} ", re.MULTILINE)


class ShortCVTests(unittest.TestCase):
    def setUp(self):
        self.english = short_cv.shorten(ENGLISH, language="en")
        self.french = short_cv.shorten(FRENCH, reference=ENGLISH, language="fr")

    def test_both_languages_have_the_same_rows(self):
        self.assertGreater(len(ROW_RE.findall(self.english)), 10)
        self.assertEqual(len(ROW_RE.findall(self.english)), len(ROW_RE.findall(self.french)))

    def test_sections_use_the_language_of_the_cv(self):
        for slug in ("key-figures", "education", "experience", "publications", "services", "students", "references"):
            self.assertIn(f"## {short_cv.LABELS['en'][slug]}", self.english)
            self.assertIn(f"## {short_cv.LABELS['fr'][slug]}", self.french)

    def test_short_cv_omits_languages_talks_and_volunteering(self):
        self.assertRegex(self.english, r"\d+ publications \(")
        for language, cv in (("en", self.english), ("fr", self.french)):
            for slug in ("languages", "talks", "volunteering"):
                self.assertNotIn(short_cv.LABELS[language][slug], cv)

    def test_publications_are_a_summary_with_the_full_list_link(self):
        publications = self.english.split("## Publications", 1)[1].split("\n## ", 1)[0]
        counts = short_cv.publication_counts("en")
        self.assertIn(f"**{counts}.**", publications)
        self.assertIn("(https://www.omarabedelkader.com/publications.html)", publications)
        self.assertNotIn("[DOI]", publications)
        self.assertFalse(ROW_RE.findall(publications))
        self.assertEqual(self.english.count(counts), 1)

    def test_publication_summary_updates_when_the_bibliography_changes(self):
        with TemporaryDirectory() as directory:
            bib = Path(directory) / "publications.bib"
            bib.write_text('''
@article{existing_paper,
  title = {An existing paper},
  year = {2026},
  keywords = {q2}
}
@article{new_paper,
  title = {A new paper},
  year = {2027},
  keywords = {q2}
}
@inproceedings{unranked_paper,
  title = {An unranked paper},
  year = {2027}
}
''', encoding="utf-8")
            with patch.object(short_cv, "BIB", bib):
                for language, journal_label in [("en", "2 Q2 journals"), ("fr", "2 revues Q2"), ("ar", "2 مجلة Q2")]:
                    summary = "\n".join(short_cv.publication_summary(language))
                    self.assertIn("**3 ", summary)
                    self.assertIn(journal_label, summary)
                    self.assertIn("1 " + short_cv.RANK_LABELS[language]["unranked"], summary)

    def test_age_uses_known_day_or_month_without_printing_birth_date(self):
        with TemporaryDirectory() as directory:
            profile = Path(directory) / "profile.json"
            profile.write_text('{"birth_year": 2001, "birth_month": 12, "birth_day": 15}')
            with patch.object(short_cv, "PROFILE", profile):
                self.assertEqual(short_cv.age_label("en", date(2026, 12, 14)), "24 years old")
                self.assertEqual(short_cv.age_label("en", date(2026, 12, 15)), "25 years old")
                profile.write_text('{"birth_year": 2001, "birth_month": 12, "birth_day": null}')
                self.assertEqual(short_cv.age_label("en", date(2026, 11, 30)), "24 years old")
                self.assertEqual(short_cv.age_label("en", date(2026, 12, 4)), "25 years old")
                self.assertEqual(short_cv.age_label("en", date(2027, 1, 1)), "25 years old")

    def test_supervision_counts_only_documented_students(self):
        en = self.english
        fr = self.french
        self.assertIn("## Supervision\n\n🎓 1 bachelor internship student, 💻 1 GSoC student.", en)
        self.assertIn("## Encadrement\n\n🎓 1 stagiaire de licence, 💻 1 étudiant GSoC.", fr)
        self.assertIn("2 students supervised", en)
        self.assertNotIn("12 autres", fr)
        self.assertNotIn("Mehdi Elkolei", en)
        self.assertNotIn("Srajal Dwivedi", en)

    def test_supervision_counts_refresh_from_source_entries(self):
        students = {"students": ["### 2026", "- A, Bachelor Internship", "- B, Google Summer of Code Internship", "- C, Master Internship"]}
        self.assertEqual(short_cv.supervision_counts(students), {"bachelor_internship": 1, "gsoc": 1, "other_students": 1})
        self.assertIn("👥 1 other student", short_cv.supervision_summary(students, "en"))
        self.assertEqual(short_cv.supervision_summary({}, "en"), "")

    def test_month_dates_preserve_precision_in_each_language(self):
        for value in ("Sept. 2026 - Dec. 2026", "Sept. 2026 - Déc. 2026", "09/2026-12/2026"):
            self.assertEqual(short_cv.month_span(value), "09/2026-12/2026")
        self.assertEqual(short_cv.month_span("Juin 2023 - Août 2023"), "06/2023-08/2023")
        self.assertEqual(short_cv.month_span("2025 - 2027"), "2025-2027")
        self.assertIn("[09/2026-12/2026]{.cvdate}", self.english)
        self.assertIn("[09/2026-06/2027]{.cvdate}", self.english)
        self.assertIn("[09/2025-06/2027]{.cvdate}", self.english)

    def test_references_omit_supervisor_relationships(self):
        refs = self.english.split("## References", 1)[1]
        self.assertNotIn("supervisor", refs)
        self.assertIn("Full Professor", refs)
        self.assertIn("foutse.khomh@polymtl.ca", refs)

    def test_services_keep_rank_and_role_separate(self):
        english = {"services": ["### 2027", "- Shadow PC Member at ICSE'27", "- Junior PC Member at MSR'27", "- PC Member in the Artifact Track at FormaliSE'27"]}
        summary = "\n".join(short_cv.service_summary(english, "en"))
        self.assertIn("1 CORE A* (ICSE 2027, shadow PC)", summary)
        self.assertIn("1 CORE A (MSR 2027, junior PC)", summary)
        self.assertIn("1 Other (FormaliSE 2027, artifact PC)", summary)

    def test_funding_is_inserted_between_awards_and_publications(self):
        with patch.object(short_cv, "funding_rows", return_value=[short_cv.row("2026", "Test grant")]):
            result = short_cv.shorten(ENGLISH)
        self.assertLess(result.index("## Awards"), result.index("## Funding"))
        self.assertLess(result.index("## Funding"), result.index("## Publications"))


if __name__ == "__main__":
    unittest.main()
