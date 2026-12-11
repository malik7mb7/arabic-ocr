// Tesseract engine: runs the tesseract program on this machine. Nothing is sent anywhere.

import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdir, readFile, rm, writeFile, copyFile, stat } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WINDOWS_PATHS = ["C:\\Program Files\\Tesseract-OCR\\tesseract.exe", "C:\\Program Files (x86)\\Tesseract-OCR\\tesseract.exe"];
export const DEFAULT_LANG = "ara";
export const DEFAULT_PSM = 6;
const LANG_RE = /^[A-Za-z_]+(?:\+[A-Za-z_]+)*$/;

export class EngineError extends Error {}

/** Run a program without a shell. Resolves { code, stdout, stderr }. */
export function run(command, args, { timeoutMs = 120_000 } = {}) {
  return new Promise((resolvePromise, reject) => {
    const [file, ...pre] = command;
    const child = spawn(file, [...pre, ...args], { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child);
    child.on("close", () => children.delete(child));
    const out = [];
    const err = [];
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill();
    }, timeoutMs);
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (killed) return reject(new EngineError(`${file} did not finish within ${Math.round(timeoutMs / 1000)} s`));
      resolvePromise({ code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") });
    });
  });
}

async function tryVersion(command) {
  try {
    const r = await run(command, ["--version"], { timeoutMs: 15_000 });
    const text = `${r.stdout}\n${r.stderr}`;
    const m = text.match(/tesseract\s+v?(\d+\.\d+[\w.-]*)/i);
    return r.code === 0 && m ? m[1] : null;
  } catch {
    return null;
  }
}

/**
 * Find a working tesseract. Order: the given path, then ARABIC_OCR_TESSERACT, then "tesseract" on PATH,
 * then the usual Windows install folders. Returns { command, version }.
 */
export async function findTesseract({ path, command, env = process.env } = {}) {
  const candidates = [];
  if (command) candidates.push(command);
  else if (path) candidates.push([path]);
  else {
    if (env.ARABIC_OCR_TESSERACT) candidates.push([env.ARABIC_OCR_TESSERACT]);
    candidates.push(["tesseract"]);
    if (process.platform === "win32") for (const p of WINDOWS_PATHS) candidates.push([p]);
  }
  for (const c of candidates) {
    const version = await tryVersion(c);
    if (version) return { command: c, version };
  }
  const where = path || env.ARABIC_OCR_TESSERACT;
  throw new EngineError(
    where
      ? `Tesseract did not run from ${where}. Check the path.`
      : "Tesseract was not found. Install it (see README), or pass --tesseract with the full path to the program.",
  );
}

/** The language packs tesseract can see. */
export async function listLanguages(tess, { tessdata } = {}) {
  const args = tessdata ? ["--tessdata-dir", tessdata, "--list-langs"] : ["--list-langs"];
  const r = await run(tess.command, args, { timeoutMs: 15_000 });
  return `${r.stdout}\n${r.stderr}`
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^[A-Za-z_]+$/.test(l));
}

function baseArgs({ lang = DEFAULT_LANG, psm = DEFAULT_PSM, tessdata, dpi }) {
  if (!LANG_RE.test(lang)) throw new RangeError("lang must look like ara or ara+eng");
  const p = Number(psm);
  if (!Number.isInteger(p) || p < 0 || p > 13) throw new RangeError("psm must be a whole number from 0 to 13");
  const pre = tessdata ? ["--tessdata-dir", tessdata] : [];
  const post = ["-l", lang, "--psm", String(p)];
  if (dpi !== undefined) {
    const d = Number(dpi);
    if (!Number.isInteger(d) || d < 70 || d > 2400) throw new RangeError("dpi must be a whole number from 70 to 2400");
    post.push("--dpi", String(d));
  }
  return { pre, post };
}

function failure(r, what) {
  const detail = r.stderr.split(/\r?\n/).filter((l) => /error|failed|cannot|could not|not found/i.test(l)).slice(0, 3).join(" ");
  return new EngineError(`Tesseract could not read ${what} (exit code ${r.code}).${detail ? ` ${detail}` : ""}`);
}

/** Parse Tesseract TSV output into word confidences. Returns { mean, words, low }. */
export function parseTsv(tsv, lowBelow = 60) {
  const words = [];
  for (const line of String(tsv).split(/\r?\n/).slice(1)) {
    const cols = line.split("\t");
    if (cols.length < 12 || cols[0] !== "5") continue;
    const conf = Number(cols[10]);
    const text = cols.slice(11).join("\t").trim();
    if (!text || !Number.isFinite(conf) || conf < 0) continue;
    words.push({ text, conf });
  }
  const mean = words.length ? words.reduce((a, w) => a + w.conf, 0) / words.length : null;
  const low = words.filter((w) => w.conf < lowBelow);
  return { mean: mean === null ? null : Math.round(mean * 10) / 10, words: words.length, low };
}

// Temporary folders and running tesseract processes, so they can be cleaned up when the user presses Ctrl+C
// or the process is stopped. The signal handlers are only in place while a temporary folder exists.
const tempDirs = new Set();
const children = new Set();
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
const handlers = new Map();

/** Remove every temporary folder still in use and stop running tesseract processes. Used on Ctrl+C and kill. */
export function cleanupNow() {
  for (const c of children) {
    try {
      c.kill();
    } catch {
      // already gone
    }
  }
  for (const d of tempDirs) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // a file may still be locked; nothing more can be done while exiting
    }
  }
  tempDirs.clear();
}

function watchSignals(on) {
  if (on && !handlers.size) {
    for (const [sig, code] of Object.entries(SIGNALS)) {
      const h = () => {
        cleanupNow();
        process.exit(code);
      };
      handlers.set(sig, h);
      process.once(sig, h);
    }
  } else if (!on && handlers.size) {
    for (const [sig, h] of handlers) process.removeListener(sig, h);
    handlers.clear();
  }
}

/**
 * The folder for temporary copies. Tesseract on Windows cannot write to a folder whose path has letters
 * outside ASCII (for example an Arabic user name), so such a folder is refused with a way out:
 * ARABIC_OCR_TEMP names another folder to use.
 */
export function tempRoot(env = process.env, base = tmpdir(), platform = process.platform) {
  const root = env.ARABIC_OCR_TEMP || base;
  if (platform === "win32" && /[^\x20-\x7E]/.test(root)) {
    throw new EngineError(
      `The temporary folder ${env.ARABIC_OCR_TEMP ? "set in ARABIC_OCR_TEMP" : "of this account"} has letters outside A-Z in its path, and Tesseract cannot write there on Windows. Set ARABIC_OCR_TEMP to a folder of your own with a plain path, such as C:\\ocr-temp.`,
    );
  }
  return root;
}

let active = 0;

async function withTemp(fn) {
  const root = tempRoot();
  // Watch for Ctrl+C before the folder exists, so there is no moment when it could be left behind.
  active += 1;
  watchSignals(true);
  // The name is chosen and recorded first, then the folder is made; mkdir fails if it already exists.
  const dir = join(root, `arabic-ocr-${randomBytes(8).toString("hex")}`);
  tempDirs.add(dir);
  let made = false;
  try {
    await mkdir(dir, { mode: 0o700 });
    made = true;
    return await fn(dir);
  } finally {
    // A folder that was there before (mkdir failed) is not ours and is left alone.
    if (made) await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    tempDirs.delete(dir);
    active -= 1;
    if (!active) watchSignals(false);
  }
}

/** Read one image. Returns { text, confidence }. `image` is an absolute path from inspectImage. */
export async function recognizeTesseract(tess, image, options = {}) {
  const { pre, post } = baseArgs(options);
  return withTemp(async (dir) => {
    // A plain ASCII copy: tesseract builds on Windows cannot always open paths with Arabic letters.
    const input = join(dir, "input.img");
    await copyFile(image, input);
    const outBase = join(dir, "page");
    const r = await run(tess.command, [...pre, input, outBase, ...post, "txt", "tsv"], { timeoutMs: options.timeoutMs });
    if (r.code !== 0) throw failure(r, image);
    const text = await readFile(`${outBase}.txt`, "utf8");
    const tsv = await readFile(`${outBase}.tsv`, "utf8").catch(() => "");
    return { text, confidence: parseTsv(tsv) };
  });
}

/**
 * Make one searchable PDF from one or more images: each page is the image with an invisible text layer.
 * Returns { pages, bytes }.
 */
export async function tesseractPdf(tess, images, outFile, options = {}) {
  const { pre, post } = baseArgs(options);
  return withTemp(async (dir) => {
    const copies = [];
    for (const [i, image] of images.entries()) {
      const copy = join(dir, `page-${String(i + 1).padStart(4, "0")}.img`);
      await copyFile(image, copy);
      copies.push(copy);
    }
    const list = join(dir, "pages.txt");
    await writeFile(list, copies.join("\n") + "\n", "utf8");
    const outBase = join(dir, "doc");
    const r = await run(tess.command, [...pre, list, outBase, ...post, "pdf"], { timeoutMs: (options.timeoutMs ?? 120_000) * images.length });
    if (r.code !== 0) throw failure(r, "the images");
    await copyFile(`${outBase}.pdf`, outFile);
    return { pages: images.length, bytes: (await stat(outFile)).size };
  });
}
