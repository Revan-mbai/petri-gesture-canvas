// Talks to the Vercel function. If there is no server (e.g. opened from a plain
// static server), it falls back to demo responses generated in the browser.

import { checkPayload, mockRespond } from "./core.js";

const CODE_KEY = "petri-access-code";
export const status = { mode: "unknown", model: null, accessCodeRequired: false };

function readCode() {
  try {
    return localStorage.getItem(CODE_KEY) || "";
  } catch {
    return "";
  }
}

export function setAccessCode(code) {
  try {
    localStorage.setItem(CODE_KEY, code);
  } catch {
    /* ignore */
  }
  sessionCode = code;
}

let sessionCode = readCode();

export async function loadStatus() {
  try {
    const r = await fetch("/api/petri", { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    Object.assign(status, { mode: j.mode, model: j.model, accessCodeRequired: j.accessCodeRequired });
  } catch {
    Object.assign(status, { mode: "offline", model: null, accessCodeRequired: false });
  }
  return status;
}

export async function callPetri(action, payload) {
  const body = { action, payload: { ...payload, nonce: Math.random().toString(36).slice(2, 8) } };
  const problem = checkPayload(action, body.payload);
  if (problem) throw new Error(problem);

  if (status.mode === "offline") {
    await new Promise((r) => setTimeout(r, 450)); // feel like a request
    return { mode: "offline", result: mockRespond(action, body.payload) };
  }

  let r;
  try {
    r = await fetch("/api/petri", {
      method: "POST",
      headers: { "content-type": "application/json", ...(sessionCode ? { "x-access-code": sessionCode } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the server. Check your internet connection.");
  }
  if (r.status === 401) {
    const err = new Error("This class session needs an access code.");
    err.code = "ACCESS";
    throw err;
  }
  let j;
  try {
    j = await r.json();
  } catch {
    throw new Error(r.status === 504 ? "The AI took too long to answer. Try again." : `Server error (${r.status}).`);
  }
  if (!r.ok) throw new Error(j.error || `Server error (${r.status}).`);
  return j;
}
