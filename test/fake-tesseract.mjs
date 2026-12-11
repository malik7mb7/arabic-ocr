// A stand-in for the tesseract program, for tests. It never reads pixels.
// The test "images" are a real image signature followed by "TEXT:" and the text to return.
// Markers in that text: FAIL (exit 1), SLEEP (hang for a while).

import { readFileSync, writeFileSync, appendFileSync } from "node:fs";

const args = process.argv.slice(2);
if (process.env.FAKE_TESS_LOG) appendFileSync(process.env.FAKE_TESS_LOG, JSON.stringify(args) + "\n");

if (args.includes("--version")) {
  console.log("tesseract 5.5.3-fake\n leptonica-1.87.0");
  process.exit(0);
}
if (args.includes("--list-langs")) {
  console.log('List of available languages in "fake/" (2):\nara\nosd');
  process.exit(0);
}

const rest = [...args];
if (rest[0] === "--tessdata-dir") rest.splice(0, 2);
const [input, outBase, ...opts] = rest;
const configs = opts.filter((o, i) => !o.startsWith("-") && !opts[i - 1]?.startsWith("-"));

function textOf(file) {
  const raw = readFileSync(file).toString("utf8");
  const at = raw.indexOf("TEXT:");
  return at === -1 ? "" : raw.slice(at + 5);
}

if (configs.includes("pdf")) {
  const pages = readFileSync(input, "utf8").split(/\r?\n/).filter(Boolean);
  writeFileSync(`${outBase}.pdf`, `%PDF-1.5 fake with ${pages.length} pages\n`);
  process.exit(0);
}

const text = textOf(input);
if (text.includes("FAIL")) {
  console.error("Error: could not read the image");
  process.exit(1);
}
if (text.includes("SLEEP")) await new Promise((r) => setTimeout(r, 10_000));

if (configs.includes("txt")) writeFileSync(`${outBase}.txt`, text.replace(/\n/g, "\r\n") + "\r\n\f");
if (configs.includes("tsv")) {
  const header = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext";
  const words = text.split(/\s+/).filter(Boolean);
  const rows = words.map((w, i) => `5\t1\t1\t1\t1\t${i + 1}\t0\t0\t10\t10\t${w.length > 4 ? 40 : 95}\t${w}`);
  writeFileSync(`${outBase}.tsv`, [header, "1\t1\t0\t0\t0\t0\t0\t0\t100\t100\t-1\t", ...rows].join("\n") + "\n");
}
