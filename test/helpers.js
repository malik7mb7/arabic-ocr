// Shared test helpers: fake images, a fake tesseract command and in-memory streams.

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";

export const FAKE_TESSERACT = [process.execPath, fileURLToPath(new URL("./fake-tesseract.mjs", import.meta.url))];
export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function tempDir() {
  return mkdtempSync(join(tmpdir(), "arabic-ocr-test-"));
}

/** A tiny file that looks like a PNG and carries the text the fake engine will return. */
export function fakeImage(dir, name, text, signature = PNG_SIGNATURE) {
  const path = join(dir, name);
  writeFileSync(path, Buffer.concat([signature, Buffer.from(`TEXT:${text}`, "utf8")]));
  return path;
}

/** Streams for main(): collects stdout and stderr as strings. */
export function memoryIo({ stdin = "", env = {} } = {}) {
  const out = [];
  const err = [];
  return {
    stdout: { write: (s) => out.push(String(s)) },
    stderr: { write: (s) => err.push(String(s)) },
    stdin: Readable.from([Buffer.from(stdin, "utf8")]),
    env,
    tesseractCommand: FAKE_TESSERACT,
    get out() {
      return out.join("");
    },
    get err() {
      return err.join("");
    },
  };
}
