// arabic-ocr: read Arabic text from images on your own machine, and clean the result.

export { cleanText, fixReversedLine, fixReversedWords, looksReversed, reversedScore, stripModelWrapping, DIGIT_MODES, REVERSED_MODES } from "./clean.js";
export { createEngine, readImages, makePdf, ENGINES } from "./ocr.js";
export { inspectImage, sniff, MAX_IMAGE_BYTES, InputError } from "./image.js";
export { findTesseract, listLanguages, parseTsv, EngineError, DEFAULT_LANG, DEFAULT_PSM } from "./engines/tesseract.js";
export { isLoopbackUrl, isCloudModel, proxyInUse, listVisionModels, PROMPT, DEFAULT_MODEL, DEFAULT_URLS } from "./engines/vision.js";
export { extractReceipt, parseAmount, parseDate, csvRow, csvCell, csvHeader, countryMarkers, CSV_COLUMNS, COUNTRIES } from "./receipt.js";
export { score, editDistance, comparable } from "./metrics.js";
export { runBench, findSamples, formatBench } from "./bench.js";
