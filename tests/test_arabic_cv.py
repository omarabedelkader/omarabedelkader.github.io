"""Arabic CV coverage: source parity, generated data and bidirectional layout."""
from pathlib import Path
import re
import sys
import unittest

import pypandoc

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "build"))
import short_cv
from teaching import inject_teaching
from cv_arabic import latex_text


class ArabicCVTests(unittest.TestCase):
    def test_supervision_emojis_render_as_pdf_icons_with_punctuation(self):
        latex = pypandoc.convert_text("## Encadrement (🎓 1 stagiaire, 💻 1 étudiant GSoC)", "latex", format="md",
            extra_args=["--metadata=lang=fr-FR", f"--lua-filter={ROOT / 'resources/cv-indent.lua'}"])
        self.assertNotIn("🎓", latex)
        self.assertNotIn("💻", latex)
        self.assertIn(r"\faIcon{graduation-cap}", latex)
        self.assertIn(r"\faIcon{laptop}", latex)

    def test_short_cv_retains_all_rows_in_arabic(self):
        # Paired fixtures: source files may legitimately differ before run.sh translates them.
        en = "## Interests: AI\n## About Me\n### Awards:\n- Best Paper Award, 2025\n## Education\n- **Ph.D.** · *2024 - 2027*  \n  University of Lille\n## Professional Experience\n- **Intern** · *2023*  \n  INERIS\n## Services\n### 2026\n- Committee member\n## Languages\n- French and English\n"
        source = "## الاهتمامات: الذكاء الاصطناعي\n## نبذة عني\n### الجوائز:\n- جائزة أفضل ورقة بحثية، 2025\n## التعليم\n- **دكتوراه** · *2024 - 2027*  \n  جامعة ليل\n## الخبرة المهنية\n- **متدرب** · *2023*  \n  INERIS\n## الأنشطة المهنية\n### 2026\n- عضو لجنة\n## اللغات\n- الفرنسية والإنجليزية\n"
        ar = short_cv.shorten(source, reference=en, language="ar")
        english = short_cv.shorten(en)
        self.assertEqual(ar.count("{.cvdate}"), english.count("{.cvdate}"))
        for key in ("key-figures", "education", "experience", "publications", "references"):
            self.assertIn("## " + short_cv.LABELS["ar"][key], ar)
        self.assertIn(f"{short_cv.hours_text(short_cv.total_hours(), 'ar')} ساعة تدريس", ar)
        self.assertNotIn("**اللغات:**", ar)

    def test_teaching_has_arabic_labels_and_ltr_numbers(self):
        latex = inject_teaching("{{TEACHING_FROM_DATA}}", "ar", output="latex")
        self.assertIn("إجمالي ساعات التدريس", latex)
        self.assertIn("قواعد البيانات المتقدمة", latex)
        self.assertIn(r"\textenglish{" + str(short_cv.total_hours()) + "}", latex)
        self.assertIn(r"\textenglish{MH-112350}", latex)

    def test_latin_names_dates_and_arabic_punctuation_are_isolated(self):
        result = pypandoc.convert_text("أشرفت على Mehdi Elkolei، في Pharo عام 2026.", "latex", format="md",
            extra_args=[f"--lua-filter={ROOT / 'resources/cv-ar.lua'}"])
        self.assertIn(r"\textenglish{Mehdi Elkolei}،", result)
        self.assertIn(r"\textenglish{Pharo}", result)
        self.assertIn(r"، في \textenglish{Pharo} عام ", re.sub(r"\s+", " ", result))
        self.assertNotIn(r"Elkolei،}", result)
        self.assertEqual(latex_text("سبتمبر 2023 - 2024", lambda s: s),
                         r"سبتمبر \textenglish{2023 - 2024}")

    def test_sentence_punctuation_stays_outside_latin_runs(self):
        def convert(markdown):
            latex = pypandoc.convert_text(markdown, "latex", format="md",
                extra_args=[f"--lua-filter={ROOT / 'resources/cv-ar.lua'}"])
            return re.sub(r"\s+", " ", latex).strip()
        self.assertEqual(convert("مباشرة من بيئة Pharo."), r"مباشرة من بيئة \textenglish{Pharo}.")
        self.assertEqual(convert("ESUG 2026: Pharo-LLM: بناء"), r"\textenglish{ESUG 2026: Pharo-LLM}: بناء")
        self.assertIn(r"مشاريع (\textenglish{ChatPharo}", convert("مشاريع (ChatPharo و"))
        # A bracket matched inside the Latin phrase stays with it; a rank keeps its star.
        self.assertIn(r"\textenglish{(L1--L3)}.", convert("المتطلبات (L1--L3)."))
        self.assertIn(r"\textenglish{1 CORE A*}", convert("1 CORE A* — ICSE"))

    def test_short_cv_uses_arabic_commas_and_roles(self):
        en = "## Services\n### 2027\n- Shadow PC Member at ICSE'27\n## Students\n### 2026\n- A, Bachelor Internship\n"
        ar = "## الأنشطة المهنية\n### 2027\n- عضو لجنة البرنامج الموازية في ICSE'27\n## الإشراف على الطلاب\n### 2026\n- أ، تدريب بكالوريوس\n"
        short = short_cv.shorten(ar, reference=en, language="ar")
        self.assertIn("ICSE 2027، عضو لجنة البرنامج الموازية", short)
        self.assertNotIn("shadow PC", short)
        self.assertNotIn("**, ", short)


if __name__ == "__main__":
    unittest.main()
