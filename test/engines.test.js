import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findTesseract, recognizeTesseract, tesseractPdf, listLanguages, parseTsv, EngineError, tempRoot, cleanupNow } from "../src/engines/tesseract.js";
import { isLoopbackUrl, visionSettings, recognizeVision, listVisionModels, PROMPT, isCloudModel, proxyInUse } from "../src/engines/vision.js";
import { createEngine, readImages, makePdf } from "../src/ocr.js";
import { inspectImage } from "../src/image.js";
import { FAKE_TESSERACT, tempDir, fakeImage } from "./helpers.js";

const tess = { command: FAKE_TESSERACT, version: "5.5.3-fake" };

test("findTesseract uses the given command and reads its version", async () => {
  const found = await findTesseract({ command: FAKE_TESSERACT });
  assert.equal(found.version, "5.5.3-fake");
});

test("findTesseract explains what to do when the program is missing", async () => {
  await assert.rejects(findTesseract({ path: join(tempDir(), "no-tesseract.exe") }), (e) => e instanceof EngineError && /did not run from/.test(e.message));
  await assert.rejects(findTesseract({ env: { PATH: "" }, command: [join(tempDir(), "missing")] }), EngineError);
});

test("listLanguages reads the language list", async () => {
  assert.deepEqual(await listLanguages(tess), ["ara", "osd"]);
});

test("recognizeTesseract passes the right arguments and returns text with confidence", async () => {
  const dir = tempDir();
  const log = join(dir, "args.log");
  process.env.FAKE_TESS_LOG = log;
  try {
    const img = fakeImage(dir, "إيصال.png", "مخبز المثال\nالإجمالي: 3.770");
    const r = await recognizeTesseract(tess, img, { lang: "ara", psm: 6, tessdata: "C:/td", dpi: 300 });
    assert.equal(r.text.replace(/\r\n/g, "\n").trim(), "مخبز المثال\nالإجمالي: 3.770");
    assert.equal(r.confidence.words, 4);
    assert.deepEqual(r.confidence.low.map((w) => w.text), ["المثال", "الإجمالي:", "3.770"]);
    const args = JSON.parse(readFileSync(log, "utf8").trim().split("\n").pop());
    assert.deepEqual(args.slice(0, 2), ["--tessdata-dir", "C:/td"]);
    // The image is copied to a plain ASCII name first, because of Windows builds and Arabic file names.
    assert.match(args[2], /input\.img$/);
    assert.doesNotMatch(args[2], /[\u0600-\u06FF]/);
    assert.deepEqual(args.slice(4), ["-l", "ara", "--psm", "6", "--dpi", "300", "txt", "tsv"]);
  } finally {
    delete process.env.FAKE_TESS_LOG;
  }
});

test("recognizeTesseract refuses bad settings before running anything", async () => {
  const img = fakeImage(tempDir(), "a.png", "x");
  await assert.rejects(recognizeTesseract(tess, img, { lang: "ara; rm -rf" }), RangeError);
  await assert.rejects(recognizeTesseract(tess, img, { psm: 14 }), RangeError);
  await assert.rejects(recognizeTesseract(tess, img, { dpi: 5 }), RangeError);
});

test("a failing tesseract gives a readable error, and a hanging one is stopped", async () => {
  const dir = tempDir();
  await assert.rejects(recognizeTesseract(tess, fakeImage(dir, "bad.png", "FAIL")), /could not read.*exit code 1.*could not read the image/);
  await assert.rejects(recognizeTesseract(tess, fakeImage(dir, "slow.png", "SLEEP"), { timeoutMs: 1500 }), /did not finish within 2 s/);
});

test("tesseractPdf makes one PDF from several images", async () => {
  const dir = tempDir();
  const out = join(dir, "out.pdf");
  const r = await tesseractPdf(tess, [fakeImage(dir, "1.png", "a"), fakeImage(dir, "2.png", "b")], out);
  assert.equal(r.pages, 2);
  assert.match(readFileSync(out, "utf8"), /^%PDF-1\.5 fake with 2 pages/);
});

test("parseTsv keeps word rows only and averages their confidence", () => {
  const tsv = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n" +
    "4\t1\t1\t1\t1\t0\t0\t0\t9\t9\t-1\t\n5\t1\t1\t1\t1\t1\t0\t0\t9\t9\t90\tنص\n5\t1\t1\t1\t1\t2\t0\t0\t9\t9\t30\tاخر\n5\t1\t1\t1\t1\t3\t0\t0\t9\t9\t95\t \n";
  const r = parseTsv(tsv);
  assert.equal(r.words, 2);
  assert.equal(r.mean, 60);
  assert.deepEqual(r.low, [{ text: "اخر", conf: 30 }]);
  assert.deepEqual(parseTsv(""), { mean: null, words: 0, low: [] });
});

test("only addresses on this machine are allowed for model servers", () => {
  for (const ok of ["http://127.0.0.1:11434", "http://localhost:8080/v1", "http://[::1]:11434", "https://127.5.0.1", "http://LOCALHOST"]) assert.ok(isLoopbackUrl(ok), ok);
  for (const bad of ["http://192.168.1.5:11434", "https://api.example.com/v1", "http://127.0.0.1.example.com", "http://user:pw@127.0.0.1", "ftp://127.0.0.1", "http://0.0.0.0:11434", "http://[::ffff:8.8.8.8]", "not a url", "http://256.0.0.1"]) {
    assert.equal(isLoopbackUrl(bad), false, bad);
  }
  assert.throws(() => visionSettings({ url: "http://10.0.0.2:11434" }), /Refusing to send documents/);
  assert.throws(() => visionSettings({ provider: "cloud" }), /Unknown engine/);
});

// A fake model server on 127.0.0.1 that records what it receives.
const received = [];
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    received.push({ url: req.url, body: body ? JSON.parse(body) : null, auth: req.headers.authorization });
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "qwen2.5vl:7b" }] }));
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "local-vl" }] }));
    if (req.url === "/api/chat") {
      if (body.includes('"model":"broken"')) return res.end(JSON.stringify({ error: "model not found" }));
      return res.end(JSON.stringify({ message: { role: "assistant", content: "```\nسطر\u200F أول\n```" }, done: true }));
    }
    if (req.url === "/v1/chat/completions") return res.end(JSON.stringify({ choices: [{ message: { content: "<think>x</think>نص" } }] }));
    if (req.url === "/redirect/api/chat") {
      res.statusCode = 302;
      res.setHeader("location", "http://example.com/api/chat");
      return res.end();
    }
    res.statusCode = 500;
    res.end("{}");
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

test("ollama: the image goes to /api/chat as base64 with the transcription prompt", async () => {
  const dir = tempDir();
  const image = await inspectImage(fakeImage(dir, "a.png", "x"));
  const r = await recognizeVision({ provider: "ollama", url: base, model: "qwen2.5vl:7b" }, image);
  assert.equal(r.text, "سطر\u200F أول");
  const req = received.at(-1);
  assert.equal(req.url, "/api/chat");
  assert.equal(req.body.stream, false);
  assert.equal(req.body.options.temperature, 0);
  assert.equal(req.body.messages[0].content, PROMPT);
  assert.equal(Buffer.from(req.body.messages[0].images[0], "base64").subarray(0, 4).toString("latin1"), "\x89PNG");
});

test("openai-compatible: the image goes as a data URL and the API key as a bearer token", async () => {
  const image = await inspectImage(fakeImage(tempDir(), "a.png", "x"));
  const r = await recognizeVision({ provider: "openai", url: `${base}/v1`, model: "local-vl", apiKey: "k1" }, image);
  assert.equal(r.text, "نص");
  const req = received.at(-1);
  assert.equal(req.url, "/v1/chat/completions");
  assert.match(req.body.messages[0].content[1].image_url.url, /^data:image\/png;base64,/);
  assert.equal(req.auth, "Bearer k1");
});

test("server errors, redirects and unreachable servers give clear errors", async () => {
  const image = await inspectImage(fakeImage(tempDir(), "a.png", "x"));
  await assert.rejects(recognizeVision({ url: base, model: "broken" }, image), /model not found/);
  await assert.rejects(recognizeVision({ url: `${base}/redirect`, model: "m" }, image), EngineError);
  await assert.rejects(recognizeVision({ provider: "openai", url: `${base}/nothing`, model: "m" }, image), /answered 500/);
  await assert.rejects(recognizeVision({ url: "http://127.0.0.1:9", model: "m", timeoutMs: 3000 }, image), /Cannot reach|No answer/);
});

test("listVisionModels reads both server kinds", async () => {
  assert.deepEqual(await listVisionModels({ url: base }), ["qwen2.5vl:7b"]);
  assert.deepEqual(await listVisionModels({ provider: "openai", url: `${base}/v1` }), ["local-vl"]);
});

test("readImages checks every file first, then reads and cleans each one", async () => {
  const dir = tempDir();
  const engine = await createEngine({ tesseractCommand: FAKE_TESSERACT });
  assert.equal(engine.label, "tesseract 5.5.3-fake (ara, psm 6)");
  const good = fakeImage(dir, "1.png", "نص \u200Eواحد ١٢");
  await assert.rejects(readImages(engine, [good, join(dir, "missing.png")]), /File not found/);
  const [r] = await readImages(engine, [good], { digits: "latin" });
  assert.equal(r.text, "نص واحد 12");
  assert.equal(r.confidence.words, 3);
  await assert.rejects(readImages(engine, []), /at least one image/);
});

test("searchable PDF needs tesseract", async () => {
  const dir = tempDir();
  const vision = await createEngine({ engine: "ollama", url: base });
  await assert.rejects(makePdf(vision, [fakeImage(dir, "a.png", "x")], join(dir, "o.pdf")), /needs the tesseract engine/);
  const engine = await createEngine({ tesseractCommand: FAKE_TESSERACT });
  await makePdf(engine, [fakeImage(dir, "a.png", "x")], join(dir, "o.pdf"));
  assert.ok(existsSync(join(dir, "o.pdf")));
});

test("Ollama cloud models are refused, local ones are not", () => {
  for (const m of ["gpt-oss:120b-cloud", "qwen3-coder:480b-cloud", "deepseek-v3.1:671b-cloud", "x:cloud", "CLOUD"]) {
    assert.equal(isCloudModel(m), true, m);
    assert.throws(() => visionSettings({ model: m }), /cloud/);
  }
  for (const m of ["qwen2.5vl:7b", "cloudy-model:3b", "llava:13b"]) assert.equal(isCloudModel(m), false, m);
});

test("Node's proxy mode is detected from the environment, flags and NODE_OPTIONS", () => {
  const P = "http://127.0.0.1:3128";
  assert.equal(proxyInUse({ env: {}, execArgv: [] }), false);
  assert.equal(proxyInUse({ env: { HTTP_PROXY: P }, execArgv: [] }), false);
  assert.equal(proxyInUse({ env: { NODE_USE_ENV_PROXY: "1" }, execArgv: [] }), false);
  assert.equal(proxyInUse({ env: { NODE_USE_ENV_PROXY: "1", HTTP_PROXY: P }, execArgv: [] }), true);
  assert.equal(proxyInUse({ env: { NODE_USE_ENV_PROXY: "1", HTTP_PROXY: P, NO_PROXY: "localhost,127.0.0.1" }, execArgv: [] }), true);
  assert.equal(proxyInUse({ env: { https_proxy: P }, execArgv: ["--use-env-proxy"] }), true);
  assert.equal(proxyInUse({ env: { HTTPS_PROXY: P, NODE_OPTIONS: "--max-old-space-size=4096 --use-env-proxy" }, execArgv: [] }), true);
});

test("with Node's proxy mode on, nothing reaches the proxy or the model server", async () => {
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(req.url);
    req.resume();
    res.end("{}");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { NODE_USE_ENV_PROXY: "1", HTTP_PROXY: url, NO_PROXY: "127.0.0.1" });
    const dir = tempDir();
    const img = fakeImage(dir, "secret.png", "SECRET-DOCUMENT");
    await assert.rejects(recognizeVision({ url }, { path: img, mime: "image/png" }), /proxy/);
    await assert.rejects(listVisionModels({ url }), /proxy/);
    assert.deepEqual(hits, []);
  } finally {
    for (const k of ["NODE_USE_ENV_PROXY", "HTTP_PROXY", "NO_PROXY"]) {
      if (k in saved) process.env[k] = saved[k];
      else delete process.env[k];
    }
    server.close();
  }
});

test("a temporary folder with letters outside ASCII is refused on Windows with a way out", () => {
  assert.equal(tempRoot({}, "C:\\Users\\ali\\AppData\\Local\\Temp", "win32"), "C:\\Users\\ali\\AppData\\Local\\Temp");
  assert.throws(() => tempRoot({}, "C:\\Users\\علي\\AppData\\Local\\Temp", "win32"), /ARABIC_OCR_TEMP/);
  assert.equal(tempRoot({ ARABIC_OCR_TEMP: "D:\\ocr-temp" }, "C:\\Users\\علي\\Temp", "win32"), "D:\\ocr-temp");
  assert.throws(() => tempRoot({ ARABIC_OCR_TEMP: "D:\\مؤقت" }, "C:\\Temp", "win32"), /set in ARABIC_OCR_TEMP/);
  assert.equal(tempRoot({}, "/home/علي/tmp", "linux"), "/home/علي/tmp");
});

test("Ctrl+C or kill during a read removes the temporary copy and stops tesseract", async () => {
  const root = tempDir();
  const saved = process.env.ARABIC_OCR_TEMP;
  process.env.ARABIC_OCR_TEMP = root;
  const before = process.listenerCount("SIGINT");
  try {
    const tess = await findTesseract({ command: FAKE_TESSERACT });
    const img = fakeImage(tempDir(), "slow.png", "SLEEP");
    const reading = recognizeTesseract(tess, img, { timeoutMs: 20_000 });
    reading.catch(() => {});
    const start = Date.now();
    while (!readdirSync(root).some((n) => n.startsWith("arabic-ocr-")) && Date.now() - start < 5000) await new Promise((r) => setTimeout(r, 20));
    assert.equal(readdirSync(root).filter((n) => n.startsWith("arabic-ocr-")).length, 1);
    assert.equal(process.listenerCount("SIGINT"), before + 1);
    assert.equal(process.listenerCount("SIGTERM") >= 1, true);
    cleanupNow();
    assert.deepEqual(readdirSync(root), []);
    await assert.rejects(reading);
    assert.ok(Date.now() - start < 9000, "tesseract was stopped, not waited for");
    assert.equal(process.listenerCount("SIGINT"), before);
  } finally {
    if (saved === undefined) delete process.env.ARABIC_OCR_TEMP;
    else process.env.ARABIC_OCR_TEMP = saved;
  }
});
