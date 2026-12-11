// Error rates for OCR: character error rate (CER) and word error rate (WER).

import { normalize } from "./vendor/arabic-kit/text.js";
import { cleanText } from "./clean.js";

/** Edit distance (insertions, deletions, substitutions) between two arrays. */
export function editDistance(a, b) {
  if (a.length < b.length) [a, b] = [b, a];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let cur = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/** Text as it is compared: line breaks and runs of spaces become one space, direction marks removed. */
export function comparable(text, { normalized = false } = {}) {
  let s = cleanText(text, { reversed: "keep" }).text.replace(/\s+/g, " ").trim();
  if (normalized) s = normalize(s, { digits: "latin" }).toLowerCase();
  return s;
}

/**
 * Compare a recognized text with the true text.
 * Returns { chars, charEdits, cer, words, wordEdits, wer } for the chosen comparison.
 * An empty true text gives no rate: cer and wer are then null, because any error divided by zero is meaningless.
 */
export function score(reference, hypothesis, options = {}) {
  const ref = comparable(reference, options);
  const hyp = comparable(hypothesis, options);
  const refChars = [...ref];
  const refWords = ref ? ref.split(" ") : [];
  const charEdits = editDistance(refChars, [...hyp]);
  const wordEdits = editDistance(refWords, hyp ? hyp.split(" ") : []);
  return {
    chars: refChars.length,
    charEdits,
    cer: refChars.length ? charEdits / refChars.length : null,
    words: refWords.length,
    wordEdits,
    wer: refWords.length ? wordEdits / refWords.length : null,
  };
}
