import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, openSync, ftruncateSync, closeSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { sniff, inspectImage, InputError, ENGINE_TYPES, MAX_IMAGE_BYTES } from "../src/image.js";
import { tempDir, fakeImage } from "./helpers.js";

test("sniff knows images by their first bytes, not their names", () => {
  assert.equal(sniff(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).type, "png");
  assert.equal(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0])).type, "jpeg");
  assert.equal(sniff(Buffer.from("II*\0", "latin1")).type, "tiff");
  assert.equal(sniff(Buffer.from("MM\0*", "latin1")).type, "tiff");
  assert.equal(sniff(Buffer.from("BM....", "latin1")).type, "bmp");
  assert.equal(sniff(Buffer.from("RIFF....WEBP", "latin1")).type, "webp");
  assert.equal(sniff(Buffer.from("GIF89a", "latin1")).type, "gif");
  assert.equal(sniff(Buffer.from("%PDF-1.7", "latin1")), null);
  assert.equal(sniff(Buffer.alloc(0)), null);
});

test("inspectImage accepts a real-looking image and returns its absolute path", async () => {
  const dir = tempDir();
  const p = fakeImage(dir, "صورة.png", "نص");
  const info = await inspectImage(p);
  assert.equal(info.type, "png");
  assert.equal(info.mime, "image/png");
  assert.equal(info.path, p);
});

test("inspectImage refuses missing, empty, folder, PDF and unknown files with clear messages", async () => {
  const dir = tempDir();
  await assert.rejects(inspectImage(join(dir, "none.png")), (e) => e instanceof InputError && /not found/.test(e.message));
  writeFileSync(join(dir, "empty.png"), "");
  await assert.rejects(inspectImage(join(dir, "empty.png")), /Empty file/);
  mkdirSync(join(dir, "folder.png"));
  await assert.rejects(inspectImage(join(dir, "folder.png")), /Not a file/);
  writeFileSync(join(dir, "doc.pdf"), "%PDF-1.7\n");
  await assert.rejects(inspectImage(join(dir, "doc.pdf")), /convert the pages to PNG/);
  writeFileSync(join(dir, "notes.png"), "hello");
  await assert.rejects(inspectImage(join(dir, "notes.png")), /Not a supported image/);
});

test("inspectImage refuses files over the size limit", async () => {
  const dir = tempDir();
  const p = fakeImage(dir, "big.png", "x");
  const fd = openSync(p, "r+");
  ftruncateSync(fd, MAX_IMAGE_BYTES + 1);
  closeSync(fd);
  await assert.rejects(inspectImage(p), /larger than 50 MB/);
});

test("vision engines take only PNG, JPEG and WebP", async () => {
  const dir = tempDir();
  const tif = fakeImage(dir, "scan.tif", "x", Buffer.from("II*\0", "latin1"));
  assert.equal((await inspectImage(tif, ENGINE_TYPES.tesseract)).type, "tiff");
  await assert.rejects(inspectImage(tif, ENGINE_TYPES.vision), /does not take TIFF/);
});
