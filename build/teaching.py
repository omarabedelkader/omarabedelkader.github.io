"""One teaching dataset for both CV PDFs and the bilingual website."""
from decimal import Decimal
from html import escape
import json
from pathlib import Path
from urllib.parse import urlsplit
from cv_arabic import latex_text as arabic_latex_text

TOKEN = "{{TEACHING_FROM_DATA}}"
SHORT_TOKEN = "{{TEACHING_SHORT_FROM_DATA}}"
DATA = Path(__file__).resolve().parents[1] / "resources" / "teaching.json"


def teaching_rows(short: bool = False) -> list[dict]:
    rows = json.loads(DATA.read_text(encoding="utf-8"))
    # Retain the established short-CV selection: two entries from the latest year.
    return rows[:2] if short else rows


def labels(language: str) -> list[str]:
    if language == "ar":
        return ["الرمز", "المقرر", "السنة", "المؤسسة", "الساعات (EQTD)", "المستوى", "الطلاب", "اللغة"]
    return (
        ["Code", "Intitulé", "Année", "Établissement", "Volume horaire (EQTD)", "Niveau", "Eff.", "Lang."]
        if language == "fr" else
        ["Code", "Course", "Year", "Institution", "Hours (EQTD)", "Level", "Students", "Lang."]
    )


def hours(value: str | Decimal, language: str) -> str:
    value = str(value)
    return value.replace(".", ",") if language == "fr" else value


def values(row: dict, language: str) -> list[str]:
    kind = row["format"]
    if language == "en":
        kind = {"TP": "Lab", "TD": "Tutorial", "CM": "Lecture", "Projet": "Project"}[kind]
    elif language == "ar":
        kind = {"TP": "تطبيقي", "TD": "موجه", "CM": "محاضرة", "Projet": "مشروع"}[kind]
    return [
        row["code"], row["title"][language], str(row["year"]), row["institution"],
        f"{kind} ({hours(row['hours'], language)})", row["level"],
        str(row["students"]), row["language"],
    ]


def total_label(language: str) -> str:
    if language == "ar":
        return "إجمالي ساعات التدريس"
    return "Volume horaire total" if language == "fr" else "Total teaching hours"


def latex(text: str) -> str:
    mapping = {"\\": r"\textbackslash{}", "&": r"\&", "%": r"\%", "$": r"\$", "#": r"\#",
               "_": r"\_", "{": r"\{", "}": r"\}", "~": r"\textasciitilde{}", "^": r"\textasciicircum{}"}
    return "".join(mapping.get(char, char) for char in text)


def render_latex(rows: list[dict], language: str, short: bool) -> str:
    escape = (lambda text: arabic_latex_text(text, latex)) if language == "ar" else latex
    headings = labels(language)
    # Short header on one line, so the course column keeps the width.
    headings[4] = "س. (EQTD)" if language == "ar" else "H. (EQTD)"
    cells = [rf"\textbf{{{escape(label)}}}" for label in headings]
    lines = [
        "```{=latex}", r"\begingroup" + (r"\footnotesize" if short else r"\small"),
        r"\setlength{\tabcolsep}{3pt}", r"\setlength{\aboverulesep}{1pt}",
        r"\setlength{\belowrulesep}{1pt}", r"\renewcommand{\arraystretch}{1}",
        r"\noindent\begin{tabularx}{\linewidth}{@{}l>{\raggedright\arraybackslash}Xlllcrc@{}}",
        "" if short else r"\toprule", " & ".join(cells) + r" \\", r"\midrule",
    ]
    if language == "ar":
        lines = [line.replace(r"\raggedright", r"\raggedleft") for line in lines]
    previous_year = None
    for row in rows:
        if previous_year is not None and previous_year != row["year"]:
            lines.append(r"\midrule")
        cells = [escape(value) for value in values(row, language)]
        if row["url"]:
            icon = r"\faGraduationCap" if urlsplit(row["url"]).hostname == "moodle.univ-lille.fr" else r"\faUniversity"
            cells[1] += rf"~\href{{{latex(row['url'])}}}{{\icon{{{icon}}}}}"
        lines.append(" & ".join(cells) + r" \\")
        previous_year = row["year"]
    if not short:
        total = sum((Decimal(row["hours"]) for row in rows), Decimal(0))
        lines.extend([
            r"\midrule",
            r"\multicolumn{4}{@{}l}{\textbf{" + total_label(language)
            + r"}} & \textbf{" + escape(hours(total, language)) + r"} & & & \\",
        ])
    # The full CV ends on the total row; the section separator follows the table.
    closing = [r"\bottomrule", r"\end{tabularx}\par"] if short else [r"\end{tabularx}\par\vspace{0.6\baselineskip}"]
    lines.extend(closing + [r"\endgroup", "```"])
    return "\n".join(lines)


def render_html(rows: list[dict], language: str, short: bool) -> str:
    name = "Enseignements" if language == "fr" else "Teaching courses"
    lines = [
        f'<div class="teaching-table-scroll" role="region" aria-label="{name}" tabindex="0">',
        f'<table class="teaching-table"><caption class="visually-hidden">{name}</caption>',
        '<thead><tr>' + ''.join(f'<th scope="col">{escape(label)}</th>' for label in labels(language)) + '</tr></thead>',
    ]
    previous_year = None
    for row in rows:
        if previous_year != row["year"]:
            if previous_year is not None:
                lines.append('</tbody>')
            lines.append('<tbody>')
        cells = [escape(value) for value in values(row, language)]
        if row["url"]:
            moodle = urlsplit(row["url"]).hostname == "moodle.univ-lille.fr"
            icon = "graduation-cap" if moodle else "university"
            link_label = escape(f"{'Moodle' if moodle else row['institution']}: {row['title'][language]}", quote=True)
            cells[1] += f' <a class="teaching-course-link" href="{escape(row["url"], quote=True)}" aria-label="{link_label}" title="{link_label}"><span class="teaching-course-icon teaching-course-icon-{icon}" aria-hidden="true"></span></a>'
        lines.append('<tr>' + ''.join(f'<td>{cell}</td>' for cell in cells) + '</tr>')
        previous_year = row["year"]
    lines.append('</tbody>')
    if not short:
        total = sum((Decimal(row["hours"]) for row in rows), Decimal(0))
        lines.append(f'<tfoot><tr><th scope="row" colspan="4">{total_label(language)}</th><td>{hours(total, language)} (EQTD)</td><td colspan="3"></td></tr></tfoot>')
    lines.extend(['</table>', '</div>'])
    return "\n".join(lines)


def render_markdown(rows: list[dict], language: str, short: bool) -> str:
    lines = ['| ' + ' | '.join(labels(language)) + ' |', '| ' + ' | '.join(['---'] * len(labels(language))) + ' |']
    for row in rows:
        cells = values(row, language)
        if row["url"]:
            cells[1] = f'[{cells[1]}]({row["url"]})'
        lines.append('| ' + ' | '.join(cells) + ' |')
    if not short:
        total = sum((Decimal(row["hours"]) for row in rows), Decimal(0))
        lines.append(f'| **{total_label(language)}** | | | | **{hours(total, language)} (EQTD)** | | | |')
    return '\n'.join(lines)


def inject_teaching(markdown: str, language: str, *, output: str) -> str:
    renderer = {"latex": render_latex, "html": render_html, "markdown": render_markdown}[output]
    for token, short in [(TOKEN, False), (SHORT_TOKEN, True)]:
        if token in markdown:
            markdown = markdown.replace(token, renderer(teaching_rows(short), language, short))
    return markdown
