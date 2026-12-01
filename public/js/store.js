// Session state: ideas on the canvas, the fossil record, the brief and an event log.
// Saved to this browser's localStorage so a refresh does not lose the session,
// and exportable as a PDF report (pdf.js) or raw JSON for the project report.

import { DOMAIN } from "./domain.js";
import { PROMPT_VERSION } from "./core.js";

const KEY = "petri-session-v1";
let counter = 0;

export function newId() {
  counter += 1;
  return `i${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function freshState() {
  return {
    version: 1,
    domain: DOMAIN.id,
    startedAt: new Date().toISOString(),
    brief: { ...DOMAIN.defaultBrief },
    ideas: [],
    fossils: [],
    log: [],
    nextNum: 1,
  };
}

// Every idea gets a number (#1, #2, ...) that never changes, so people can say "make number 3 bolder".
// Sessions saved before numbers existed get them here, in the order the ideas were created.
function backfillNumbers(s) {
  const all = [...s.ideas, ...s.fossils];
  let next = Math.max(1, ...all.map((i) => (Number.isInteger(i.num) ? i.num + 1 : 1)), Number(s.nextNum) || 1);
  for (const i of all.filter((x) => !Number.isInteger(x.num)).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) i.num = next++;
  s.nextNum = next;
  return s;
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return freshState();
    const s = JSON.parse(raw);
    if (!s || s.version !== 1 || s.domain !== DOMAIN.id || !Array.isArray(s.ideas)) return freshState();
    s.fossils = Array.isArray(s.fossils) ? s.fossils : [];
    s.log = Array.isArray(s.log) ? s.log : [];
    return backfillNumbers(s);
  } catch {
    return freshState();
  }
}

export const state = load();

let saveTimer = null;
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* storage unavailable: the session still works, it just won't survive a refresh */
    }
  }, 150);
}

export function resetSession() {
  const s = freshState();
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, s);
  save();
}

export function logEvent(type, text, ideaId = null) {
  state.log.push({ at: new Date().toISOString(), type, ideaId, text });
  if (state.log.length > 1000) state.log.splice(0, state.log.length - 1000);
  save();
}

export function getIdea(id) {
  return state.ideas.find((i) => i.id === id) || null;
}

export function findAnywhere(id) {
  return getIdea(id) || state.fossils.find((i) => i.id === id) || null;
}

export function addIdea(raw, { origin, parents = [], pos, generation = 0, humanText = null, inherited = null, note = "" }) {
  if (!Number.isInteger(state.nextNum)) backfillNumbers(state);
  const idea = {
    id: newId(),
    num: state.nextNum++,
    title: raw.title,
    pitch: raw.pitch || "",
    genes: { ...raw.genes },
    level: raw.level,
    borrowedFrom: raw.borrowedFrom || null,
    rationale: raw.rationale || "",
    origin,
    parents,
    generation,
    humanText,
    inherited,
    lastNote: note,
    votes: { up: 0, down: 0 },
    lockedGene: null,
    pos,
    history: [],
    tests: [],
    prototype: null,
    createdAt: new Date().toISOString(),
  };
  state.ideas.push(idea);
  save();
  return idea;
}

export function snapshot(idea, note) {
  return {
    at: new Date().toISOString(),
    title: idea.title,
    pitch: idea.pitch,
    genes: { ...idea.genes },
    level: idea.level,
    borrowedFrom: idea.borrowedFrom,
    note,
  };
}

// Version an idea in place (mutation/refinement), keeping the old version in its history.
export function evolveIdea(idea, next, note) {
  idea.history.push(snapshot(idea, note));
  idea.title = next.title;
  idea.pitch = next.pitch || "";
  idea.genes = { ...next.genes };
  idea.level = next.level;
  idea.borrowedFrom = next.borrowedFrom || null;
  idea.rationale = next.rationale || "";
  idea.generation += 1;
  idea.lastNote = note;
  save();
}

export function rejectIdea(id, reason) {
  const i = state.ideas.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const [idea] = state.ideas.splice(i, 1);
  idea.rejectedAt = new Date().toISOString();
  idea.rejectReason = reason;
  state.fossils.push(idea);
  save();
  return idea;
}

export function restoreIdea(id) {
  const i = state.fossils.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const [idea] = state.fossils.splice(i, 1);
  delete idea.rejectedAt;
  delete idea.rejectReason;
  state.ideas.push(idea);
  save();
  return idea;
}

// The subset of an idea the AI needs.
export function ideaPayload(idea) {
  return { title: idea.title, pitch: idea.pitch, level: idea.level, genes: { ...idea.genes }, lockedGene: idea.lockedGene || null };
}

// ---------- export ----------
// The PDF report is built in pdf.js; this is the raw data.

export function exportJson(meta) {
  return JSON.stringify({ exportedAt: new Date().toISOString(), promptVersion: PROMPT_VERSION, ...meta, session: state }, null, 2);
}
