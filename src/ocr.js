// One front door for the engines: choose an engine, check inputs, read images, clean the text.

import { cleanText } from "./clean.js";
import { inspectImage, ENGINE_TYPES } from "./image.js";
import { findTesseract, recognizeTesseract, tesseractPdf, DEFAULT_LANG, DEFAULT_PSM } from "./engines/tesseract.js";
import { recognizeVision, visionSettings, PROVIDERS } from "./engines/vision.js";

export const ENGINES = Object.freeze(["tesseract", ...PROVIDERS]);

/**
 * Prepare an engine. Options:
 *   engine: "tesseract" | "ollama" | "openai"
 *   tesseract: path to the program; tessdata, lang, psm, dpi (Tesseract only)
 *   url, model, apiKey, maxTokens (vision engines only)
 *   timeoutMs: per image
 * Returns { name, label, types, read(image) }.
 */
export async function createEngine(options = {}) {
  const engine = options.engine ?? "tesseract";
  if (!ENGINES.includes(engine)) throw new RangeError(`Unknown engine: ${engine}. Use ${ENGINES.join(", ")}`);
  if (engine === "tesseract") {
    const tess = await findTesseract({ path: options.tesseract, command: options.tesseractCommand });
    const settings = {
      lang: options.lang ?? DEFAULT_LANG,
      psm: options.psm ?? DEFAULT_PSM,
      tessdata: options.tessdata,
      dpi: options.dpi,
      timeoutMs: options.timeoutMs ?? 120_000,
    };
    return {
      name: "tesseract",
      label: `tesseract ${tess.version} (${settings.lang}, psm ${settings.psm})`,
      types: ENGINE_TYPES.tesseract,
      tess,
      settings,
      read: (image) => recognizeTesseract(tess, image.path, settings),
      pdf: (images, outFile) => tesseractPdf(tess, images.map((i) => i.path), outFile, settings),
    };
  }
  const settings = visionSettings({
    provider: engine,
    url: options.url,
    model: options.model,
    apiKey: options.apiKey,
    maxTokens: options.maxTokens,
    timeoutMs: options.timeoutMs ?? 300_000,
  });
  return {
    name: engine,
    label: `${settings.model} via ${engine}`,
    types: ENGINE_TYPES.vision,
    settings,
    read: (image) => recognizeVision(settings, image),
  };
}

/** Check every input first, so that nothing runs when one file is wrong. */
export async function inspectAll(engine, paths) {
  if (!paths.length) throw new RangeError("Give at least one image");
  const images = [];
  for (const p of paths) images.push(await inspectImage(p, engine.types));
  return images;
}

/**
 * Read images and clean the text. `clean` holds the cleanText options.
 * Returns [{ file, text, raw, reversedFixed, confidence?, ms }].
 */
export async function readImages(engine, paths, clean = {}) {
  const images = await inspectAll(engine, paths);
  const results = [];
  for (const [i, image] of images.entries()) {
    const started = performance.now();
    const r = await engine.read(image);
    const cleaned = cleanText(r.text, clean);
    const result = { file: paths[i], text: cleaned.text, raw: r.text, reversedFixed: cleaned.reversedFixed, ms: Math.round(performance.now() - started) };
    if (r.confidence) result.confidence = r.confidence;
    results.push(result);
  }
  return results;
}

/** Make a searchable PDF (Tesseract only). */
export async function makePdf(engine, paths, outFile) {
  if (!engine.pdf) throw new RangeError("Searchable PDF output needs the tesseract engine: vision models do not report where each word is on the page");
  const images = await inspectAll(engine, paths);
  return engine.pdf(images, outFile);
}
