// The made-up test set must stay complete and consistent: every image has its true text,
// the manifest matches the files, and the receipt fields match the true texts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { sniff } from "../src/image.js";
import { findSamples, FIELD_KEYS } from "../src/bench.js";
import { fileURLToPath } from "node:url";

const dir = new URL("../testset/images/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("../testset/manifest.json", import.meta.url), "utf8"));

test("every image in the manifest exists, is a small PNG and has a true text", async () => {
  const samples = await findSamples(fileURLToPath(dir));
  assert.deepEqual(samples.map((s) => s.id), manifest.map((m) => m.id));
  for (const m of manifest) {
    const png = new URL(`${m.id}.png`, dir);
    assert.equal(sniff(readFileSync(png)).type, "png", m.id);
    assert.ok(statSync(png).size < 100_000, `${m.id} should stay small`);
    const truth = readFileSync(new URL(`${m.id}.gt.txt`, dir), "utf8");
    assert.equal(truth.trimEnd().split("\n").length, m.lines, m.id);
    assert.doesNotMatch(truth, /\r/, m.id);
  }
});

test("there are no stray files in the test set", () => {
  const ids = new Set(manifest.map((m) => m.id));
  for (const name of readdirSync(dir)) {
    const id = name.replace(/\.(png|gt\.txt|fields\.json)$/, "");
    assert.ok(ids.has(id), `unexpected file ${name}`);
  }
});

test("receipt field files name every field", () => {
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".fields.json"))) {
    const fields = JSON.parse(readFileSync(new URL(name, dir), "utf8"));
    assert.deepEqual(Object.keys(fields).sort(), [...FIELD_KEYS].sort(), name);
  }
});
