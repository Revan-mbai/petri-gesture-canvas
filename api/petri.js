// Vercel serverless function: POST /api/petri  { action, payload }
// Keeps the Anthropic API key on the server. Without a key it answers in demo mode.

import Anthropic from "@anthropic-ai/sdk";
import { buildPrompt, checkPayload, extractJson, mockRespond, validateResult, PROMPT_VERSION } from "../public/js/core.js";

const MODEL = process.env.PETRI_MODEL || "claude-opus-5-5";
const hasKey = () => Boolean(process.env.ANTHROPIC_API_KEY);

// Models that accept the server-side refusal fallback. Others are called without it.
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"]);
const fallbackParams = FALLBACK_MODELS.has(MODEL)
  ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }
  : {};

let client;
function getClient() {
  // Reads ANTHROPIC_API_KEY from the environment. One retry keeps us inside Vercel's time limit.
  if (!client) client = new Anthropic({ maxRetries: 1 });
  return client;
}

function collect(response, texts, sources) {
  for (const block of response.content) {
    if (block.type === "text") texts.push(block.text);
    if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const r of block.content) {
        if (r.type === "web_search_result" && r.url && !sources.some((s) => s.url === r.url)) {
          sources.push({ title: r.title || r.url, url: r.url });
        }
      }
    }
  }
}

async function runWithClaude(action, payload) {
  const prompt = buildPrompt(action, payload);
  const tools = prompt.webSearch ? [{ type: "web_search_20260209", name: "web_search", max_uses: 3 }] : undefined;
  const messages = [{ role: "user", content: prompt.user }];
  const sources = [];
  let lastError;

  // One normal attempt, plus one retry if the reply is not valid JSON.
  for (let attempt = 0; attempt < 2; attempt++) {
    const texts = [];
    let response;
    // A long server-tool turn can pause; send it back so the server continues it.
    for (let hop = 0; hop < 4; hop++) {
      response = await getClient().beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        system: prompt.system,
        messages,
        output_config: { effort: prompt.effort },
        ...(tools ? { tools } : {}),
        // If a safety classifier declines, the API re-runs the request on a recommended fallback model.
        ...fallbackParams,
      });
      collect(response, texts, sources);
      if (response.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: response.content });
    }

    if (response.stop_reason === "refusal") {
      const err = new Error("The AI declined this request. Try rewording the idea.");
      err.status = 422;
      throw err;
    }

    try {
      const result = validateResult(action, extractJson(texts.join("\n")), payload);
      if (action === "envtest") result.sources = sources.slice(0, 10);
      return result;
    } catch (err) {
      lastError = err;
      messages.push({ role: "assistant", content: response.content });
      messages.push({ role: "user", content: "That reply was not the JSON object I asked for. Reply again with only the JSON object." });
    }
  }
  throw lastError;
}

function errorResponse(err) {
  if (err instanceof Anthropic.AuthenticationError) return [500, "The server's Anthropic API key was rejected. Check ANTHROPIC_API_KEY in Vercel."];
  if (err instanceof Anthropic.PermissionDeniedError) return [500, "The API key does not have access to this model."];
  if (err instanceof Anthropic.RateLimitError) return [429, "The AI is rate-limited right now. Wait a few seconds and try again."];
  if (err instanceof Anthropic.BadRequestError) return [502, `The AI request was rejected: ${err.message}`];
  if (err instanceof Anthropic.APIError) return [502, `The AI service returned an error (${err.status ?? "network"}).`];
  if (err?.status === 422) return [422, err.message];
  return [500, err?.message || "Unexpected server error."];
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      mode: hasKey() ? "ai" : "demo",
      model: hasKey() ? MODEL : null,
      accessCodeRequired: Boolean(process.env.ACCESS_CODE),
      promptVersion: PROMPT_VERSION,
    });
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const code = process.env.ACCESS_CODE;
  if (code && req.headers["x-access-code"] !== code) {
    return res.status(401).json({ error: "Wrong or missing class access code." });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: "Request body is not valid JSON." });
    }
  }
  const { action, payload } = body || {};
  const problem = checkPayload(action, payload);
  if (problem) return res.status(400).json({ error: problem });

  if (!hasKey()) {
    return res.status(200).json({ mode: "demo", result: mockRespond(action, payload) });
  }

  try {
    const result = await runWithClaude(action, payload);
    return res.status(200).json({ mode: "ai", model: MODEL, result });
  } catch (err) {
    const [status, message] = errorResponse(err);
    console.error(`[petri] ${action} failed:`, err);
    return res.status(status).json({ error: message });
  }
}
