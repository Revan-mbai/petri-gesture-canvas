// Session state: ideas on the canvas, the fossil record, the brief and an event log.
// Saved to this browser's localStorage so a refresh does not lose the session,
// and exportable as Markdown/JSON for the project report.

import { DOMAIN, GENE_KEYS, geneLabel } from "./domain.js";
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
  };
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return freshState();
    const s = JSON.parse(raw);
    if (!s || s.version !== 1 || s.domain !== DOMAIN.id || !Array.isArray(s.ideas)) return freshState();
    s.fossils = Array.isArray(s.fossils) ? s.fossils : [];
    s.log = Array.isArray(s.log) ? s.log : [];
    return s;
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
  const idea = {
    id: newId(),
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

const ORIGIN = { "ai-seed": "AI seed", human: "Human idea", crossover: "Crossover child", restored: "Restored" };

function ideaMarkdown(idea, titleOf) {
  const lines = [];
  lines.push(`### ${idea.title}`);
  lines.push(`- Level ${idea.level} (${DOMAIN.levels[idea.level - 1].label}), generation ${idea.generation}, origin: ${ORIGIN[idea.origin] || idea.origin}`);
  if (idea.humanText) lines.push(`- Original human input: "${idea.humanText}"`);
  if (idea.parents?.length) lines.push(`- Parents: ${idea.parents.map(titleOf).join(" × ")}`);
  lines.push(`- Votes: +${idea.votes.up} / -${idea.votes.down}`);
  if (idea.borrowedFrom) lines.push(`- Gene borrowed from: ${idea.borrowedFrom}`);
  if (idea.lockedGene) lines.push(`- Protected gene: ${geneLabel(idea.lockedGene)}`);
  if (idea.pitch) lines.push("", idea.pitch);
  lines.push("", "| Gene | Value |", "|---|---|");
  for (const k of GENE_KEYS) lines.push(`| ${geneLabel(k)} | ${String(idea.genes[k]).replace(/\|/g, "/")} |`);
  if (idea.history.length) {
    lines.push("", "Earlier versions:");
    for (const h of idea.history) lines.push(`- ${h.at.slice(0, 16).replace("T", " ")}: "${h.title}" (level ${h.level}) → ${h.note || "changed"}`);
  }
  for (const t of idea.tests) {
    lines.push("", `Company test: ${t.companyLabel} → ${t.company}, fit ${t.fit}/5, novelty: ${t.novelty.verdict}, path: ${t.path.type}`);
    if (t.summary) lines.push(`> ${t.summary}`);
    lines.push(`> Path: ${t.path.detail}`);
    for (const c of t.claims) lines.push(`- [${c.label}] ${c.text}${c.source ? ` (${c.source})` : ""}`);
  }
  if (idea.prototype) {
    const p = idea.prototype;
    lines.push("", `Prototype: **${p.name}**: ${p.tagline}`, `- Persona: ${p.persona}`, `- Pricing: ${p.pricing}`);
    p.journey.forEach((s, n) => lines.push(`${n + 1}. ${s}`));
    lines.push(`- Features: ${p.features.join("; ")}`, `- Risks: ${p.risks.join("; ")}`, `- First experiment: ${p.firstExperiment}`);
  }
  return lines.join("\n");
}

export function exportMarkdown(meta) {
  const titleOf = (id) => findAnywhere(id)?.title || "(removed)";
  const out = [];
  out.push(`# Petri session: ${DOMAIN.name}`);
  out.push("", `Started ${state.startedAt}. Exported ${new Date().toISOString()}. Mode: ${meta.mode}${meta.model ? ` (${meta.model})` : ""}. Prompts: ${PROMPT_VERSION}.`);
  out.push("", "## Brief", `- Customer: ${state.brief.customer}`, `- Life moment: ${state.brief.moment}`, `- Frustration: ${state.brief.frustration}`);
  out.push("", `## Living ideas (${state.ideas.length})`);
  for (const idea of [...state.ideas].sort((a, b) => b.votes.up - b.votes.down - (a.votes.up - a.votes.down))) out.push("", ideaMarkdown(idea, titleOf));
  out.push("", `## Fossil record: rejected ideas (${state.fossils.length})`);
  for (const idea of state.fossils) out.push("", ideaMarkdown(idea, titleOf), `- Rejected: ${idea.rejectReason || ""}`);
  out.push("", "## Event log");
  for (const e of state.log) out.push(`- ${e.at.slice(11, 19)} [${e.type}] ${e.text}`);
  return out.join("\n") + "\n";
}

export function exportJson(meta) {
  return JSON.stringify({ exportedAt: new Date().toISOString(), promptVersion: PROMPT_VERSION, ...meta, session: state }, null, 2);
}
