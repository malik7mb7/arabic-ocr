// Vision-model engine: sends the image to a model server running on this machine
// (Ollama, or any OpenAI-compatible server such as llama.cpp). Only loopback addresses are allowed,
// so a document cannot leave the computer by a typo in --url.

import { readFile } from "node:fs/promises";
import { stripModelWrapping } from "../clean.js";
import { EngineError } from "./tesseract.js";

export const PROVIDERS = Object.freeze(["ollama", "openai"]);
export const DEFAULT_URLS = Object.freeze({ ollama: "http://127.0.0.1:11434", openai: "http://127.0.0.1:8080/v1" });
export const DEFAULT_MODEL = "qwen2.5vl:7b";

export const PROMPT = [
  "Transcribe all the text in this image exactly as it is written.",
  "Keep the original language and spelling: do not translate, correct or summarize.",
  "Keep the line breaks. Arabic lines are read from right to left; write each line in normal reading order.",
  "Write the digits exactly as they appear (Arabic-Indic or Western).",
  "Output only the text, with no explanations, headings, Markdown or code fences. If there is no text, output nothing.",
].join(" ");

/** True only for addresses that stay on this machine. */
export function isLoopbackUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host === "[::1]") return true;
  return /^127(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(host);
}

function joinUrl(base, path) {
  return base.replace(/\/+$/, "") + path;
}

async function postJson(endpoint, body, { timeoutMs, apiKey }) {
  const headers = { "content-type": "application/json", accept: "application/json" };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  let res;
  try {
    // redirect: "error" so that a server cannot forward the image to another host.
    res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    if (e.name === "TimeoutError") throw new EngineError(`No answer from ${endpoint} within ${Math.round(timeoutMs / 1000)} s`);
    throw new EngineError(`Cannot reach ${endpoint} (${e.cause?.code ?? e.message}). Is the model server running?`);
  }
  const raw = await res.text();
  if (!res.ok) throw new EngineError(`${endpoint} answered ${res.status} ${res.statusText}${raw ? `: ${raw.slice(0, 200)}` : ""}`);
  try {
    return JSON.parse(raw);
  } catch {
    throw new EngineError(`${endpoint} sent a reply that is not JSON`);
  }
}

const PROXY_VARS = ["HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy"];

/**
 * True when Node.js is set to send fetch requests through a proxy (NODE_USE_ENV_PROXY=1 or --use-env-proxy,
 * with HTTP_PROXY or HTTPS_PROXY set). Then even a request to 127.0.0.1 can go to the proxy, and NO_PROXY
 * is not relied on, so such a setup is refused.
 */
export function proxyInUse({ env = process.env, execArgv = process.execArgv } = {}) {
  const on = /^(1|true)$/i.test(env.NODE_USE_ENV_PROXY ?? "") || execArgv.includes("--use-env-proxy") || /(^|\s)--use-env-proxy(\s|$)/.test(env.NODE_OPTIONS ?? "");
  return on && PROXY_VARS.some((k) => env[k]);
}

/** Ollama names its hosted models with a "cloud" tag (like model:120b-cloud); those run on someone else's computer. */
export function isCloudModel(model) {
  return /(^|[:-])cloud$/i.test(String(model).trim());
}

/** Check the settings before anything is read or sent. Returns the settings with defaults filled in. */
export function visionSettings({ provider = "ollama", url, model = DEFAULT_MODEL, timeoutMs = 300_000, maxTokens = 2048, apiKey } = {}) {
  if (!PROVIDERS.includes(provider)) throw new RangeError(`Unknown engine: ${provider}. Use ${PROVIDERS.join(" or ")}`);
  const base = url ?? DEFAULT_URLS[provider];
  if (!isLoopbackUrl(base)) {
    throw new EngineError(`Refusing to send documents to ${base}: only a server on this machine (localhost, 127.0.0.1 or [::1]) is allowed.`);
  }
  if (!model || typeof model !== "string") throw new RangeError("model is required");
  if (isCloudModel(model)) throw new EngineError(`Refusing the model ${model}: Ollama runs "cloud" models on a remote service, so the document would leave this machine.`);
  if (proxyInUse()) {
    throw new EngineError("Refusing to send documents: Node.js is set to use a proxy (NODE_USE_ENV_PROXY or --use-env-proxy with HTTP_PROXY/HTTPS_PROXY), which could carry them off this machine. Unset these for arabic-ocr.");
  }
  return { provider, url: base, model, timeoutMs, maxTokens, apiKey };
}

/** Read one image with a vision model. `image` comes from inspectImage. Returns { text }. */
export async function recognizeVision(settings, image) {
  const s = visionSettings(settings);
  const b64 = (await readFile(image.path)).toString("base64");
  let text;
  if (s.provider === "ollama") {
    const endpoint = joinUrl(s.url, "/api/chat");
    const body = {
      model: s.model,
      stream: false,
      messages: [{ role: "user", content: PROMPT, images: [b64] }],
      options: { temperature: 0, seed: 42, num_predict: s.maxTokens },
    };
    const data = await postJson(endpoint, body, s);
    if (data.error) throw new EngineError(`${endpoint}: ${data.error}`);
    text = data.message?.content;
  } else {
    const endpoint = joinUrl(s.url, "/chat/completions");
    const body = {
      model: s.model,
      temperature: 0,
      seed: 42,
      max_tokens: s.maxTokens,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: PROMPT },
            { type: "image_url", image_url: { url: `data:${image.mime};base64,${b64}` } },
          ],
        },
      ],
    };
    const data = await postJson(endpoint, body, s);
    text = data.choices?.[0]?.message?.content;
  }
  if (typeof text !== "string") throw new EngineError("The model server sent no text");
  return { text: stripModelWrapping(text) };
}

/** List the models a local server offers (for doctor). */
export async function listVisionModels(settings) {
  const s = visionSettings({ ...settings, model: "-" });
  const endpoint = s.provider === "ollama" ? joinUrl(s.url, "/api/tags") : joinUrl(s.url, "/models");
  let res;
  try {
    res = await fetch(endpoint, { redirect: "error", signal: AbortSignal.timeout(10_000), headers: s.apiKey ? { authorization: `Bearer ${s.apiKey}` } : {} });
  } catch (e) {
    throw new EngineError(`Cannot reach ${endpoint} (${e.cause?.code ?? e.message})`);
  }
  if (!res.ok) throw new EngineError(`${endpoint} answered ${res.status}`);
  const data = await res.json();
  return s.provider === "ollama" ? (data.models ?? []).map((m) => m.name ?? m.model).filter(Boolean) : (data.data ?? []).map((m) => m.id).filter(Boolean);
}
