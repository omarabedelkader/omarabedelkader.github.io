"""Derive the one-page CV from the full CV.

The short CV is never edited by hand: it is rebuilt from `sources/cv.md` (and
its French translation), `resources/publications.bib` and
`resources/teaching.json` on every run, so it always follows the full CV.

It is a summary rather than a cut-down copy: a line of key figures, then each
section as dated rows (a narrow date column and one line of text per row),
in the spirit of a classic academic CV.
"""
from __future__ import annotations

from collections import Counter
from datetime import date
from decimal import Decimal
import json
from pathlib import Path
import re
import unicodedata

from publications import _parse_bib_entries, _publication_rank
from teaching import teaching_rows
from cv_arabic import latex_text as arabic_latex_text

ROOT = Path(__file__).resolve().parents[1]
BIB = ROOT / "resources" / "publications.bib"
# People who can vouch for the work, listed at the end of the short CV only.
REFERENCES = ROOT / "resources" / "references.json"
PROFILE = ROOT / "resources" / "profile.json"
FUNDING = ROOT / "resources" / "funding.json"
SERVICE_RANKS = ROOT / "resources" / "service-ranks.json"
METRICS = ROOT / "resources" / "research-metrics.json"

H2_RE = re.compile(r"^##\s+(.+?)\s*$")
H3_RE = re.compile(r"^###\s+(.+?)\s*$")
BULLET_RE = re.compile(r"^[-+]\s+(.*\S)\s*$")
EMPTY_LINK_RE = re.compile(r"\s*\[[^\]]*\]\(\s*\)")
YEAR_RE = re.compile(r"\b(?:19|20)\d{2}\b")
ENTRY_RE = re.compile(
    r"^- \*\*(?P<role>.+?)\*\*(?: · \*(?P<dates>.+?)\*)?[ \t]*\n"
    r"[ \t]+(?P<organization>[^\n]+)"
    r"(?P<details>(?:\n[ \t]+[-+][ \t]+[^\n]+)*)",
    re.MULTILINE,
)
DETAIL_RE = re.compile(r"^[ \t]+[-+][ \t]+(.+)$", re.MULTILINE)

LABELS = {
    "ar": {
        "key-figures": "أرقام رئيسية", "education": "التعليم",
        "experience": "الخبرة المهنية", "awards": "الجوائز", "funding": "التمويل",
        "publications": "المنشورات العلمية", "services": "الأنشطة المهنية",
        "teaching": "التدريس", "students": "الإشراف على الطلاب",
        "talks": "المحاضرات", "volunteering": "التطوع",
        "languages": "اللغات", "references": "المراجع",
    },
    "en": {
        "key-figures": "Key figures",
        "education": "Education",
        "experience": "Professional Experience",
        "awards": "Awards",
        "funding": "Funding",
        "publications": "Publications",
        "services": "Services",
        "teaching": "Teaching",
        "students": "Supervision",
        "talks": "Talks",
        "volunteering": "Volunteering",
        "languages": "Languages",
        "references": "References",
    },
    "fr": {
        "key-figures": "Chiffres clés",
        "education": "Formation",
        "experience": "Expériences professionnelles",
        "awards": "Distinctions",
        "funding": "Financements",
        "publications": "Publications",
        "services": "Activités professionnelles",
        "teaching": "Enseignement",
        "students": "Encadrement",
        "talks": "Présentations",
        "volunteering": "Bénévolat",
        "languages": "Langues",
        "references": "Références",
    },
}

RANK_LABELS = {
    "ar": {"a": "CORE A", "b": "CORE B", "c": "CORE C",
           **{f"q{i}": f"مجلة Q{i}" for i in range(1, 5)}, "unranked": "أخرى"},
    "en": {"a": "CORE A", "b": "CORE B", "c": "CORE C", "q1": "Q1 journal", "q2": "Q2 journal",
           "q3": "Q3 journal", "q4": "Q4 journal", "unranked": "Other"},
    "fr": {"a": "CORE A", "b": "CORE B", "c": "CORE C", "q1": "Revue Q1", "q2": "Revue Q2",
           "q3": "Revue Q3", "q4": "Revue Q4", "unranked": "Autre"},
}
RANK_ORDER = ("a", "b", "c", "q1", "q2", "q3", "q4", "unranked")
# English and French keep the field's "shadow PC" jargon; Arabic uses the full CV's wording.
SERVICE_ROLES_AR = {
    "shadow": "عضو لجنة البرنامج الموازية", "junior": "عضو مبتدئ في لجنة البرنامج",
    "artifact": "عضو لجنة تقييم المخرجات", "": "عضو لجنة البرنامج",
}

# Research interests added after those of the full CV, on the short CV only.
EXTRA_INTERESTS = {
    "ar": ["توليد الشيفرة", "إكمال الشيفرة", "التعلم المعزز",
           "معالجة اللغات الطبيعية", "التعلم العميق"],
    "en": ["Code Generation", "Code Completion", "Reinforcement Learning",
           "Natural Language Processing", "Deep Learning"],
    "fr": ["Génération de code", "Complétion de code", "Apprentissage par renforcement",
           "Traitement automatique des langues", "Apprentissage profond"],
}

HEADER_BLOCK_RE = re.compile(r"```\{=latex\}\n\\cvheader\{(?P<name>[^{}]+)\}.*?\n```", re.DOTALL)
CONTACT_LINE_RE = re.compile(r"^.*(?:mailto:|\\cvwebsiteicon).*$", re.MULTILINE)


def age_label(language: str, today: date | None = None) -> str:
    today = today or date.today()
    profile = json.loads(PROFILE.read_text(encoding="utf-8"))
    year, month, day = profile["birth_year"], profile["birth_month"], profile["birth_day"]
    # With month-only birth data, age advances in the birthday month.
    age = today.year - year - ((today.month, today.day) < (month, day or 1))
    return {"en": f"{age} years old", "fr": f"{age} ans", "ar": f"العمر {age} سنة"}[language]


def short_header(preamble: str, language: str = "en") -> str:
    """The full CV's header cut down to the name, the email and the website."""
    match = HEADER_BLOCK_RE.search(preamble)
    if not match:
        return preamble
    contacts = [line.strip().removesuffix("}").removesuffix("\\\\").strip()
                for line in CONTACT_LINE_RE.findall(match.group(0))]
    age = age_label(language)
    age_text = arabic_latex_text(age, lambda text: text) if language == "ar" else age
    contacts.insert(0, r"\icon{\faBirthdayCake}~" + age_text)
    updated = {"en": "Updated", "fr": "MàJ", "ar": "آخر تحديث"}[language]
    updated_line = f"{updated}: {date.today().isoformat()}"
    updated_text = arabic_latex_text(updated_line, lambda text: text) if language == "ar" else updated_line
    contacts.append(r"\icon{\faSync}~" + updated_text)
    block = (
        "```{=latex}\n\\cvheader{" + match["name"] + "}{}{"
        + "\\\\\n".join(contacts) + "}\n```"
    )
    return preamble[:match.start()] + block + preamble[match.end():]


def more_interests(heading: str, language: str) -> str:
    label, _, interests = heading.partition(":")
    items = [item.strip() for item in interests.split("·") if item.strip()]
    items += [item for item in EXTRA_INTERESTS[language] if item not in items]
    # `label` keeps its own spacing: French writes a space before the colon.
    return f"{label}: " + " · ".join(items)


def section_slug(title: str) -> str:
    normalized = unicodedata.normalize("NFD", title.lower())
    ascii_title = "".join(char for char in normalized if unicodedata.category(char) != "Mn")
    return re.sub(r"[^a-z0-9]+", "-", ascii_title).strip("-")


def split_sections(markdown: str) -> tuple[list[str], list[tuple[str, list[str]]]]:
    """Return the lines before the first `##` and the (heading, body lines) sections."""
    preamble: list[str] = []
    sections: list[tuple[str, list[str]]] = []
    in_fence = False
    for line in markdown.split("\n"):
        if line.startswith("```"):
            in_fence = not in_fence
        heading = None if in_fence else H2_RE.match(line)
        if heading:
            sections.append((heading.group(1), []))
        elif sections:
            sections[-1][1].append(line)
        else:
            preamble.append(line)
    return preamble, sections


def clean(text: str) -> str:
    # Icon links without a target (slides or video not published yet) would be dead links.
    return EMPTY_LINK_RE.sub("", text).strip()


def groups(body: list[str]) -> list[tuple[str, list[str]]]:
    """`###` groups of a section, each with the first line of its bullets."""
    result: list[tuple[str, list[str]]] = []
    for line in body:
        heading = H3_RE.match(line)
        if heading:
            result.append((heading.group(1).rstrip(":").strip(), []))
            continue
        bullet = BULLET_RE.match(line)
        if bullet and result:
            result[-1][1].append(clean(bullet.group(1)))
    return [(title, items) for title, items in result if items]


def bullets(body: list[str]) -> list[str]:
    return [clean(match.group(1)) for line in body if (match := BULLET_RE.match(line))]


def year_span(text: str) -> str:
    years = YEAR_RE.findall(text)
    if not years:
        return ""
    first, last = years[0], years[-1]
    return first if first == last else f"{first}–{last}"


def row(date: str, text: str) -> str:
    """One dated row; the PDF filter lays these lists out as a two-column block."""
    return f"- [{date}]{{.cvdate}} {text}"


def joined(items: list[str]) -> str:
    return "; ".join(item.rstrip(".") for item in items) + "."


# "Role: what was done that year" -> "Role" (the URL's "https://" is not a separator).
ROLE_SEPARATOR_RE = re.compile(r"[\s\u00a0\u202f]*:[\s\u00a0\u202f]+(?!//)")
TALKS_PER_YEAR = 2


def merged_roles(year_groups: list[tuple[str, list[str]]]) -> list[str]:
    """One row per role with the span of years it was held (details stay in the full CV)."""
    years: dict[str, list[int]] = {}
    for title, items in year_groups:
        for year in (int(value) for value in YEAR_RE.findall(title)):
            for item in items:
                role = ROLE_SEPARATOR_RE.split(item, maxsplit=1)[0].rstrip(".").strip()
                years.setdefault(role, []).append(year)
    ordered = sorted(years.items(), key=lambda pair: (-max(pair[1]), -min(pair[1])))
    return [row(str(min(span)) if min(span) == max(span) else f"{min(span)}–{max(span)}", f"{role}.")
            for role, span in ordered]


def plural(count: int, singular: str, plural_form: str) -> str:
    return f"{count} {singular if count == 1 else plural_form}"


def comma(language: str) -> str:
    """Arabic text takes the Arabic comma, which also reads in the right direction."""
    return "، " if language == "ar" else ", "


def total_hours() -> Decimal:
    return sum((Decimal(item["hours"]) for item in teaching_rows()), Decimal(0))


def hours_text(value: Decimal, language: str) -> str:
    if value == value.to_integral():
        return str(int(value))
    return str(value).replace(".", ",") if language == "fr" else str(value)


# ---------------------------------------------------------------------------
# Sections
# ---------------------------------------------------------------------------

def month_span(text: str) -> str:
    months = {
        "jan": 1, "janv": 1, "january": 1, "feb": 2, "fev": 2, "february": 2,
        "mar": 3, "march": 3, "mars": 3, "apr": 4, "april": 4, "avr": 4,
        "may": 5, "mai": 5, "jun": 6, "june": 6, "juin": 6,
        "jul": 7, "july": 7, "juil": 7, "aug": 8, "august": 8, "aout": 8,
        "sep": 9, "sept": 9, "september": 9, "oct": 10, "october": 10,
        "nov": 11, "november": 11, "dec": 12, "december": 12,
    }
    values = []
    for part in re.split(r"\s*[-–—]\s*", text):
        numeric = re.fullmatch(r"(0?[1-9]|1[0-2])/(\d{4})", part.strip())
        if numeric:
            values.append(f"{int(numeric[1]):02d}/{numeric[2]}")
            continue
        match = re.fullmatch(r"([\wÀ-ž]+)\.?\s+(\d{4})", part.strip())
        if match and section_slug(match[1]) in months:
            values.append(f"{months[section_slug(match[1])]:02d}/{match[2]}")
        else:
            values.append(part.strip())
    return "-".join(values)


def entry_rows(body: list[str], with_detail: bool, with_months: bool = False,
               language: str = "en") -> list[str]:
    rows = []
    for match in ENTRY_RE.finditer("\n".join(body)):
        organization = match["organization"].split(" · ")[0].strip()
        text = f"**{match['role'].strip()}**{comma(language)}{organization}"
        details = DETAIL_RE.findall(match["details"])
        if with_detail and details:
            text += f" — {details[0].strip()}"
        dates = match["dates"] or ""
        rows.append(row(month_span(dates) if with_months else year_span(dates), text))
    return rows


def award_rows(body: list[str], english_body: list[str]) -> list[str]:
    """Awards are the "About Me" group whose English title is "Awards"."""
    for (english_title, _), (_, items) in zip(groups(english_body), groups(body)):
        if section_slug(english_title) == "awards":
            return [row(year_span(item), item) for item in items]
    return []


def reference_rows(language: str) -> list[str]:
    """Referees aligned with section content, without a reserved date column."""
    if not REFERENCES.exists():
        return []
    rows = []
    for person in json.loads(REFERENCES.read_text(encoding="utf-8")):
        parts = [f"**{person['name']}**{comma(language)}{person['position'].get(language, person['position']['en'])}"]
        email = person.get("email", "").strip()
        if email:
            parts.append(f"[{email}](mailto:{email})")
        rows.append(" — ".join(parts) + ".")
    return ["\\\n".join(rows)] if rows else []


def funding_rows(language: str) -> list[str]:
    return [row(item["dates"], item["description"][language])
            for item in json.loads(FUNDING.read_text(encoding="utf-8"))]


def supervision_counts(english: dict[str, list[str]]) -> Counter:
    """Count only documented student entries in the source CV."""
    counts = Counter()
    for student in bullets(english.get("students", [])):
        if re.search(r"Google Summer of Code|\bGSoC\b", student, re.I):
            counts["gsoc"] += 1
        elif re.search(r"\bBachelor\b", student, re.I):
            counts["bachelor_internship"] += 1
        else:
            counts["other_students"] += 1
    return counts


def supervision_summary(english: dict[str, list[str]], language: str) -> str:
    counts = supervision_counts(english)
    labels = {
        "en": [("bachelor internship student", "bachelor internship students"), ("GSoC student", "GSoC students"), ("other student", "other students")],
        "fr": [("stagiaire de licence", "stagiaires de licence"), ("étudiant GSoC", "étudiants GSoC"), ("autre étudiant", "autres étudiants")],
        "ar": [("متدرب بكالوريوس", "طلاب تدريب بكالوريوس"), ("طالب GSoC", "طلاب GSoC"), ("طالب آخر", "طلاب آخرون")],
    }[language]
    categories = ["bachelor_internship", "gsoc", "other_students"]
    return comma(language).join(plural(counts[key], *label)
                                for key, label in zip(categories, labels) if counts[key])


def service_summary(english: dict[str, list[str]], language: str) -> list[str]:
    ranks = json.loads(SERVICE_RANKS.read_text(encoding="utf-8"))
    grouped = {}
    organizing = 0
    for year, items in groups(english.get("services", [])):
        if not YEAR_RE.search(year):
            continue
        for item in items:
            if re.search(r"organi[sz]ing committee", item, re.I):
                organizing += 1
            if not re.search(r"\bPC\b|program committee", item, re.I):
                continue
            venue = re.search(r"\bat\s+([\w]+)", item)
            name = venue[1] if venue else ""
            kind = "shadow" if "Shadow" in item else "junior" if "Junior" in item else "artifact" if "Artifact" in item else ""
            role = (SERVICE_ROLES_AR[kind] if language == "ar"
                    else f"{kind} PC" if kind else "PC")
            rank = ranks.get(name, {}).get("rank")
            label = f"CORE {rank}" if rank else {"en": "Other", "fr": "Autres", "ar": "أخرى"}[language]
            grouped.setdefault(label, []).append(f"{name} {year}{comma(language)}{role}")
    rank_order = ("CORE A*", "CORE A", "CORE B", "CORE C")
    ordered = sorted(grouped, key=lambda label: rank_order.index(label) if label in rank_order else len(rank_order))
    parts = [f"{len(grouped[label])} {label} — {'؛ '.join(grouped[label])}" if language == "ar"
             else f"{len(grouped[label])} {label} ({'; '.join(grouped[label])})" for label in ordered]
    if organizing:
        parts.append({"en": f"{organizing} organizing committees", "fr": f"{organizing} comités d’organisation", "ar": f"{organizing} لجان تنظيم"}[language])
    link_label = {"en": "Full service list", "fr": "Liste complète des activités", "ar": "قائمة الأنشطة الكاملة"}[language]
    return [" · ".join(parts) + ".\\", f"[{link_label}](https://www.omarabedelkader.com/services.html)."] if parts else []


def research_metrics(language: str) -> str:
    if not METRICS.exists():
        return ""
    metrics = json.loads(METRICS.read_text(encoding="utf-8"))
    labels = {"en": ("citations", "checked"), "fr": ("citations", "vérifié le"), "ar": ("استشهادات", "تم التحقق في")}[language]
    return (f"[{metrics.get('source_name', 'Google Scholar')}]({metrics['source']}): **h-index {metrics['h_index']}** · "
            f"{metrics['citations']} {labels[0]} · i10-index {metrics['i10_index']} "
            f"· {labels[1]} {metrics['checked_on']}.")


def publication_summary(language: str) -> list[str]:
    """Read the current bibliography on every build, never a saved count."""
    label = {
        "en": "Full publication list",
        "fr": "Liste complète des publications",
        "ar": "القائمة الكاملة للمنشورات",
    }[language]
    return [
        f"**{publication_counts(language)}.**\\",
        f"{label}: [www.omarabedelkader.com/publications.html]"
        "(https://www.omarabedelkader.com/publications.html).",
    ]


def teaching_row(language: str) -> list[str]:
    rows = teaching_rows()
    if not rows:
        return []
    courses: dict[str, list[str]] = {}
    for item in rows:
        titles = courses.setdefault(item["institution"], [])
        if item["title"][language] not in titles:
            titles.append(item["title"][language])
    years = sorted(int(item["year"]) for item in rows)
    span = str(years[0]) if years[0] == years[-1] else f"{years[0]}–{years[-1]}"
    places = "; ".join(f"{place}: {', '.join(titles)}" for place, titles in courses.items())
    return [row(span, f"**{hours_text(total_hours(), language)} h EQTD** — {places}.")]


def publication_counts(language: str) -> str:
    """Total and rank breakdown shared by every translated short CV."""
    fr = language == "fr"
    entries = _parse_bib_entries(BIB.read_text(encoding="utf-8"))
    ranks = Counter(_publication_rank(entry) for entry in entries)
    rank_parts = []
    for rank in RANK_ORDER:
        count = ranks[rank]
        if not count:
            continue
        if rank.startswith("q"):
            label = (f"مجلة {rank.upper()}" if language == "ar" else f"revue{'s' if count > 1 else ''} {rank.upper()}" if fr
                     else f"{rank.upper()} journal{'s' if count > 1 else ''}")
        else:
            label = RANK_LABELS[language][rank]
        rank_parts.append(f"{count} {label}")
    publication_label = "منشورات علمية" if language == "ar" else "publication" if len(entries) == 1 else "publications"
    if language == "ar":
        return " · ".join([f"{len(entries)} {publication_label}", *rank_parts])
    return f"{len(entries)} {publication_label}" + (f" ({', '.join(rank_parts)})" if rank_parts else "")


def key_figures(english: dict[str, list[str]], language: str) -> str:
    """Other activity counts; publication counts live beside their full-list link."""
    fr = language == "fr"
    parts = []

    awards = award_rows(english.get("about-me", []), english.get("about-me", []))
    best_papers = sum(1 for item in awards if "best paper" in item.lower())
    if best_papers:
        parts.append(f"{best_papers} جائزة أفضل ورقة بحثية" if language == "ar" else plural(best_papers, "prix du meilleur article", "prix du meilleur article") if fr
                     else plural(best_papers, "best paper award", "best paper awards"))

    if teaching_rows():
        hours = hours_text(total_hours(), language)
        parts.append(f"{hours} ساعة تدريس" if language == "ar" else f"{hours} h d’enseignement" if fr else f"{hours} h of teaching")
        if any(int(item["year"]) > date.today().year for item in teaching_rows()):
            parts[-1] += {"en": " (including scheduled teaching)", "fr": "", "ar": " (بما في ذلك التدريس المقرر)"}[language]

    students = sum(supervision_counts(english).values())
    if students:
        parts.append(f"الإشراف على {students} من الطلاب" if language == "ar" else plural(students, "étudiant encadré", "étudiants encadrés") if fr
                     else plural(students, "student supervised", "students supervised"))

    return " · ".join(parts) + "."


def shorten(markdown: str, reference: str | None = None, *, language: str = "en") -> str:
    """Build the one-page CV.

    `reference` is the English CV when `markdown` is a translation: the sections
    are in the same order in both files, so the English headings identify them.
    """
    preamble, sections = split_sections(markdown)
    english_sections = split_sections(reference)[1] if reference is not None else sections
    if len(english_sections) != len(sections):
        raise ValueError("The translated CV does not have the same sections as the English CV")
    local: dict[str, list[str]] = {}
    english: dict[str, list[str]] = {}
    interests = None
    for (heading, body), (english_heading, english_body) in zip(sections, english_sections):
        slug = section_slug(english_heading.split(":", 1)[0])
        if slug == "interests":
            interests = heading
        local[slug] = body
        english[slug] = english_body

    blocks = [
        ("education", entry_rows(local.get("education", []), with_detail=False, language=language)),
        # Years, role and place only: what was done is in the full CV.
        ("experience", entry_rows(local.get("professional-experience", []), with_detail=False, with_months=True,
                                  language=language)),
        ("awards", award_rows(local.get("about-me", []), english.get("about-me", []))),
        ("funding", funding_rows(language)),
        ("publications", publication_summary(language)),
        ("services", service_summary(english, language)),
        # No Teaching section here: the hours are in the key figures and the
        # lecturer positions in the experience section.
        ("students", []),
        ("references", reference_rows(language)),
    ]

    labels = LABELS[language]
    parts = [short_header("\n".join(preamble).rstrip(), language)]
    # Compact headings with a full-width rule, for this page only.
    parts.append("```{=latex}\n\\cvcompactlayout\n```")
    if interests:
        parts.append(f"## {more_interests(interests, language)}")
    figures = key_figures(english, language)
    metrics = research_metrics(language)
    if metrics:
        figures = metrics + "\\\n" + figures
    alignment = "raggedleft" if language == "ar" else "raggedright"
    parts.append(f"## {labels['key-figures']}\n\n```{{=latex}}\n\\small\\{alignment}\n```\n\n{figures}")
    for slug, rows in blocks:
        if slug == "students":
            summary = supervision_summary(english, language)
            if summary:
                parts.append(f"## {labels[slug]}\n\n{summary}.")
        elif rows:
            parts.append(f"## {labels[slug]}\n\n" + "\n".join(rows))
    return "\n\n".join(part for part in parts if part) + "\n"
