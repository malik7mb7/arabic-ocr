// Measure an engine on a folder of images that each have a true text next to them (name.gt.txt).

import { readdir, readFile } from "node:fs/promises";
import { join, extname, basename } from "node:path";
import { readImages } from "./ocr.js";
import { score } from "./metrics.js";
import { extractReceipt } from "./receipt.js";

export const FIELD_KEYS = Object.freeze(["date", "merchant", "total", "tax", "currency"]);

// Image type by extension, as named in image.js.
const IMAGE_EXT = new Map([[".png", "png"], [".jpg", "jpeg"], [".jpeg", "jpeg"], [".tif", "tiff"], [".tiff", "tiff"], [".bmp", "bmp"], [".webp", "webp"], [".gif", "gif"]]);

/** Pairs of { image, truth } in a folder, sorted by name. Images without a .gt.txt are skipped. */
export async function findSamples(dir) {
  const names = (await readdir(dir)).sort();
  const set = new Set(names);
  const out = [];
  for (const n of names) {
    if (!IMAGE_EXT.has(extname(n).toLowerCase())) continue;
    const gt = `${basename(n, extname(n))}.gt.txt`;
    const id = basename(n, extname(n));
    const fields = set.has(`${id}.fields.json`) ? join(dir, `${id}.fields.json`) : null;
    if (set.has(gt)) out.push({ image: join(dir, n), truth: join(dir, gt), fields, id, type: IMAGE_EXT.get(extname(n).toLowerCase()) });
  }
  return out;
}

const pct = (x) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 1000) / 10);

/**
 * Run the engine on every sample. Returns { engine, rows, total } where each row has
 * cer/wer (exact) and ncer/nwer (after arabic-kit normalization), as percentages.
 * Samples the engine cannot read, and samples whose true text is empty, are left out and listed in `skipped`.
 * The recognized text gets the same cleaning as with `read` (clean options) before it is scored.
 * `receipt` holds the options of extractReceipt ({ defaultCurrency, country }), as `receipt` takes them.
 */
export async function runBench(engine, dir, clean = {}, { onRow, onSkip, receipt = {} } = {}) {
  const samples = await findSamples(dir);
  if (!samples.length) throw new RangeError(`No images with a matching .gt.txt file in ${dir}`);
  const rows = [];
  const skipped = [];
  const skip = (id, reason) => {
    skipped.push({ id, reason });
    onSkip?.({ id, reason });
  };
  const sums = { chars: 0, charEdits: 0, words: 0, wordEdits: 0, nChars: 0, nCharEdits: 0, nWords: 0, nWordEdits: 0, ms: 0, fieldsRight: 0, fieldsOf: 0 };
  for (const s of samples) {
    if (engine.types && !engine.types.includes(s.type)) {
      skip(s.id, `the ${engine.name} engine does not take ${s.type} images`);
      continue;
    }
    const truth = (await readFile(s.truth, "utf8")).replace(/^\uFEFF/, "");
    if (!score(truth, "").chars) {
      skip(s.id, "the .gt.txt file is empty");
      continue;
    }
    const [r] = await readImages(engine, [s.image], clean);
    const exact = score(truth, r.text);
    const norm = score(truth, r.text, { normalized: true });
    const row = { id: s.id, cer: pct(exact.cer), wer: pct(exact.wer), ncer: pct(norm.cer), nwer: pct(norm.wer), ms: r.ms, text: r.text };
    if (s.fields) {
      const expected = JSON.parse(await readFile(s.fields, "utf8"));
      const got = extractReceipt(r.text, receipt);
      const wrong = FIELD_KEYS.filter((k) => (expected[k] ?? null) !== (got[k] ?? null)).map((k) => ({ field: k, expected: expected[k] ?? null, got: got[k] ?? null }));
      row.fields = { right: FIELD_KEYS.length - wrong.length, of: FIELD_KEYS.length, wrong };
      sums.fieldsRight += row.fields.right;
      sums.fieldsOf += row.fields.of;
    }
    rows.push(row);
    onRow?.(row);
    sums.chars += exact.chars;
    sums.charEdits += exact.charEdits;
    sums.words += exact.words;
    sums.wordEdits += exact.wordEdits;
    sums.nChars += norm.chars;
    sums.nCharEdits += norm.charEdits;
    sums.nWords += norm.words;
    sums.nWordEdits += norm.wordEdits;
    sums.ms += r.ms;
  }
  if (!rows.length) throw new RangeError(`No sample in ${dir} could be measured: ${skipped.map((x) => `${x.id} (${x.reason})`).join(", ")}`);
  const total = {
    samples: rows.length,
    cer: pct(sums.charEdits / sums.chars),
    wer: pct(sums.wordEdits / sums.words),
    ncer: pct(sums.nCharEdits / sums.nChars),
    nwer: pct(sums.nWordEdits / sums.nWords),
    ms: sums.ms,
  };
  if (sums.fieldsOf) total.fields = { right: sums.fieldsRight, of: sums.fieldsOf };
  return { engine: engine.label, rows, total, skipped };
}

/** A Markdown table of the results. */
export function formatBench({ engine, rows, total, skipped = [] }) {
  const lines = [
    `Engine: ${engine}`,
    "",
    "| Sample | CER % | WER % | CER % (normalized) | WER % (normalized) | Time ms |",
    "|---|---:|---:|---:|---:|---:|",
    ...rows.map((r) => `| ${r.id} | ${r.cer} | ${r.wer} | ${r.ncer} | ${r.nwer} | ${r.ms} |`),
    `| **All ${total.samples}** | **${total.cer}** | **${total.wer}** | **${total.ncer}** | **${total.nwer}** | ${total.ms} |`,
  ];
  const withFields = rows.filter((r) => r.fields);
  if (withFields.length) {
    lines.push("", "| Receipt | Fields right | Wrong |", "|---|---:|---|");
    for (const r of withFields) {
      const wrong = r.fields.wrong.map((w) => `${w.field}: ${w.got ?? "none"} (expected ${w.expected ?? "none"})`).join("; ");
      lines.push(`| ${r.id} | ${r.fields.right} of ${r.fields.of} | ${wrong.replace(/\|/g, "\\|") || "-"} |`);
    }
    lines.push(`| **All** | **${total.fields.right} of ${total.fields.of}** | |`);
  }
  if (skipped.length) {
    lines.push("", "Skipped:");
    for (const x of skipped) lines.push(`- ${x.id}: ${x.reason}`);
  }
  return lines.join("\n");
}
