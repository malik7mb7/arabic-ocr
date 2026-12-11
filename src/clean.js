// Arabic post-processing for OCR output: direction marks, presentation forms, spacing,
// lines stored in visual (reversed) order, digits and optional normalization.

import { normalize, toLatinDigits, toArabicDigits, BIDI_MARKS } from "./vendor/arabic-kit/text.js";

export const DIGIT_MODES = Object.freeze(["keep", "latin", "arabic"]);
export const REVERSED_MODES = Object.freeze(["auto", "fix", "words", "keep"]);

const BIDI = new RegExp(`[${BIDI_MARKS}\\uFEFF]`, "g");
const ARABIC_LETTER = /[ء-يٱ-ۓۺ-ۼ]/;
const ARABIC_WORD = /^[ء-يٱ-ۓً-ٰٟ]+$/u;
// Runs that stay left to right inside an Arabic line: Latin words and numbers with their separators,
// several of them in a row when only spaces or signs stand between them ("New York 2026").
// The percent sign is left out: in visual order it stands on the other side of the number.
const LTR_CHAR = "A-Za-z0-9\u0660-\u0669\u06F0-\u06F9";
const LTR_RUN = new RegExp(`[${LTR_CHAR}](?:[${LTR_CHAR}.,:/\u066B\u066C -]*[${LTR_CHAR}])?`, "g");
const MIRROR = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<", "«": "»", "»": "«" };

// Very common short words, and the same words spelled backwards. Reversed forms that are real words
// themselves (عم، ام، لك، دق ...) are left out, so correct text cannot count as reversed because of them.
const COMMON = new Set(["في", "من", "على", "إلى", "الى", "عن", "هذا", "التي", "الذي", "بين", "عند"]);
const REVERSED_COMMON = new Set(["يف", "نم", "ىلع", "ىلإ", "ىلا", "نع", "اذه", "يتلا", "يذلا", "نيب", "دنع"]);

/**
 * Score how much a text looks like Arabic stored in visual order (each word spelled backwards).
 * Returns { logical, reversed }: counts of clues for each reading.
 * Only clues that correct Arabic cannot give: taa marbuta and alef maqsura never start a word,
 * and the reversed forms of very common words.
 */
export function reversedScore(text) {
  let logical = 0;
  let reversed = 0;
  for (const raw of String(text).split(/\s+/)) {
    const word = raw.replace(/^[^\u0621-\u064A]+|[^\u0621-\u064A\u064B-\u065F\u0670]+$/gu, "");
    if (!ARABIC_WORD.test(word) || word.length < 2) continue;
    const bare = word.replace(/[\u064B-\u065F\u0670]/g, "");
    if (/^[ةى]/.test(bare)) reversed += 2;
    if (/[ةى]$/.test(bare)) logical += 2;
    if (bare.length > 3 && bare.startsWith("ال")) logical += 1;
    if (COMMON.has(bare)) logical += 1;
    else if (REVERSED_COMMON.has(bare)) reversed += 1;
  }
  return { logical, reversed };
}

/** "reversed", "logical" or "unknown" for one line. */
function lineVerdict(line) {
  const { logical, reversed } = reversedScore(line);
  if (reversed >= 2 && reversed > 2 * logical) return "reversed";
  if (logical >= 1 && logical >= reversed) return "logical";
  return "unknown";
}

/**
 * True when the text is most likely Arabic stored in visual order. Needs clear evidence:
 * at least one line that is clearly reversed, no line that is clearly correct, and enough clues in all.
 * A text that mixes both kinds of line is left alone.
 */
export function looksReversed(text) {
  const lines = String(text).split(/\r?\n/);
  const verdicts = lines.map(lineVerdict);
  if (!verdicts.includes("reversed") || verdicts.includes("logical")) return false;
  const { logical, reversed } = reversedScore(lines.join("\n"));
  return reversed >= 3 && reversed > 2 * logical;
}

/**
 * Turn one line stored in visual order (left to right as displayed) into logical order.
 * Letters with their marks are reversed as units; runs of Latin words and numbers keep their own order;
 * brackets are mirrored.
 */
export function fixReversedLine(line) {
  const s = String(line);
  if (!ARABIC_LETTER.test(s)) return s;
  const clusters = s.match(/\P{M}\p{M}*/gu) ?? [];
  const flipped = clusters.reverse().map((c) => MIRROR[c] ?? c).join("");
  return flipped.replace(LTR_RUN, (run) => [...run].reverse().join(""));
}

const END_PUNCT = /[.،؛:!?؟]+$/u;

/**
 * Turn around the word order of one line whose words are each spelled correctly but come in reverse order,
 * as vision models sometimes write. The sentence mark at the end of the line stays at the end.
 */
export function fixReversedWords(line) {
  const s = String(line).trim();
  const end = s.match(END_PUNCT)?.[0] ?? "";
  const body = end ? s.slice(0, -end.length).trimEnd() : s;
  return body.split(/\s+/).reverse().join(" ") + end;
}

const SPACES_IN_LINE = /[\t\v\f \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]+/g;

/**
 * Clean OCR output. Options:
 *   digits: "keep" | "latin" | "arabic"   (default "keep")
 *   normalize: false | true                (default false: search form from arabic-kit, see README)
 *   reversed: "auto" | "fix" | "words" | "keep"
 *     auto (default): turn around lines spelled backwards (visual order), only with clear evidence
 *     fix: always turn around every line letter by letter
 *     words: turn around the word order of every line (words already spelled correctly)
 * Returns { text, reversedFixed }.
 */
export function cleanText(input, { digits = "keep", normalize: doNormalize = false, reversed = "auto" } = {}) {
  if (!DIGIT_MODES.includes(digits)) throw new RangeError(`digits must be one of ${DIGIT_MODES.join(", ")}`);
  if (!REVERSED_MODES.includes(reversed)) throw new RangeError(`reversed must be one of ${REVERSED_MODES.join(", ")}`);
  let text = String(input).replace(/\r\n?/g, "\n").replace(BIDI, "");
  // Presentation forms (for example the single-glyph lam-alef) back to ordinary letters.
  text = normalize(text, { diacritics: false, tatweel: false, alef: false, yaa: false, persianLetters: false, presentationForms: true, whitespace: false });
  let lines = text.split("\n").map((l) => l.replace(SPACES_IN_LINE, " ").trim());

  const reversedFixed = reversed === "fix" || (reversed === "auto" && looksReversed(lines.join("\n")));
  if (reversedFixed) lines = lines.map(fixReversedLine);
  else if (reversed === "words") lines = lines.map((l) => (ARABIC_LETTER.test(l) ? fixReversedWords(l) : l));

  if (doNormalize) lines = lines.map((l) => normalize(l));
  // Latin digits also take Latin signs inside a number: ١٢٫٥٠٠ becomes 12.500 and ١٬٢٥٠ becomes 1,250.
  if (digits === "latin") lines = lines.map((l) => toLatinDigits(l).replace(/(?<=\d)\u066B(?=\d)/g, ".").replace(/(?<=\d)\u066C(?=\d)/g, ","));
  else if (digits === "arabic") lines = lines.map((l) => toArabicDigits(toLatinDigits(l)));

  // At most one empty line in a row, none at the start or the end.
  const out = [];
  for (const l of lines) {
    if (l === "" && (out.length === 0 || out[out.length - 1] === "")) continue;
    out.push(l);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return { text: out.join("\n"), reversedFixed };
}

/** Remove what vision models add around a transcription: code fences and thinking blocks. */
export function stripModelWrapping(text) {
  // Only a thinking block at the very start is the model's own; the same tag later may be real text.
  let s = String(text).replace(/^\s*<think>[\s\S]*?<\/think>/i, "").trim();
  const fenced = s.match(/^```[^\n]*\n([\s\S]*?)\n?```$/);
  if (fenced) s = fenced[1];
  return s.trim();
}
