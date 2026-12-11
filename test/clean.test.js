import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { cleanText, fixReversedLine, fixReversedWords, looksReversed, stripModelWrapping } from "../src/clean.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const testset = new URL("../testset/images/", import.meta.url);

test("direction marks that tesseract puts around numbers are removed (real output)", () => {
  const raw = fixture("tesseract-05-indic-digits.txt");
  assert.match(raw, /\u200E/);
  const { text } = cleanText(raw);
  assert.doesNotMatch(text, /[\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/);
  assert.match(text, /^رقم الطلب/);
});

test("line endings, spaces and empty lines are tidied", () => {
  const { text } = cleanText("\r\n\r\nسطر   أول\t\r\n\r\n\r\n\r\n  سطر ثان \f\r\n\r\n");
  assert.equal(text, "سطر أول\n\nسطر ثان");
});

test("presentation forms become ordinary letters", () => {
  assert.equal(cleanText("ﻻﻣﺎ").text, "لامـا".replace("ـ", ""));
  assert.equal(cleanText("ﻻ").text, "لا");
});

test("digits: keep, latin and arabic", () => {
  const input = "المبلغ ١٢٫٥ و 30";
  assert.equal(cleanText(input).text, input);
  assert.equal(cleanText(input, { digits: "latin" }).text, "المبلغ 12.5 و 30");
  assert.equal(cleanText(input, { digits: "arabic" }).text, "المبلغ ١٢٫٥ و ٣٠");
  assert.equal(cleanText("۱۲۳", { digits: "latin" }).text, "123");
  // The Arabic decimal and thousands signs change only between digits.
  assert.equal(cleanText("١٬٢٥٠٫٥٠٠ ، ٫", { digits: "latin" }).text, "1,250.500 ، ٫");
  assert.equal(cleanText("١٢٫٥", { digits: "arabic" }).text, "١٢٫٥");
});

test("normalize uses arabic-kit's search form, line by line", () => {
  const { text } = cleanText("العِلْمُ نُورٌ\nإلى مستشفى", { normalize: true });
  assert.equal(text, "العلم نور\nالي مستشفي");
});

test("bad option values are refused", () => {
  assert.throws(() => cleanText("x", { digits: "roman" }), RangeError);
  assert.throws(() => cleanText("x", { reversed: "maybe" }), RangeError);
});

test("text in visual order from a tesseract PDF text layer is turned around (real output)", () => {
  const raw = fixture("pdf-text-layer.txt");
  assert.ok(looksReversed(raw));
  const { text, reversedFixed } = cleanText(raw);
  assert.equal(reversedFixed, true);
  const truth = readFileSync(new URL("01-sentence-arial.gt.txt", testset), "utf8").trim();
  assert.equal(text.split("\n")[0], truth);
  assert.match(text, /فاستراح المسافرون قرب النبع قبل أن يكملوا الطريق\.$/);
});

test("no true text of the test set is taken for reversed text", () => {
  for (const name of readdirSync(testset).filter((n) => n.endsWith(".gt.txt"))) {
    const truth = readFileSync(new URL(name, testset), "utf8");
    assert.equal(looksReversed(truth), false, name);
    assert.equal(cleanText(truth).reversedFixed, false, name);
  }
});

test("short or unclear text is left alone in auto mode", () => {
  assert.equal(cleanText("باتكلا").reversedFixed, false);
  assert.equal(cleanText("Hello 2026").reversedFixed, false);
});

test("fixReversedLine keeps numbers and Latin words in their own order and mirrors brackets", () => {
  assert.equal(fixReversedLine("2026/02/14 :خيراتلا"), "التاريخ: 2026/02/14");
  assert.equal(fixReversedLine("PDF تافلم"), "ملفات PDF");
  assert.equal(fixReversedLine("3.770 (لاثم)"), "(مثال) 3.770");
  assert.equal(fixReversedLine("Only Latin 123"), "Only Latin 123");
});

test("fixReversedLine keeps diacritics on their letters", () => {
  const logical = "العِلْمُ نُورٌ";
  const visual = [...logical.match(/\P{M}\p{M}*/gu)].reverse().join("");
  assert.equal(fixReversedLine(visual), logical);
});

test("reversed: fix and keep force the choice", () => {
  const visual = "باتكلا";
  assert.equal(cleanText(visual, { reversed: "fix" }).text, "الكتاب");
  const raw = fixture("pdf-text-layer.txt");
  assert.equal(cleanText(raw, { reversed: "keep" }).reversedFixed, false);
});

test("reversed: words repairs word order from a vision model (real output)", () => {
  const raw = fixture("qwen2.5vl-14-majalla.txt");
  const truth = readFileSync(new URL("14-majalla.gt.txt", testset), "utf8").trim();
  assert.notEqual(cleanText(raw).text, truth);
  assert.equal(cleanText(raw, { reversed: "words" }).text, truth);
  assert.equal(fixReversedWords("ثالث ثان أول؟"), "أول ثان ثالث؟");
  assert.equal(cleanText("one two", { reversed: "words" }).text, "one two");
});

test("stripModelWrapping removes code fences and thinking blocks", () => {
  assert.equal(stripModelWrapping("```text\nسطر\nآخر\n```"), "سطر\nآخر");
  assert.equal(stripModelWrapping("<think>hmm</think>\nنص"), "نص");
  assert.equal(stripModelWrapping("  نص عادي  "), "نص عادي");
});

// Correct Arabic that must never be taken for reversed text (review findings).
const MUST_NOT_FLIP = [
  "مثلا: اكتب أولا اسمك كاملا",
  "شكرا لك يا عم، هذا لك",
  "اقرأ النص كاملا وببطء قليلا ثم أعد قراءته مثلا",
  "Hello World أهلا وسهلا جميلا 2026-02-14",
  "سجل أولا ثم ادفع نقدا فورا مثلا",
  "أهلا وسهلا بكم",
];

test("correct text with words ending in لا, or the words لك عم ام, is never reversed", () => {
  for (const t of MUST_NOT_FLIP) {
    assert.equal(looksReversed(t), false, t);
    const r = cleanText(t);
    assert.equal(r.reversedFixed, false, t);
    assert.equal(r.text, t);
  }
  const page = MUST_NOT_FLIP.join("\n");
  assert.equal(cleanText(page).text, page);
});

test("one reversed line does not flip a page of correct lines", () => {
  const reversed = fixReversedLine("في هذه المدينة مكتبة كبيرة");
  assert.equal(looksReversed(reversed), true);
  const page = ["تفتح المكتبة العامة أبوابها في الصباح", reversed, "يقرأ الطلاب في القاعة الكبيرة"].join("\n");
  assert.equal(looksReversed(page), false);
  assert.equal(cleanText(page).text, page);
});

test("a run of Latin words keeps its order and the percent sign stays with its number", () => {
  assert.equal(fixReversedLine("2026 نم %16 يف New York ترز"), "زرت New York في 16% من 2026");
  assert.equal(fixReversedLine("Abu Dhabi Mall :ناكملا"), "المكان: Abu Dhabi Mall");
});

test("only a thinking block at the start is removed; the same tag inside the text stays", () => {
  assert.equal(stripModelWrapping("<think>planning</think>\nنص"), "نص");
  assert.equal(stripModelWrapping("اكتب الوسم <think> في الملف ثم </think> بعده"), "اكتب الوسم <think> في الملف ثم </think> بعده");
  assert.equal(stripModelWrapping("سطر أول\n<think>ليس من النموذج</think>"), "سطر أول\n<think>ليس من النموذج</think>");
});
