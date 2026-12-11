// Command line interface. main() takes the arguments and the streams, so tests can run it in-process.

import { parseArgs } from "node:util";
import { homedir } from "node:os";
import { readFile, writeFile, appendFile, stat, open } from "node:fs/promises";
import { createEngine, readImages, makePdf, ENGINES } from "./ocr.js";
import { cleanText, DIGIT_MODES, REVERSED_MODES } from "./clean.js";
import { extractReceipt, csvRow, csvHeader, CSV_COLUMNS, COUNTRIES } from "./receipt.js";
import { runBench, formatBench } from "./bench.js";
import { listLanguages, DEFAULT_LANG } from "./engines/tesseract.js";
import { listVisionModels, DEFAULT_MODEL, DEFAULT_URLS } from "./engines/vision.js";
import { InputError } from "./image.js";
import { EngineError } from "./engines/tesseract.js";

export const VERSION = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")).version;

const HELP = `arabic-ocr ${VERSION}: read Arabic text from images on this machine.

Usage:
  arabic-ocr read <image...> [options]      Print the text of each image
  arabic-ocr receipt <image...> [options]   Find date, shop, total, tax and currency
  arabic-ocr clean [file]                   Clean Arabic text from a file or standard input
  arabic-ocr bench <folder> [options]       Measure accuracy on images with name.gt.txt files
  arabic-ocr doctor [options]               Check that an engine is installed and ready

Engine options:
  --engine <name>       tesseract (default), ollama or openai (a local OpenAI-compatible server)
  --tesseract <path>    Full path to the tesseract program
  --tessdata <folder>   Folder with the .traineddata language files
  --lang <langs>        Tesseract languages (default ara; ara+eng for pages with English words)
  --psm <n>             Tesseract page segmentation mode, 0-13 (default 6: one block of text;
                        3 = automatic layout, for pages with columns)
  --dpi <n>             Resolution of the image, if the file does not say
  --url <url>           Model server on this machine (default ${DEFAULT_URLS.ollama} or ${DEFAULT_URLS.openai})
  --model <name>        Vision model (default ${DEFAULT_MODEL})
  --timeout <seconds>   Time limit for each image (default 120 for tesseract, 300 for models)
  --max-tokens <n>      Longest answer a vision model may give (default 2048)

Text options:
  --digits <mode>       keep (default), latin (0-9, and ٫ ٬ inside numbers become . ,)
                        or arabic (٠-٩)
  --normalize           Search form: no diacritics or tatweel, one form of alef and yaa
  --reversed <mode>     auto (default: fix lines spelled backwards when clear), fix, keep,
                        or words (turn around the word order of each line)

Output options:
  --format <f>          read: text (default), json or pdf (searchable PDF, tesseract only)
                        receipt: json (default) or csv
  --out <file>          Write to a file instead of the screen (needed for pdf)
  --force               Replace --out if it exists
  --csv <file>          receipt: add one row per image to this CSV file (made if missing)
  --currency <code>     receipt, bench: currency when the text names none, like JOD
  --country <code>      receipt, bench: AE or MA, the country of a plain dirham (درهم, DH, Dhs):
                        AE gives AED, MA gives MAD. Without it, the receipt text is searched
                        for signs of the country; if there are none, the currency stays unknown
  --json                bench and doctor: print JSON
  -h, --help            Show this help
  -v, --version         Show the version

Environment variables:
  ARABIC_OCR_TESSERACT  Full path to the tesseract program (same as --tesseract)
  ARABIC_OCR_API_KEY    Key sent to the local model server, if it needs one
  ARABIC_OCR_TEMP       Folder for temporary copies (Windows: needed when the temp path is not plain A-Z)
  ARABIC_OCR_COUNTRY    receipt, bench: default for --country (AE or MA); --country takes precedence

Documents stay on this machine: tesseract runs locally, and model servers must be on localhost.`;

const OPTIONS = {
  engine: { type: "string" },
  tesseract: { type: "string" },
  tessdata: { type: "string" },
  lang: { type: "string" },
  psm: { type: "string" },
  dpi: { type: "string" },
  url: { type: "string" },
  model: { type: "string" },
  timeout: { type: "string" },
  "max-tokens": { type: "string" },
  digits: { type: "string" },
  normalize: { type: "boolean" },
  reversed: { type: "string" },
  format: { type: "string" },
  out: { type: "string" },
  force: { type: "boolean" },
  csv: { type: "string" },
  currency: { type: "string" },
  country: { type: "string" },
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

class UsageError extends Error {}

function positiveNumber(value, name) {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new UsageError(`--${name} must be a positive number`);
  return n;
}

function engineOptions(v, io) {
  const env = io.env ?? {};
  if (v.engine && !ENGINES.includes(v.engine)) throw new UsageError(`--engine must be one of ${ENGINES.join(", ")}`);
  const engine = v.engine ?? "tesseract";
  const tessOnly = ["tesseract", "tessdata", "lang", "psm", "dpi"].filter((k) => v[k] !== undefined);
  const visionOnly = ["url", "model", "max-tokens"].filter((k) => v[k] !== undefined);
  if (engine === "tesseract" && visionOnly.length) throw new UsageError(`--${visionOnly[0]} is for --engine ollama or openai`);
  if (engine !== "tesseract" && tessOnly.length) throw new UsageError(`--${tessOnly[0]} is for --engine tesseract`);
  const timeout = positiveNumber(v.timeout, "timeout");
  return {
    engine,
    tesseract: v.tesseract ?? (env.ARABIC_OCR_TESSERACT || undefined),
    tessdata: v.tessdata,
    lang: v.lang,
    psm: v.psm === undefined ? undefined : Number(v.psm),
    dpi: v.dpi === undefined ? undefined : Number(v.dpi),
    url: v.url,
    model: v.model,
    maxTokens: positiveNumber(v["max-tokens"], "max-tokens"),
    timeoutMs: timeout === undefined ? undefined : timeout * 1000,
    apiKey: env.ARABIC_OCR_API_KEY || undefined,
    // Tests pass a stand-in program here; the command line has no option for it.
    tesseractCommand: io.tesseractCommand,
  };
}

function cleanOptions(v) {
  if (v.digits !== undefined && !DIGIT_MODES.includes(v.digits)) throw new UsageError(`--digits must be one of ${DIGIT_MODES.join(", ")}`);
  if (v.reversed !== undefined && !REVERSED_MODES.includes(v.reversed)) throw new UsageError(`--reversed must be one of ${REVERSED_MODES.join(", ")}`);
  return { digits: v.digits ?? "keep", normalize: Boolean(v.normalize), reversed: v.reversed ?? "auto" };
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function writeOut(v, content, io) {
  if (!v.out) {
    io.stdout.write(content.endsWith("\n") ? content : `${content}\n`);
    return;
  }
  if (!v.force && (await exists(v.out))) throw new UsageError(`${v.out} already exists. Use --force to replace it.`);
  await writeFile(v.out, content.endsWith("\n") ? content : `${content}\n`, "utf8");
  io.stderr.write(`Wrote ${v.out}\n`);
}

function jsonResult(r) {
  const out = { file: r.file, text: r.text, ms: r.ms };
  if (r.reversedFixed) out.reversedFixed = true;
  if (r.confidence) {
    out.confidence = { mean: r.confidence.mean, words: r.confidence.words, low: r.confidence.low.slice(0, 20) };
  }
  return out;
}

async function cmdRead(files, v, io) {
  const format = v.format ?? "text";
  if (!["text", "json", "pdf"].includes(format)) throw new UsageError("--format must be text, json or pdf for read");
  if (!files.length) throw new UsageError("read needs at least one image");
  const engine = await createEngine(engineOptions(v, io));
  if (format === "pdf") {
    if (!v.out) throw new UsageError("--format pdf needs --out <file.pdf>");
    if (!v.force && (await exists(v.out))) throw new UsageError(`${v.out} already exists. Use --force to replace it.`);
    if (v.digits || v.normalize || v.reversed) io.stderr.write("Note: --digits, --normalize and --reversed do not change the PDF text layer.\n");
    const r = await makePdf(engine, files, v.out);
    io.stderr.write(`Wrote ${v.out} (${r.pages} page${r.pages === 1 ? "" : "s"}, ${r.bytes} bytes)\n`);
    return 0;
  }
  const results = await readImages(engine, files, cleanOptions(v));
  if (format === "json") return writeOut(v, JSON.stringify({ engine: engine.label, results: results.map(jsonResult) }, null, 2), io).then(() => 0);
  const text = results.length === 1 ? results[0].text : results.map((r) => `==> ${r.file} <==\n${r.text}`).join("\n\n");
  await writeOut(v, text, io);
  return 0;
}

// The country of a plain dirham: --country, else ARABIC_OCR_COUNTRY, else none (the text decides).
function receiptCountry(v, io) {
  const env = io.env?.ARABIC_OCR_COUNTRY || undefined;
  const [name, value] = v.country !== undefined ? ["--country", v.country] : ["ARABIC_OCR_COUNTRY", env];
  if (value === undefined) return null;
  const c = value.trim().toUpperCase();
  if (!COUNTRIES.includes(c)) throw new UsageError(`${name} must be ${COUNTRIES.join(" or ")} (the UAE or Morocco), not ${JSON.stringify(value)}`);
  return c;
}

// The options of extractReceipt from --currency, --country and ARABIC_OCR_COUNTRY; receipt and bench share them.
function receiptOptions(v, io) {
  if (v.currency !== undefined && !/^[A-Z]{3}$/.test(v.currency)) throw new UsageError("--currency must be a three-letter code like JOD");
  return { defaultCurrency: v.currency ?? null, country: receiptCountry(v, io) };
}

async function endsWithLineBreak(path) {
  const { size } = await stat(path);
  if (!size) return true;
  const fh = await open(path, "r");
  try {
    const { buffer } = await fh.read(Buffer.alloc(1), 0, 1, size - 1);
    return buffer[0] === 0x0a || buffer[0] === 0x0d;
  } finally {
    await fh.close();
  }
}

async function cmdReceipt(files, v, io) {
  const format = v.format ?? "json";
  if (!["json", "csv"].includes(format)) throw new UsageError("--format must be json or csv for receipt");
  if (!files.length) throw new UsageError("receipt needs at least one image");
  const receipt = receiptOptions(v, io);
  const engine = await createEngine(engineOptions(v, io));
  const results = await readImages(engine, files, cleanOptions(v));
  const rows = results.map((r) => ({ ...extractReceipt(r.text, receipt), file: r.file }));
  for (const r of rows) for (const w of r.warnings) io.stderr.write(`${r.file}: ${w}\n`);
  if (v.csv) {
    if (await exists(v.csv)) {
      const first = (await readFile(v.csv, "utf8")).replace(/^\uFEFF/, "").split(/\r?\n/)[0];
      if (first !== csvHeader()) throw new UsageError(`${v.csv} has other columns. Expected: ${CSV_COLUMNS.join(",")}`);
      // A file saved without a final line break would glue the first new row to the last old one.
      if (!(await endsWithLineBreak(v.csv))) await appendFile(v.csv, "\r\n", "utf8");
    } else {
      // The byte order mark lets Excel open the Arabic text correctly.
      await writeFile(v.csv, `\uFEFF${csvHeader()}\r\n`, "utf8");
    }
    await appendFile(v.csv, rows.map((r) => `${csvRow(r)}\r\n`).join(""), "utf8");
    io.stderr.write(`Added ${rows.length} row${rows.length === 1 ? "" : "s"} to ${v.csv}\n`);
  }
  if (format === "csv") await writeOut(v, [csvHeader(), ...rows.map(csvRow)].join("\n"), io);
  else await writeOut(v, JSON.stringify(rows.length === 1 ? rows[0] : rows, null, 2), io);
  return 0;
}

async function readStdin(stdin) {
  const chunks = [];
  for await (const c of stdin) chunks.push(typeof c === "string" ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString("utf8");
}

async function cmdClean(files, v, io) {
  if (files.length > 1) throw new UsageError("clean takes one file, or none to read standard input");
  const input = files.length && files[0] !== "-" ? await readFile(files[0], "utf8") : await readStdin(io.stdin);
  const r = cleanText(input.replace(/^\uFEFF/, ""), cleanOptions(v));
  if (r.reversedFixed && v.reversed !== "fix") io.stderr.write("Note: the text looked reversed (visual order) and was turned around. Use --reversed keep to stop this.\n");
  await writeOut(v, r.text, io);
  return 0;
}

async function cmdBench(args, v, io) {
  if (args.length !== 1) throw new UsageError("bench needs one folder");
  const receipt = receiptOptions(v, io);
  const engine = await createEngine(engineOptions(v, io));
  const result = await runBench(engine, args[0], cleanOptions(v), {
    receipt,
    onRow: (r) => io.stderr.write(`${r.id}: CER ${r.cer}%\n`),
    onSkip: (x) => io.stderr.write(`${x.id}: skipped, ${x.reason}\n`),
  });
  await writeOut(v, v.json ? JSON.stringify(result, null, 2) : formatBench(result), io);
  return 0;
}

// Reports get pasted into public issues: show the home folder as ~ so the user name stays private.
export function hideHome(path) {
  const home = homedir();
  if (!home) return path;
  const norm = (p) => p.replace(/\\/g, "/");
  return norm(path).toLowerCase().startsWith(norm(home).toLowerCase()) ? `~${norm(path).slice(norm(home).length)}` : path;
}

async function cmdDoctor(v, io) {
  const opts = engineOptions(v, io);
  const report = { engine: opts.engine, ok: false };
  try {
    if (opts.engine === "tesseract") {
      const engine = await createEngine(opts);
      const langs = await listLanguages(engine.tess, { tessdata: opts.tessdata });
      const need = (opts.lang ?? DEFAULT_LANG).split("+");
      const missing = need.filter((l) => !langs.includes(l));
      Object.assign(report, { version: engine.tess.version, program: hideHome(engine.tess.command.join(" ")), languages: langs, missing, ok: missing.length === 0 });
      if (missing.length) report.hint = `Install the language data for: ${missing.join(", ")} (see README), or pass --tessdata.`;
    } else {
      const engine = await createEngine(opts);
      const models = await listVisionModels(engine.settings);
      const has = models.includes(engine.settings.model);
      Object.assign(report, { url: engine.settings.url, model: engine.settings.model, models, ok: has });
      if (!has) report.hint = `The server does not list ${engine.settings.model}. For Ollama: ollama pull ${engine.settings.model}`;
    }
  } catch (e) {
    if (!(e instanceof EngineError)) throw e;
    report.error = e.message;
  }
  if (v.json) io.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else {
    const lines = [`Engine: ${report.engine}`];
    if (report.version) lines.push(`Tesseract: ${report.version} (${report.program})`, `Languages: ${report.languages.join(", ") || "none"}`);
    if (report.url) lines.push(`Server: ${report.url}`, `Model: ${report.model}`, `Models on the server: ${report.models.join(", ") || "none"}`);
    if (report.error) lines.push(`Problem: ${report.error}`);
    if (report.hint) lines.push(`Fix: ${report.hint}`);
    lines.push(report.ok ? "Ready." : "Not ready.");
    io.stdout.write(`${lines.join("\n")}\n`);
  }
  return report.ok ? 0 : 1;
}

/** Run the CLI. Returns the exit code: 0 done, 1 failed, 2 wrong usage. */
export async function main(argv, io) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) {
    io.stderr.write(`${e.message}\nRun arabic-ocr --help for the options.\n`);
    return 2;
  }
  const { values: v, positionals } = parsed;
  if (v.version) {
    io.stdout.write(`${VERSION}\n`);
    return 0;
  }
  const [command, ...rest] = positionals;
  if (v.help || !command) {
    io.stdout.write(`${HELP}\n`);
    return command || v.help ? 0 : 2;
  }
  try {
    if (command === "read") return await cmdRead(rest, v, io);
    if (command === "receipt") return await cmdReceipt(rest, v, io);
    if (command === "clean") return await cmdClean(rest, v, io);
    if (command === "bench") return await cmdBench(rest, v, io);
    if (command === "doctor") return await cmdDoctor(v, io);
    throw new UsageError(`Unknown command: ${command}. Use read, receipt, clean, bench or doctor.`);
  } catch (e) {
    if (e instanceof UsageError || e instanceof RangeError) {
      io.stderr.write(`${e.message}\n`);
      return 2;
    }
    if (e instanceof InputError || e instanceof EngineError || e.code === "ENOENT" || e.code === "EACCES") {
      io.stderr.write(`Error: ${e.message}\n`);
      return 1;
    }
    // Any other file system error (EISDIR, EPERM, EBUSY ...) is a problem with a path the user gave.
    if (typeof e.code === "string" && e.code.startsWith("E")) {
      io.stderr.write(`Cannot use ${e.path ?? "the file"}: ${e.code}\n`);
      return 1;
    }
    throw e;
  }
}
