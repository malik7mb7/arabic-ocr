// Check an input file before any engine sees it: it must exist, be small enough and be an image we know.

import { open, stat } from "node:fs/promises";
import { resolve } from "node:path";

export const MAX_IMAGE_BYTES = 50 * 1024 * 1024;

const SIGNATURES = [
  { type: "png", mime: "image/png", test: (b) => b.length >= 8 && b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG" },
  { type: "jpeg", mime: "image/jpeg", test: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "tiff", mime: "image/tiff", test: (b) => b.length >= 4 && (b.toString("latin1", 0, 4) === "II*\0" || b.toString("latin1", 0, 4) === "MM\0*") },
  { type: "bmp", mime: "image/bmp", test: (b) => b.length >= 2 && b.toString("latin1", 0, 2) === "BM" },
  { type: "webp", mime: "image/webp", test: (b) => b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" },
  { type: "gif", mime: "image/gif", test: (b) => b.length >= 6 && /^GIF8[79]a$/.test(b.toString("latin1", 0, 6)) },
];

/** Image types each engine accepts. Vision servers generally take only these three. */
export const ENGINE_TYPES = Object.freeze({
  tesseract: ["png", "jpeg", "tiff", "bmp", "webp", "gif"],
  vision: ["png", "jpeg", "webp"],
});

export class InputError extends Error {}

/** Find the image type from the first bytes. Returns { type, mime } or null. */
export function sniff(bytes) {
  const hit = SIGNATURES.find((s) => s.test(bytes));
  return hit ? { type: hit.type, mime: hit.mime } : null;
}

/** Check one input path. Returns { path (absolute), type, mime, size }. */
export async function inspectImage(path, allowed = ENGINE_TYPES.tesseract) {
  const abs = resolve(String(path));
  let info;
  try {
    info = await stat(abs);
  } catch {
    throw new InputError(`File not found: ${path}`);
  }
  if (!info.isFile()) throw new InputError(`Not a file: ${path}`);
  if (info.size === 0) throw new InputError(`Empty file: ${path}`);
  if (info.size > MAX_IMAGE_BYTES) throw new InputError(`File is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB: ${path}`);
  const fh = await open(abs, "r");
  const head = Buffer.alloc(16);
  try {
    await fh.read(head, 0, 16, 0);
  } finally {
    await fh.close();
  }
  const kind = sniff(head);
  if (!kind) {
    const hint = head.toString("latin1", 0, 5) === "%PDF-" ? " PDF files are not read directly; convert the pages to PNG first (see README)." : "";
    throw new InputError(`Not a supported image (PNG, JPEG, TIFF, BMP, WebP or GIF): ${path}.${hint}`);
  }
  if (!allowed.includes(kind.type)) {
    throw new InputError(`This engine does not take ${kind.type.toUpperCase()} images: ${path}. Use ${allowed.map((t) => t.toUpperCase()).join(", ")}.`);
  }
  return { path: abs, ...kind, size: info.size };
}
