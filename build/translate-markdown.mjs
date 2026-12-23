// Translate Markdown while preserving build syntax.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { decodeHTML } from "entities";
import { isObject } from "./sync-state.mjs";
import {
  RESOURCES, ROOT, WORD, charSlice, escapeRegex, isMain, read, readJson, replaceEvery, responseText, sleep, splitLines,
  wholeWord,
} from "./util.mjs";

const FENCE_RE = /(```[^\n]*\n[\s\S]*?\n```|~~~[^\n]*\n[\s\S]*?\n~~~)/;
const HR_RE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const GOOGLE_TRANSLATE_URL = "https://translate.google.com/m";
const GOOGLE_TRANSLATE_JSON_URL = "https://translate.googleapis.com/translate_a/single";
const MYMEMORY_TRANSLATE_URL = "https://api.mymemory.translated.net/get";
const GOOGLE_MAX_CHARS = 5000;

export const files = {
  cache: process.env.TRANSLATION_CACHE_FILE || path.join(ROOT, ".translation-cache.json"),
  // Source-line fingerprints of the last translation of each output file. They let
  // the next run keep every line whose source did not change, including lines
  // corrected by hand in the translated file.
  state: path.join(RESOURCES, "translation-state.json"),
};

const MARKDOWN_PREFIX_RE = /^(\s{0,3}(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|>\s+|\d+\.\s+))(.*)$/;
const MARKDOWN_LINK_RE = /(!?)\[([^\]\n]*)\]\(([^)\n]*)\)/g;
const MARKDOWN_EMPHASIS_RE = new RegExp(
  String.raw`(\*\*|__)(?=\S)(.+?)(?<=\S)\1`
  + String.raw`|(?<!\*)\*(?![\s*])(.+?)(?<!\s)\*(?!\*)`
  + String.raw`|(?<![A-Za-z0-9_])_(?![\s_])(.+?)(?<!\s)_(?![A-Za-z0-9_])`,
  "g",
);
const EMPHASIZED_NOT_RE = /(\*\*|__|\*|_)not\1/i;
const TOKEN_RE = /XQMDTOKEN\d+QX/g;
const hasToken = (text) => text.search(TOKEN_RE) !== -1;
const tokensOf = (text) => (text.match(TOKEN_RE) ?? []).sort().join();

// Fixed English -> French and Arabic wording, kept in resources/translation-glossary*.json.
// These choices always win over the translation provider and older translations:
// - a line, heading or bold label that is exactly a glossary term is replaced on
//   every run, even when the line was translated before;
// - a multi-word term inside a longer sentence is locked before translation, so
//   the provider never sees (or rewrites) it.
const CV_TERMS = {
  fr: readJson(path.join(RESOURCES, "translation-glossary.json")),
  ar: readJson(path.join(RESOURCES, "translation-glossary-ar.json")),
};

const leadingSpace = (text) => text.slice(0, text.length - text.trimStart().length);
const trailingSpace = (text) => text.slice(text.trimEnd().length);

/** Translate fixed CV labels while keeping Markdown, dates and whitespace; null when the line is not one. */
export function fixedCvTranslation(line, source, target) {
  if (source !== "en" || !Object.hasOwn(CV_TERMS, target)) return null;
  const core = line.trim();
  if (/^\{\{[^{}]+\}\}$/.test(core)) return line;
  let [prefix, label, suffix] = ["", core, ""];
  const heading = /^(#{1,6}\s+)(.+)$/.exec(core);
  const degree = /^([-+]\s+\*\*)([^*]+)(\*\*(?:\s*·\s*\*[^*\n]+\*)?)$/.exec(core);
  if (heading) [, prefix, label] = heading;
  else if (degree) [, prefix, label, suffix] = degree;
  if (!Object.hasOwn(CV_TERMS[target], label)) return null;
  return leadingSpace(line) + prefix + CV_TERMS[target][label] + suffix + trailingSpace(line);
}

const PROTECTED_TERMS = [
  "AbedelKader",
  "AI4SE",
  "BENEVOL",
  "BiLSTM",
  "Café IA",
  "ChatPharo",
  "Complishon",
  "DeGatto",
  "EESMACF",
  "ESUG",
  "Foutse Khomh",
  "EVREF",
  "FrameNet",
  "GDR-SciLog",
  "GitHub",
  "Gumbel-Softmax",
  "Google Summer of Code",
  "Hugging Face",
  "ICSE",
  "ICSME",
  "IDMC",
  "INERIS",
  "Isabelle Pradaud",
  "Inria",
  "IWST",
  "Jorge Garcia Flores",
  "Joseph Le Roux",
  "LaBRI",
  "LatexDo",
  "LinearSVC",
  "Miguel Couceiro",
  "MiniLM",
  "Model Context Protocol",
  "ORCID",
  "Pharo",
  "Pharo-AI",
  "Pharo-Copilot",
  "Pharo-HuggingFace",
  "Pharo-Infer",
  "Pharo-LLM",
  "Pharo-MCP",
  "SWAT Lab",
  "Synapse-Neurotech-ULille",
  "Van-Hung Rayane",
  "PharoLLM",
  "Progress",
  "Qwen",
  "RAG",
  "RCLN",
  "SBERT",
  "SE4AI",
  "Synapse-NeuroTech-Lille",
  "ChatGPT",
  "Claude",
  "DeepSeek",
  "HuggingFace",
  "LM Studio",
  "Ollama",
  "Tonel",
  "vLLM",
  "feenk",
];
const byLength = (terms) => [...terms].sort((left, right) => right.length - left.length);
const termRe = (term) => new RegExp(`(?<![A-Za-z0-9_-])${escapeRegex(term)}(?![A-Za-z0-9_-])`, "g");

class Protector {
  values = [];

  add(value) {
    this.values.push(value);
    return `XQMDTOKEN${this.values.length - 1}QX`;
  }

  protect(text, pattern) {
    return text.replace(pattern, (match) => this.add(match));
  }

  restore(text) {
    this.values.forEach((value, index) => {
      text = replaceEvery(text, `XQMDTOKEN${index}QX`, value);
    });
    return text;
  }
}

const EXACT_FRENCH_REPLACEMENTS = {
  "Sur moi": "À propos de moi",
  "Blogue": "Blog",
  "Logiciel": "Logiciels",
  "News": "Actualités",
  "Discussions publiques": "Présentations publiques",
  "Stage Bachelor": "Stage de licence",
};
const FRENCH_REPLACEMENTS = [
  ["doctorat. en Informatique", "doctorat en informatique"],
  ["doctorat. en informatique", "doctorat en informatique"],
  // "PhD Student" must stay masculine in the French CV.
  ["Doctorante", "Doctorant"],
  ["Grands modèles linguistiques", "Grands modèles de langage"],
  ["Intelligence de code", "Intelligence du code"],
  ["Maintenance Logiciel", "Maintenance logicielle"],
  ["Dernière mise à jour", "Dernière MàJ"],
  ["Mise à jour\u00a0:", "Dernière MàJ :"],
  ["Mise à jour :", "Dernière MàJ :"],
  ["Shadow Reviewer chez", "Réviseur fantôme à"],
  ["Réviseur fantôme chez", "Réviseur fantôme à"],
  ["Membre junior PC chez", "Membre du PC junior à"],
];

/** GET an address with query parameters, or throw. */
async function request(url, params) {
  const response = await fetch(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

export class MarkdownTranslator {
  constructor({ source, target }) {
    this.source = source;
    this.target = target;
    this.translationCache = this.loadTranslationCache();
    // Source lines whose translation is already known to the caller; they are
    // passed through untranslated and replaced by the caller afterwards.
    this.knownLines = new Set();
  }

  async translateMarkdown(markdown) {
    const [frontmatter, body] = this.splitFrontmatter(markdown);
    let translated = frontmatter;
    for (const part of body.split(FENCE_RE)) {
      if (!part) continue;
      translated += /^(?:```|~~~)/.test(part)
        ? await this.translateFence(part)
        : await this.translateMarkdownLines(part);
    }
    return translated;
  }

  splitFrontmatter(markdown) {
    const match = /^---\n[\s\S]*?\n---\s*\n/.exec(markdown);
    return match ? [match[0], markdown.slice(match[0].length)] : ["", markdown];
  }

  async translateFence(fence) {
    const lines = splitLines(fence, true);
    if (lines.every((line) => this.knownLines.has(line.replace(/\n$/, "")))) return fence;
    if (!lines[0].includes("{=latex}")) return fence;
    const body = lines.slice(1, -1).join("");
    if (!body.includes("\\cvheader")) return fence;
    return lines[0] + await this.translateCvHeader(body) + lines.at(-1);
  }

  async translateCvHeader(latex) {
    const parsed = this.parseCommandGroups(latex, "\\cvheader", 3);
    if (!parsed) return latex;
    const { prefix, groups: [name, left, right], suffix } = parsed;
    const translatedLeft = await this.translateLatexGroup(left);
    const translatedRight = await this.translateLatexGroup(right);
    return `${prefix}\\cvheader{${name}}{${translatedLeft}}{${translatedRight}}${suffix}`;
  }

  parseCommandGroups(text, command, count) {
    const start = text.indexOf(command);
    if (start === -1) return null;
    let position = start + command.length;
    const groups = [];
    for (let index = 0; index < count; index += 1) {
      while (/^\s$/.test(text[position] ?? "")) position += 1;
      if (text[position] !== "{") return null;
      const end = this.findBalancedBrace(text, position);
      if (end === -1) return null;
      groups.push(text.slice(position + 1, end));
      position = end + 1;
    }
    return { prefix: text.slice(0, start), groups, suffix: text.slice(position) };
  }

  findBalancedBrace(text, start) {
    let depth = 0;
    for (let position = start; position < text.length; position += 1) {
      const char = text[position];
      if (char === "\\") position += 1;
      else if (char === "{") depth += 1;
      else if (char === "}" && --depth === 0) return position;
    }
    return -1;
  }

  async translateLatexGroup(text) {
    let translated = "";
    for (const part of text.split(/(\\\\)/)) {
      translated += part === "\\\\" ? part : await this.translateWithOuterSpace(part);
    }
    return translated;
  }

  async translateMarkdownLines(text) {
    let translated = "";
    for (const line of splitLines(text, true)) {
      const newline = line.endsWith("\n") ? "\n" : "";
      translated += await this.translateMarkdownLine(newline ? line.slice(0, -1) : line) + newline;
    }
    return translated;
  }

  async translateMarkdownLine(line) {
    const fixed = fixedCvTranslation(line, this.source, this.target);
    if (fixed !== null) return fixed;
    if (!line.trim() || HR_RE.test(line) || this.knownLines.has(line)) return line;

    const trailing = / *$/.exec(line)[0];
    const core = trailing ? line.slice(0, -trailing.length) : line;
    const match = MARKDOWN_PREFIX_RE.exec(core);
    if (!match) return await this.translateWithOuterSpace(core) + trailing;

    let [, prefix, content] = match;
    if (/^\s*[-*+]/.test(prefix) && /^\*(?![* ])/.test(content)) {
      prefix += "*";
      content = content.slice(1);
    }
    return prefix + await this.translateWithOuterSpace(content) + trailing;
  }

  async translateWithOuterSpace(text) {
    const core = text.trim();
    if (!core) return text;
    return leadingSpace(text) + await this.translateText(core) + trailingSpace(text);
  }

  async translateText(text) {
    return await this.translateEmphasizedNot(text)
      ?? await this.translateMarkdownEmphasis(text)
      ?? await this.translatePlainText(text);
  }

  async translateEmphasizedNot(text) {
    const match = EMPHASIZED_NOT_RE.exec(text);
    if (!match) return null;
    const delimiter = match[1];
    const plain = `${text.slice(0, match.index)}not${text.slice(match.index + match[0].length)}`;
    const translated = await this.translatePlainText(plain);
    if (this.target !== "fr") return translated;
    return translated.replace(new RegExp(wholeWord("pas"), "u"), () => `${delimiter}pas${delimiter}`);
  }

  async translateMarkdownEmphasis(text) {
    let translated = "";
    let position = 0;
    for (const match of text.matchAll(MARKDOWN_EMPHASIS_RE)) {
      translated += await this.translateWithOuterSpace(text.slice(position, match.index));
      const [, strong, strongText, starText, underscoreText] = match;
      const delimiter = strong ?? (starText !== undefined ? "*" : "_");
      const inner = strongText ?? starText ?? underscoreText;
      translated += delimiter + await this.translateWithOuterSpace(inner) + delimiter;
      position = match.index + match[0].length;
    }
    if (!position) return null;
    return translated + await this.translateWithOuterSpace(text.slice(position));
  }

  async translatePlainText(text) {
    const fixed = fixedCvTranslation(text, this.source, this.target);
    if (fixed !== null) return fixed;
    if (!/[A-Za-z]/.test(text)) return text;

    const protector = new Protector();
    let guarded = protector.protect(text, /\{\{[^{}]+\}\}/g);
    guarded = protector.protect(guarded, /\\cite\{[^{}]+\}/g);
    guarded = await this.protectMarkdownLinks(guarded, protector);
    for (const pattern of [
      /`[^`\n]+`/g,
      /\\href\{[^{}]*\}\{[^{}]*\}/g,
      /\\icon\{[^{}]*\}/g,
      /\\fa[A-Za-z]+/g,
      /\\today/g,
      /https?:\/\/[^\s<>)\]]+/g,
      /mailto:[^\s<>)\]]+/g,
      new RegExp(`(?<!${WORD})[A-Za-z0-9_][A-Za-z0-9._%+\\-]*@[A-Za-z0-9.\\-]+\\.[A-Za-z]{2,}(?!${WORD})`, "gu"),
    ]) guarded = protector.protect(guarded, pattern);
    guarded = this.protectTerms(guarded, protector);

    if (!this.hasTranslatableText(guarded)) return protector.restore(guarded);
    return this.postprocessTranslation(protector.restore(await this.translateProtectedText(guarded)));
  }

  hasTranslatableText(text) {
    return /[A-Za-zÀ-ÿ]/.test(text.replace(TOKEN_RE, ""));
  }

  async translateProtectedText(text) {
    if (!hasToken(text)) return this.translateChunk(text);
    try {
      const translated = await this.translateChunk(text, 1);
      // Providers sometimes drop a placeholder (and with it a link or a
      // protected name); such a translation is unusable.
      if (tokensOf(translated) === tokensOf(text)) return translated;
    } catch (error) {
      if (!(error instanceof TranslationFailed)) throw error;
    }
    const translated = await this.translateAroundTokens(text);
    this.rememberTranslation(text, translated);
    return translated;
  }

  async translateAroundTokens(text) {
    let translated = "";
    let position = 0;
    for (const match of text.matchAll(TOKEN_RE)) {
      translated += await this.translateFragment(text.slice(position, match.index)) + match[0];
      position = match.index + match[0].length;
    }
    return translated + await this.translateFragment(text.slice(position));
  }

  async translateFragment(text) {
    return this.hasTranslatableText(text) ? this.translateChunk(text) : text;
  }

  async protectMarkdownLinks(text, protector) {
    let result = "";
    let position = 0;
    for (const match of text.matchAll(MARKDOWN_LINK_RE)) {
      const [whole, bang, label, target] = match;
      const translatedLabel = bang || this.preserveLinkLabel(label) ? label : await this.translateText(label);
      const translatedTarget = this.target === "fr" && target === "#current" ? "#actuel" : target;
      result += text.slice(position, match.index) + protector.add(`${bang}[${translatedLabel}](${translatedTarget})`);
      position = match.index + whole.length;
    }
    return result + text.slice(position);
  }

  /** Icons and labels that read like proper names stay as they are. */
  preserveLinkLabel(label) {
    const stripped = label.replace(/[*_`]/g, "").trim();
    if (!stripped || stripped.includes("\\icon") || !/[A-Za-zÀ-ÿ]/.test(stripped)) return true;
    return stripped.split(/\s+/).every((word) => /^[A-ZÀ-Ý0-9][A-Za-zÀ-ÿ0-9'._:/+-]*$/.test(word));
  }

  protectTerms(text, protector) {
    if (this.source === "en" && Object.hasOwn(CV_TERMS, this.target)) {
      // Single words such as "Teaching" are only replaced as whole labels
      // (see fixedCvTranslation); inside a sentence they need the provider.
      const glossary = CV_TERMS[this.target];
      for (const term of byLength(Object.keys(glossary).filter((key) => key.includes(" ")))) {
        text = text.replace(termRe(term), () => protector.add(glossary[term]));
      }
    }
    for (const term of byLength(PROTECTED_TERMS)) text = protector.protect(text, termRe(term));
    return text;
  }

  postprocessTranslation(text) {
    if (this.target !== "fr") return text;
    if (Object.hasOwn(EXACT_FRENCH_REPLACEMENTS, text)) return EXACT_FRENCH_REPLACEMENTS[text];
    for (const [from, to] of FRENCH_REPLACEMENTS) text = replaceEvery(text, from, to);
    return text;
  }

  async translateChunk(text, attempts = 3) {
    const cached = this.translationCache.get(this.cacheKey(text));
    if (cached !== undefined) return cached;

    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      for (const provider of ["translateWithGooglePage", "translateWithGoogleJson", "translateWithMyMemory"]) {
        try {
          const translated = await this[provider](text);
          if (!translated) throw new Error("the translator returned no text");
          this.rememberTranslation(text, translated);
          return translated;
        } catch (error) {
          lastError = error;
        }
      }
      if (attempt < attempts - 1) await sleep(1 + attempt);
    }
    throw new TranslationFailed(`Translation failed for: ${charSlice(text, 0, 120)}`, { cause: lastError });
  }

  /** The mobile Google Translate page: no key needed, and it takes whole paragraphs. */
  async translateWithGooglePage(text) {
    if (text.length > GOOGLE_MAX_CHARS) throw new Error("text too long for Google Translate");
    const response = await request(GOOGLE_TRANSLATE_URL, { tl: this.target, sl: this.source, q: text.trim() });
    const result = /<div class="(?:result-container|t0)">([\s\S]*?)<\/div>/.exec(await responseText(response));
    if (!result) throw new Error("no translation on the Google Translate page");
    return decodeHTML(result[1].replace(/<[^>]+>/g, "")).trim();
  }

  async translateWithGoogleJson(text) {
    const response = await request(
      GOOGLE_TRANSLATE_JSON_URL, { client: "gtx", sl: this.source, tl: this.target, dt: "t", q: text });
    const payload = await response.json();
    return payload[0].map((part) => part?.[0] ?? "").join("");
  }

  async translateWithMyMemory(text) {
    const response = await request(MYMEMORY_TRANSLATE_URL, { q: text, langpair: `${this.source}|${this.target}` });
    const payload = await response.json();
    return decodeHTML(String(payload.responseData.translatedText ?? ""));
  }

  cacheKey(text) {
    return createHash("sha256").update([this.source, this.target, text].join("\0")).digest("hex");
  }

  rememberTranslation(text, translated) {
    this.translationCache.set(this.cacheKey(text), translated);
    this.saveTranslationCache();
  }

  loadTranslationCache() {
    try {
      const data = readJson(files.cache);
      return new Map(isObject(data) ? Object.entries(data).map(([key, value]) => [key, String(value)]) : []);
    } catch {
      return new Map();
    }
  }

  saveTranslationCache() {
    // The cache only saves time: failing to write it must not stop a translation.
    try {
      mkdirSync(path.dirname(files.cache), { recursive: true });
      const sorted = Object.fromEntries([...this.translationCache].sort(([a], [b]) => (a < b ? -1 : 1)));
      writeFileSync(`${files.cache}.tmp`, JSON.stringify(sorted) + "\n");
      renameSync(`${files.cache}.tmp`, files.cache);
    } catch { /* see above */ }
  }
}

export class TranslationFailed extends Error {}

export const lineFingerprint = (line) => createHash("sha256").update(line).digest("hex").slice(0, 16);

export function stateKey(output) {
  const relative = path.relative(ROOT, path.resolve(output));
  return (relative.startsWith("..") ? path.resolve(output) : relative).split(path.sep).join("/");
}

function loadTranslationState() {
  try {
    const data = readJson(files.state);
    return isObject(data) ? data : {};
  } catch {
    return {};
  }
}

/** Map each previously translated source line to its line(s) in the current output file. */
function previousTranslations(output, state) {
  const known = new Map();
  const fingerprints = state[stateKey(output)];
  if (!fingerprints?.length || !existsSync(output)) return known;

  const outputLines = readFileSync(output, "utf8").split("\n");
  if (outputLines.length !== fingerprints.length) {
    // Lines were added to or removed from the translated file by hand, so it can no
    // longer be aligned with its source. Re-translating everything would silently
    // discard every hand correction, so stop instead.
    throw new Error(
      `${output}: has ${outputLines.length} lines but its last translation had ${fingerprints.length}. `
      + "Add or remove lines only in the source file, then re-run; edit existing lines of the translation in place.");
  }
  fingerprints.forEach((fingerprint, index) => {
    if (!known.has(fingerprint)) known.set(fingerprint, []);
    known.get(fingerprint).push(outputLines[index]);
  });
  return known;
}

/** Translate the file `input` into the file `output`, keeping the lines that did not change. */
export async function translateFile({ input, output, source = "en", target = "fr" }) {
  const markdown = read(input);
  const sourceLines = markdown.split("\n");
  const state = loadTranslationState();
  const known = previousTranslations(output, state);
  const isKnown = (line) => known.has(lineFingerprint(line));

  let translatedLines = sourceLines;
  if (!sourceLines.every(isKnown)) {
    const translator = new MarkdownTranslator({ source, target });
    translator.knownLines = new Set(sourceLines.filter(isKnown));
    translatedLines = (await translator.translateMarkdown(markdown)).split("\n");
    if (translatedLines.length !== sourceLines.length) {
      throw new Error(`${input}: the translation changed the number of lines`);
    }
  }

  const outputLines = sourceLines.map((line, index) => {
    const previous = known.get(lineFingerprint(line));
    // A source line repeated in the file keeps its translations in order.
    const kept = previous && (previous.length > 1 ? previous.shift() : previous[0]);
    return fixedCvTranslation(line, source, target) ?? kept ?? translatedLines[index];
  });

  writeFileSync(output, outputLines.join("\n"));
  state[stateKey(output)] = sourceLines.map(lineFingerprint);
  // One line per translated file keeps the committed diff small.
  const rows = Object.keys(state).sort().map((key) =>
    ` ${JSON.stringify(key)}: [${state[key].map((value) => JSON.stringify(value)).join(", ")}]`);
  writeFileSync(files.state, `{\n${rows.join(",\n")}\n}\n`);
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      input: { type: "string" }, output: { type: "string" },
      source: { type: "string", default: "en" }, target: { type: "string", default: "fr" },
      quiet: { type: "boolean", default: false },
    },
  });
  if (!values.input || !values.output) throw new Error("Both --input and --output are required");
  await translateFile(values);
  if (!values.quiet) console.log(`Translated ${values.input} -> ${values.output}`);
}
