import { test } from "node:test";
import assert from "node:assert/strict";
import { editDistance, score, comparable } from "../src/metrics.js";

test("editDistance counts insertions, deletions and substitutions", () => {
  assert.equal(editDistance([..."kitten"], [..."sitting"]), 3);
  assert.equal(editDistance([], [..."abc"]), 3);
  assert.equal(editDistance([..."abc"], []), 3);
  assert.equal(editDistance([..."كتاب"], [..."كتب"]), 1);
});

test("score gives CER and WER against the true text", () => {
  const s = score("الكتاب صديق", "الكتاب صديق");
  assert.equal(s.cer, 0);
  assert.equal(s.wer, 0);
  const t = score("الكتاب صديق", "الكتب صديق");
  assert.equal(t.charEdits, 1);
  assert.equal(t.chars, 11);
  assert.equal(t.wordEdits, 1);
  assert.equal(t.wer, 0.5);
});

test("line breaks, spaces and direction marks do not count as errors", () => {
  assert.equal(score("سطر\nثان", "سطر   ثان\u200E\n\n").cer, 0);
});

test("normalized comparison ignores diacritics, letter forms and digit style", () => {
  assert.equal(comparable("العِلْمُ ١٢", { normalized: true }), "العلم 12");
  assert.ok(score("العِلْمُ نُورٌ", "العلم نور").cer > 0);
  assert.equal(score("العِلْمُ نُورٌ", "العلم نور", { normalized: true }).cer, 0);
});

test("an empty true text gives no rate (null), never 0 or Infinity", () => {
  assert.deepEqual(score("", "x"), { chars: 0, charEdits: 1, cer: null, words: 0, wordEdits: 1, wer: null });
  assert.deepEqual(score("  \n ", "نص مختلق تماما"), { chars: 0, charEdits: 14, cer: null, words: 0, wordEdits: 3, wer: null });
});
