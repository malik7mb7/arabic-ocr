import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { main, VERSION, hideHome } from "../src/cli.js";
import { homedir } from "node:os";
import { memoryIo, tempDir, fakeImage } from "./helpers.js";
import { score } from "../src/metrics.js";

const run = async (args, opts) => {
  const io = memoryIo(opts);
  const code = await main(args, io);
  return { code, out: io.out, err: io.err };
};

test("help, version and wrong usage", async () => {
  const help = (await run(["--help"])).out;
  assert.match(help, /arabic-ocr read <image\.\.\.>/);
  for (const word of ["--max-tokens", "--country", "ARABIC_OCR_TESSERACT", "ARABIC_OCR_API_KEY", "ARABIC_OCR_COUNTRY"]) assert.ok(help.includes(word), word);
  assert.equal((await run(["--version"])).out, `${VERSION}\n`);
  assert.equal((await run([])).code, 2);
  assert.equal((await run(["scan"])).code, 2);
  assert.equal((await run(["read", "--bogus"])).code, 2);
  assert.match((await run(["read", "a.png", "--engine", "cloud"])).err, /--engine must be one of/);
  assert.match((await run(["read", "a.png", "--model", "x"])).err, /--model is for --engine ollama/);
  assert.match((await run(["read", "a.png", "--engine", "ollama", "--psm", "3"])).err, /--psm is for --engine tesseract/);
  assert.match((await run(["read", "a.png", "--digits", "roman"])).err, /--digits must be/);
  assert.match((await run(["read", "a.png", "--timeout=0"])).err, /--timeout must be a positive number/);
});

test("read prints clean text; several files get a header each", async () => {
  const dir = tempDir();
  const a = fakeImage(dir, "a.png", "سطر \u200Fأول ٣");
  const b = fakeImage(dir, "b.png", "سطر ثان");
  const one = await run(["read", a, "--digits", "latin"]);
  assert.equal(one.code, 0);
  assert.equal(one.out, "سطر أول 3\n");
  const two = await run(["read", a, b]);
  assert.equal(two.out, `==> ${a} <==\nسطر أول ٣\n\n==> ${b} <==\nسطر ثان\n`);
});

test("read --format json has text, confidence and timing", async () => {
  const dir = tempDir();
  const r = await run(["read", fakeImage(dir, "a.png", "نص قصير"), "--format", "json"]);
  const data = JSON.parse(r.out);
  assert.match(data.engine, /^tesseract 5\.5\.3-fake/);
  assert.equal(data.results[0].text, "نص قصير");
  assert.equal(data.results[0].confidence.words, 2);
  assert.equal(typeof data.results[0].ms, "number");
});

test("read --out writes a file and will not replace one without --force", async () => {
  const dir = tempDir();
  const img = fakeImage(dir, "a.png", "نص");
  const out = join(dir, "out.txt");
  assert.equal((await run(["read", img, "--out", out])).code, 0);
  assert.equal(readFileSync(out, "utf8"), "نص\n");
  const again = await run(["read", img, "--out", out]);
  assert.equal(again.code, 2);
  assert.match(again.err, /already exists/);
  assert.equal((await run(["read", img, "--out", out, "--force"])).code, 0);
});

test("read --format pdf needs --out and writes the PDF", async () => {
  const dir = tempDir();
  const img = fakeImage(dir, "a.png", "نص");
  assert.match((await run(["read", img, "--format", "pdf"])).err, /needs --out/);
  const r = await run(["read", img, "--format", "pdf", "--out", join(dir, "o.pdf")]);
  assert.equal(r.code, 0);
  assert.match(r.err, /Wrote .*o\.pdf \(1 page, \d+ bytes\)/);
  assert.match((await run(["read", img, "--format", "pdf", "--out", join(dir, "p.pdf"), "--digits", "latin"])).err, /do not change the PDF text layer/);
});

test("input problems exit with 1 and a message", async () => {
  const dir = tempDir();
  writeFileSync(join(dir, "doc.pdf"), "%PDF-1.7");
  const r = await run(["read", join(dir, "doc.pdf")]);
  assert.equal(r.code, 1);
  assert.match(r.err, /^Error: Not a supported image/);
  assert.equal((await run(["read", fakeImage(dir, "f.png", "FAIL")])).code, 1);
});

test("a remote model server is refused before any file is read", async () => {
  const r = await run(["read", "whatever.png", "--engine", "ollama", "--url", "https://ocr.example.com"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /Refusing to send documents to https:\/\/ocr\.example\.com/);
});

test("receipt prints fields as JSON and adds rows to a CSV file", async () => {
  const dir = tempDir();
  const text = readFileSync(new URL("../testset/images/09-receipt-jod.gt.txt", import.meta.url), "utf8");
  const img = fakeImage(dir, "r.png", text);
  const r = await run(["receipt", img]);
  assert.equal(r.code, 0);
  const fields = JSON.parse(r.out);
  assert.deepEqual({ ...fields, warnings: undefined, file: undefined }, { date: "2026-02-14", merchant: "مخبز المثال", total: "3.770", tax: "0.520", currency: "JOD", currencyText: "دينار", currencyNote: null, warnings: undefined, file: undefined });

  const csv = join(dir, "expenses.csv");
  assert.equal((await run(["receipt", img, "--csv", csv])).code, 0);
  assert.equal((await run(["receipt", img, "--csv", csv])).code, 0);
  const lines = readFileSync(csv, "utf8").split("\r\n");
  assert.equal(lines[0], "\uFEFFdate,merchant,total,tax,currency,file");
  assert.equal(lines.length, 4);
  assert.match(lines[1], /^"2026-02-14","مخبز المثال","3\.770","0\.520","JOD",/);

  writeFileSync(join(dir, "other.csv"), "a,b\n");
  assert.match((await run(["receipt", img, "--csv", join(dir, "other.csv")])).err, /has other columns/);
});

test("receipt warns about missing fields and takes a default currency", async () => {
  const dir = tempDir();
  const r = await run(["receipt", fakeImage(dir, "r.png", "متجر\nالإجمالي: 5.000"), "--currency", "JOD", "--format", "csv"]);
  assert.match(r.err, /no date found/);
  assert.match(r.out, /^date,merchant,total,tax,currency,file\n"","متجر","5\.000","","JOD",/);
  assert.match((await run(["receipt", "x.png", "--currency", "dinar"])).err, /three-letter code/);
});

// Made-up receipt with a plain dirham and no sign of the country.
const DIRHAM_RECEIPT = "متجر المثال\nالتاريخ: 01/03/2026\nالإجمالي: 50.00 درهم";

test("receipt: --country settles a plain dirham", async () => {
  const dir = tempDir();
  const img = fakeImage(dir, "r.png", DIRHAM_RECEIPT);
  const ae = await run(["receipt", img, "--country", "AE"]);
  assert.equal(ae.code, 0);
  assert.equal(JSON.parse(ae.out).currency, "AED");
  const ma = JSON.parse((await run(["receipt", img, "--country", "ma"])).out);
  assert.equal(ma.currency, "MAD");
  assert.equal(ma.currencyText, "درهم");
  assert.match(ma.currencyNote, /because the country is MA/);
});

test("receipt: ARABIC_OCR_COUNTRY is the default, and --country wins over it", async () => {
  const dir = tempDir();
  const img = fakeImage(dir, "r.png", DIRHAM_RECEIPT);
  const env = { ARABIC_OCR_COUNTRY: "MA" };
  assert.equal(JSON.parse((await run(["receipt", img], { env })).out).currency, "MAD");
  assert.equal(JSON.parse((await run(["receipt", img, "--country", "AE"], { env })).out).currency, "AED");
  assert.equal(JSON.parse((await run(["receipt", img], { env: { ARABIC_OCR_COUNTRY: "" } })).out).currency, null);
  // An explicit country wins over signs in the text.
  const dubai = fakeImage(dir, "d.png", `${DIRHAM_RECEIPT}\nدبي`);
  assert.equal(JSON.parse((await run(["receipt", dubai], { env })).out).currency, "MAD");
});

test("receipt: without a country, signs in the text decide, and none leaves the currency unknown", async () => {
  const dir = tempDir();
  const tangier = fakeImage(dir, "t.png", `${DIRHAM_RECEIPT}\nهاتف: +212 500 000 000`);
  assert.equal(JSON.parse((await run(["receipt", tangier])).out).currency, "MAD");
  const plain = await run(["receipt", fakeImage(dir, "p.png", DIRHAM_RECEIPT), "--format", "csv"]);
  assert.equal(plain.code, 0);
  assert.match(plain.err, /may be the UAE dirham \(AED\) or the Moroccan dirham \(MAD\)/);
  assert.match(plain.out, /\n"2026-03-01","متجر المثال","50\.00","","درهم",/);
});

test("receipt: an unknown country code is a usage error", async () => {
  const bad = await run(["receipt", "x.png", "--country", "SA"]);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /--country must be AE or MA \(the UAE or Morocco\), not "SA"/);
  const env = await run(["receipt", "x.png"], { env: { ARABIC_OCR_COUNTRY: "Morocco" } });
  assert.equal(env.code, 2);
  assert.match(env.err, /ARABIC_OCR_COUNTRY must be AE or MA/);
});

test("clean reads standard input or a file", async () => {
  const r = await run(["clean", "--digits", "latin"], { stdin: "\uFEFFنص\u200E ١٢\r\n" });
  assert.equal(r.out, "نص 12\n");
  const dir = tempDir();
  const file = join(dir, "in.txt");
  writeFileSync(file, readFileSync(new URL("./fixtures/pdf-text-layer.txt", import.meta.url)));
  const f = await run(["clean", file]);
  assert.match(f.out, /^تفتح المكتبة العامة/);
  assert.match(f.err, /looked reversed/);
  assert.equal((await run(["clean", file, "other.txt"])).code, 2);
});

test("bench scores a folder of images against their true texts", async () => {
  const dir = tempDir();
  const set = join(dir, "set");
  mkdirSync(set);
  fakeImage(set, "a.png", "الكتاب صديق");
  writeFileSync(join(set, "a.gt.txt"), "الكتاب صديق\n");
  fakeImage(set, "b.png", "الكتب صديق");
  writeFileSync(join(set, "b.gt.txt"), "الكتاب صديق\n");
  fakeImage(set, "c.png", "متجر\nالإجمالي: 2.000 دينار");
  writeFileSync(join(set, "c.gt.txt"), "متجر\nالإجمالي: 2.000 دينار\n");
  writeFileSync(join(set, "c.fields.json"), JSON.stringify({ date: "2026-01-01", merchant: "متجر", total: "2.000", tax: null, currency: "JOD" }));
  fakeImage(set, "no-truth.png", "x");
  const r = await run(["bench", set]);
  assert.equal(r.code, 0);
  assert.match(r.out, /\| a \| 0 \| 0 \|/);
  assert.match(r.out, /\| b \| 9\.1 \| 50 \|/);
  assert.match(r.out, /\| c \| 4 of 5 \| date: none \(expected 2026-01-01\) \|/);
  assert.doesNotMatch(r.out, /no-truth/);
  const json = JSON.parse((await run(["bench", set, "--json"])).out);
  assert.equal(json.total.samples, 3);
  assert.equal(json.total.fields.right, 4);
  const expectedCer = Math.round((score("الكتاب صديق", "الكتب صديق").charEdits / (11 + 11 + 25)) * 1000) / 10;
  assert.equal(json.total.cer, expectedCer);
  assert.match((await run(["bench", dir])).err, /No images with a matching \.gt\.txt/);
});

test("doctor reports a ready tesseract and missing languages", async () => {
  const ok = await run(["doctor"]);
  assert.equal(ok.code, 0);
  assert.match(ok.out, /Tesseract: 5\.5\.3-fake[\s\S]*Languages: ara, osd[\s\S]*Ready\./);
  const missing = await run(["doctor", "--lang", "ara+eng", "--json"]);
  assert.equal(missing.code, 1);
  assert.deepEqual(JSON.parse(missing.out).missing, ["eng"]);
});

test("doctor reports an unreachable model server without crashing", async () => {
  const r = await run(["doctor", "--engine", "ollama", "--url", "http://127.0.0.1:9"]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Problem: Cannot reach[\s\S]*Not ready\./);
  assert.ok(!existsSync("whatever.png"));
});

test("doctor shows the home folder as ~ so a pasted report does not name the user", async () => {
  const home = homedir();
  assert.equal(hideHome(join(home, "tools", "tesseract.exe")), "~/tools/tesseract.exe");
  assert.equal(hideHome("/usr/bin/tesseract"), "/usr/bin/tesseract");
});

test("bench leaves out a sample whose true text is empty and never prints Infinity", async () => {
  const set = tempDir();
  fakeImage(set, "a.png", "الكتاب صديق");
  writeFileSync(join(set, "a.gt.txt"), "الكتاب صديق\n");
  fakeImage(set, "blank.png", "نص مختلق تماما");
  writeFileSync(join(set, "blank.gt.txt"), "\uFEFF \n");
  const r = await run(["bench", set]);
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.out, /Infinity|NaN/);
  assert.match(r.out, /\| \*\*All 1\*\* \| \*\*0\*\* \|/);
  assert.match(r.out, /Skipped:\n- blank: the \.gt\.txt file is empty/);
  assert.match(r.err, /blank: skipped, the \.gt\.txt file is empty/);
  const json = JSON.parse((await run(["bench", set, "--json"])).out);
  assert.deepEqual(json.skipped, [{ id: "blank", reason: "the .gt.txt file is empty" }]);

  const onlyBlank = tempDir();
  fakeImage(onlyBlank, "blank.png", "x");
  writeFileSync(join(onlyBlank, "blank.gt.txt"), "");
  const bad = await run(["bench", onlyBlank]);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /No sample .* could be measured: blank \(the \.gt\.txt file is empty\)/);
  assert.doesNotMatch(bad.out + bad.err, /Infinity|NaN/);
});

test("bench skips image types a vision engine does not take, with a message", async () => {
  const { createEngine } = await import("../src/ocr.js");
  const { runBench, formatBench } = await import("../src/bench.js");
  const { ENGINE_TYPES } = await import("../src/image.js");
  const set = tempDir();
  fakeImage(set, "a.png", "نص");
  writeFileSync(join(set, "a.gt.txt"), "نص\n");
  fakeImage(set, "b.gif", "نص", Buffer.from("GIF89a"));
  writeFileSync(join(set, "b.gt.txt"), "نص\n");
  fakeImage(set, "c.tif", "نص", Buffer.from([0x49, 0x49, 0x2a, 0x00]));
  writeFileSync(join(set, "c.gt.txt"), "نص\n");
  const tess = await createEngine({ tesseractCommand: memoryIo().tesseractCommand });
  const visionLike = { ...tess, name: "ollama", types: ENGINE_TYPES.vision };
  const seen = [];
  const result = await runBench(visionLike, set, {}, { onSkip: (x) => seen.push(x.id) });
  assert.deepEqual(result.rows.map((r) => r.id), ["a"]);
  assert.deepEqual(seen, ["b", "c"]);
  assert.match(formatBench(result), /- b: the ollama engine does not take gif images\n- c: the ollama engine does not take tiff images/);
  const all = await runBench(tess, set);
  assert.deepEqual(all.rows.map((r) => r.id), ["a", "b", "c"]);
  assert.deepEqual(all.skipped, []);
});

test("an output path that is a folder is a short error, not a stack trace", async () => {
  const dir = tempDir();
  const img = fakeImage(dir, "r.png", "نص");
  const r = await run(["read", img, "--out", dir, "--force"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /^Cannot use .*: EISDIR\n$/);
});

test("--csv starts a new line when the file does not end with one", async () => {
  const dir = tempDir();
  const img = fakeImage(dir, "r.png", "متجر\nالتاريخ: 14/02/2026\nالإجمالي: 5.000 دينار");
  const csv = join(dir, "expenses.csv");
  writeFileSync(csv, '\uFEFFdate,merchant,total,tax,currency,file\r\n"2026-01-01","a","1.000","","JOD","x.png"');
  assert.equal((await run(["receipt", img, "--csv", csv])).code, 0);
  const lines = readFileSync(csv, "utf8").split("\r\n");
  assert.equal(lines.length, 4);
  assert.match(lines[1], /"x\.png"$/);
  assert.match(lines[2], /^"2026-02-14","متجر","5\.000"/);
});

test("bench reads receipt fields with the same --country and --currency as receipt", async () => {
  const dir = tempDir();
  const set = join(dir, "set");
  mkdirSync(set);
  fakeImage(set, "d.png", "متجر\nالتاريخ: 01/01/2026\nالإجمالي: 2.00 درهم");
  writeFileSync(join(set, "d.gt.txt"), "متجر\nالتاريخ: 01/01/2026\nالإجمالي: 2.00 درهم\n");
  writeFileSync(join(set, "d.fields.json"), JSON.stringify({ date: "2026-01-01", merchant: "متجر", total: "2.00", tax: null, currency: "MAD" }));
  fakeImage(set, "e.png", "متجر\nالتاريخ: 01/01/2026\nالإجمالي: 3.000");
  writeFileSync(join(set, "e.gt.txt"), "متجر\nالتاريخ: 01/01/2026\nالإجمالي: 3.000\n");
  writeFileSync(join(set, "e.fields.json"), JSON.stringify({ date: "2026-01-01", merchant: "متجر", total: "3.000", tax: null, currency: "JOD" }));
  const plain = JSON.parse((await run(["bench", set, "--json"])).out);
  assert.equal(plain.total.fields.right, 8);
  const set2 = JSON.parse((await run(["bench", set, "--json", "--country", "MA", "--currency", "JOD"])).out);
  assert.equal(set2.total.fields.right, 10);
  assert.equal((await run(["bench", set, "--country", "SA"])).code, 2);
  assert.equal((await run(["bench", set, "--currency", "dinar"])).code, 2);
});
