// Shared by the UI, the semantic worker, and the search regression tests.
export const MODEL = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
export const normalize = value => String(value).normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const STOP_WORDS = new Set(("a an the is are of to in on for and or i me my about what which where how " +
  "can do does you your tell find show le la les un une des du de d l a au aux en et ou " +
  "je mon ma mes ce ces est sont sur pour que qui quoi quel quelle quels quelles " +
  "comment ou trouver cherche recherche moi ses son sa il").split(" "));

export function terms(query) {
  return [...new Set(normalize(query).split(" ").filter(word => word && !STOP_WORDS.has(word)))];
}

export function lexicalScore(doc, query) {
  const q = normalize(query);
  if (!q) return 0;
  const title = normalize(doc.title);
  const text = normalize(doc.text);
  const tokens = terms(query);
  const words = new Set((title + " " + text).split(" "));
  const coverage = tokens.length ? tokens.filter(word => words.has(word)).length / tokens.length : 0;
  const phrase = (" " + title + " ").includes(" " + q + " ") ? 1
    : (" " + text + " ").includes(" " + q + " ") ? 0.85 : 0;
  // Partial coverage alone must not outrank a genuinely related passage.
  return Math.max(phrase, coverage === 1 ? 0.7 : coverage >= 0.5 ? coverage * 0.4 : 0);
}

export function rankDocuments(documents, query, similarities = []) {
  const best = new Map();
  documents.forEach((doc, index) => {
    const lexical = lexicalScore(doc, query);
    const semantic = similarities[index] || 0;
    if (!lexical && semantic < 0.4) return;
    const score = lexical * 0.55 + Math.max(0, semantic) * 0.75;
    const item = { ...doc, score, lexical, semantic };
    // Show only the strongest passage for each destination.
    if (!best.has(doc.url) || best.get(doc.url).score < score) best.set(doc.url, item);
  });
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, 10);
}

export function dot(a, b) {
  return a.reduce((sum, value, index) => sum + value * b[index], 0);
}
