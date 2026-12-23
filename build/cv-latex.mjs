// LaTeX text helpers shared by the CV builders.
const LATEX_ESCAPES = {
  "\\": "\\textbackslash{}", "&": "\\&", "%": "\\%", "$": "\\$", "#": "\\#",
  "_": "\\_", "{": "\\{", "}": "\\}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}",
};

export const latexEscape = (text) => text.replace(/[\\&%$#_{}~^]/g, (char) => LATEX_ESCAPES[char]);

const LATIN_RUN = /[A-Za-zÀ-ž0-9]+(?:[ .,:;/’'–—()_\-]+[A-Za-zÀ-ž0-9]+)*/g;

/** Keep Latin names, identifiers and date ranges ordered within Arabic LaTeX. */
export function arabicLatexText(text, escape = (value) => value) {
  let result = "";
  let end = 0;
  for (const match of text.matchAll(LATIN_RUN)) {
    result += `${escape(text.slice(end, match.index))}\\textenglish{${escape(match[0])}}`;
    end = match.index + match[0].length;
  }
  return result + escape(text.slice(end));
}
