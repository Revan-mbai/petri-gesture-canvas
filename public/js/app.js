// Petri gesture canvas: wires the board, hand tracking, voice input and the AI actions together.

import { DOMAIN, GENE_KEYS, geneLabel } from "./domain.js";
import { Board, esc } from "./board.js";
import { HandTracker } from "./hands.js";
import { evolveTarget, isFlick } from "./gestures.js";
import { callPetri, loadStatus, setAccessCode, status } from "./api.js";
import { MAX_TRANSCRIPT_CHARS, PATH_LABEL, SUGGEST_MAX_IDEAS } from "./core.js";
import { exportPdf } from "./pdf.js";
import * as store from "./store.js";
import { CLOSE_DETAILS, listen, removeCloseDetails, speechSupported, watchFor } from "./speech.js";

const { state } = store;
const $ = (sel, root = document) => root.querySelector(sel);

const board = new Board($("#board"));
const pending = new Map(); // ideaId -> label shown on the card
const drags = new Map(); // pointer key -> drag state
const cursors = new Map(); // hand key -> cursor element
let selectedId = null;
let inflight = 0;

// ---------- rendering ----------

function render() {
  const dragging = new Set([...drags.values()].map((d) => d.id));
  board.render(state.ideas, { selectedId, pending, dragging });
  $("#fossil-count").textContent = state.fossils.length;
  $("#empty-hint").hidden = state.ideas.length > 0;
  renderDetail();
  fadeCardsUnderDetail();
  scheduleSuggestions();
}

// The details panel is see-through over the camera image; cards behind it are faded so their text
// does not clash with the panel's.
function fadeCardsUnderDetail() {
  const panel = $("#detail");
  const r = panel.hidden ? null : panel.getBoundingClientRect();
  for (const el of board.cardEls.values()) {
    const c = el.getBoundingClientRect();
    el.classList.toggle("under-panel", Boolean(r) && c.right > r.left && c.left < r.right && c.bottom > r.top && c.top < r.bottom);
  }
}

function renderStatus() {
  const chip = $("#mode-chip");
  const label =
    status.mode === "ai" ? `AI on · ${status.model}` : status.mode === "demo" ? "Demo mode · no API key on server" : status.mode === "offline" ? "Offline demo · no server" : "Connecting…";
  chip.textContent = label;
  chip.dataset.mode = status.mode;
  const busy = $("#busy");
  busy.hidden = inflight === 0;
  busy.textContent = inflight === 1 ? "1 AI task running" : `${inflight} AI tasks running`;
}

const LABEL_CLASS = { Evidence: "ev", Assumption: "as", Unknown: "un" };

function renderDetail() {
  const panel = $("#detail");
  const idea = selectedId ? store.getIdea(selectedId) : null;
  if (!idea) {
    panel.hidden = true;
    syncCloseListener();
    return;
  }
  panel.hidden = false;
  syncCloseListener();
  const busy = pending.has(idea.id);
  const titleOf = (id) => store.findAnywhere(id)?.title || "(removed)";
  const voiceHint = closeVoice.blocked
    ? ""
    : `<p class="voice-close small">🎙 Say “close details” to close</p>`;
  const sig = JSON.stringify([idea, busy, voiceHint]);
  if (panel.dataset.sig === sig) return;
  panel.dataset.sig = sig;

  const genes = GENE_KEYS.map(
    (k) => `<tr class="${idea.lockedGene === k ? "locked" : ""}">
      <th>${esc(geneLabel(k))}</th><td>${esc(idea.genes[k])}</td>
      <td><button class="icon lock-btn" data-lock="${k}" aria-pressed="${idea.lockedGene === k}" title="${idea.lockedGene === k ? "Unprotect" : "Protect this gene when refining"}">${idea.lockedGene === k ? "🔒" : "🔓"}</button></td>
    </tr>`,
  ).join("");

  const tests = idea.tests
    .map(
      (t) => `<div class="test">
        <div class="test-head"><b>${esc(t.companyLabel)}</b> → ${esc(t.company)} <span class="fit">fit ${t.fit}/5</span></div>
        ${t.summary ? `<p>${esc(t.summary)}</p>` : ""}
        <p><span class="pill path">${esc(PATH_LABEL[t.path.type] || t.path.type)}</span> ${esc(t.path.detail)}</p>
        <p class="muted">Novelty: <b>${esc(t.novelty.verdict)}</b>${t.novelty.similar.length ? ` · similar: ${t.novelty.similar.map((s) => esc(s.name)).join(", ")}` : ""}</p>
        <ul class="claims">${t.claims
          .map(
            (c) => `<li><span class="pill ${LABEL_CLASS[c.label]}">${c.label}</span> ${esc(c.text)}${
              c.source ? ` <a href="${esc(c.source)}" target="_blank" rel="noopener noreferrer">source</a>` : ""
            }</li>`,
          )
          .join("")}</ul>
      </div>`,
    )
    .join("");

  const p = idea.prototype;
  const proto = p
    ? `<div class="proto">
        <h4>${esc(p.name)}</h4><p class="muted">${esc(p.tagline)}</p>
        <p><b>Customer:</b> ${esc(p.persona)}</p>
        <ol>${p.journey.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
        <p><b>Pricing:</b> ${esc(p.pricing)}</p>
        <p><b>Key features:</b> ${p.features.map(esc).join(" · ")}</p>
        <p><b>Risks:</b> ${p.risks.map(esc).join(" · ")}</p>
        <p><b>First experiment:</b> ${esc(p.firstExperiment)}</p>
      </div>`
    : "";

  const history = idea.history
    .slice()
    .reverse()
    .map((h) => `<li><span class="muted">L${h.level}</span> ${esc(h.title)}${h.note ? ` <span class="muted">→ ${esc(h.note)}</span>` : ""}</li>`)
    .join("");

  panel.innerHTML = `
    <div class="detail-head">
      <span><b class="num">#${idea.num}</b> <span class="lvl" style="--lvl: var(--l${idea.level})">L${idea.level} · ${esc(DOMAIN.levels[idea.level - 1].label)}</span></span>
      <button class="icon" data-act="close" aria-label="Close">✕</button>
    </div>
    ${voiceHint}
    <h3>${esc(idea.title)}</h3>
    ${idea.pitch ? `<p>${esc(idea.pitch)}</p>` : ""}
    ${idea.lastNote ? `<p class="muted">Last change: ${esc(idea.lastNote)}</p>` : ""}
    ${idea.humanText ? `<p class="muted">Original human input: “${esc(idea.humanText)}”</p>` : ""}
    ${idea.borrowedFrom ? `<p class="muted">Gene borrowed from <b>${esc(idea.borrowedFrom)}</b></p>` : ""}
    ${idea.parents.length ? `<p class="muted">Parents: ${idea.parents.map((id) => esc(titleOf(id))).join(" × ")}</p>` : ""}
    <div class="detail-actions">
      <button data-act="refine" ${busy ? "disabled" : ""} title="Make it more feasible without changing the protected gene">Refine${idea.lockedGene ? " (keep 🔒)" : ""}</button>
      <button data-act="bolder" ${busy || idea.level >= 5 ? "disabled" : ""} title="Mutate it one level bolder">▲ Bolder</button>
      <button data-act="tamer" ${busy || idea.level <= 1 ? "disabled" : ""} title="Mutate it one level tamer">▼ Tamer</button>
      <button data-act="sideways" ${busy ? "disabled" : ""} title="Change 1-2 genes at the same level">↔ Sideways</button>
      <button data-act="prototype" ${busy ? "disabled" : ""}>Prototype sheet</button>
      <button data-act="reject" class="ghost" ${busy ? "disabled" : ""}>Reject</button>
    </div>
    <div class="votes-line">Votes: ▲ ${idea.votes.up} · ▼ ${idea.votes.down}
      <button class="icon" data-act="up" aria-label="Vote up">▲</button><button class="icon" data-act="down" aria-label="Vote down">▼</button>
    </div>
    <h4>Genome</h4>
    <table class="genome"><tbody>${genes}</tbody></table>
    <p class="muted small">Lock one gene to protect the idea's originality when you refine it.</p>
    ${proto ? `<h4>Prototype</h4>${proto}` : ""}
    <h4>Company tests</h4>
    <div class="test-actions">${DOMAIN.companies
      .map((c) => `<button data-test="${c.id}" ${busy ? "disabled" : ""} title="Test novelty and fit with a ${esc(c.label.toLowerCase())} (e.g. ${esc(c.examples)})">${esc(c.label)}</button>`)
      .join("")}</div>
    ${tests || '<p class="muted small">Pick a company type to check whether the idea is new and which real company could host it. Web research takes up to a minute.</p>'}
    ${history ? `<h4>Earlier versions</h4><ul class="history">${history}</ul>` : ""}
  `;
}

function selectIdea(id) {
  selectedId = id;
  render();
}

// "Close details" by voice. While the details panel is open (and the mic button is not in use), a
// background listener waits for the phrase, so the panel can be closed hands-free. It stops when the
// panel closes. If the microphone is blocked it gives up for this session and the hint is hidden.
const closeVoice = { stop: null, blocked: !speechSupported() };

function closeDetailsByVoice() {
  if (!selectedId) return;
  selectIdea(null);
  toast("Details closed.", { ms: 2000 });
}

function syncCloseListener() {
  const want = Boolean(selectedId) && !closeVoice.blocked && !stopListening;
  if (want && !closeVoice.stop) {
    try {
      closeVoice.stop = watchFor(CLOSE_DETAILS, {
        onMatch: closeDetailsByVoice,
        onError: () => {
          closeVoice.stop = null;
          closeVoice.blocked = true;
          renderDetail();
        },
      });
    } catch {
      closeVoice.blocked = true;
    }
  } else if (!want && closeVoice.stop) {
    closeVoice.stop();
    closeVoice.stop = null;
  }
}

// ---------- toasts & modals ----------

function toast(text, { kind = "info", action, ms = 4200 } = {}) {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = `<span>${esc(text)}</span>`;
  if (action) {
    const b = document.createElement("button");
    b.textContent = action.label;
    b.onclick = () => {
      action.run();
      el.remove();
    };
    el.appendChild(b);
  }
  $("#toasts").appendChild(el);
  setTimeout(() => el.remove(), ms);
}

function openModal(id) {
  const m = $(id);
  m.hidden = false;
  m.querySelector("input, textarea, button")?.focus();
}

function closeModals() {
  if (cameraAnswer) answerCamera(false); // closing the camera question counts as "Not now"
  for (const m of document.querySelectorAll(".modal")) m.hidden = true;
}

// ---------- AI actions ----------

async function ai(action, payload, ideaIds, label) {
  ideaIds.forEach((id) => pending.set(id, label));
  inflight += 1;
  renderStatus();
  render();
  try {
    const res = await callPetri(action, { brief: state.brief, ...payload });
    if (res.mode && res.mode !== status.mode && status.mode !== "offline") {
      status.mode = res.mode;
      if (res.model) status.model = res.model;
    }
    return res.result;
  } catch (err) {
    if (err.code === "ACCESS") {
      openModal("#access-modal");
      toast("Enter the class access code, then try again.", { kind: "error" });
    } else {
      toast(err.message, { kind: "error", ms: 6500 });
    }
    return null;
  } finally {
    ideaIds.forEach((id) => pending.delete(id));
    inflight -= 1;
    renderStatus();
    render();
  }
}

async function seedIdeas() {
  toast("Generating a few starter ideas…");
  const result = await ai("seed", { count: 4 }, [], "Generating");
  if (!result) return;
  for (const raw of result.ideas) {
    const idea = store.addIdea(raw, { origin: "ai-seed", pos: board.placeFor(state.ideas) });
    store.logEvent("seed", `AI idea: "${idea.title}" (L${idea.level})`, idea.id);
  }
  render();
}

async function addHumanIdea(text) {
  const clean = text.trim();
  if (!clean) return;
  toast("Turning your idea into a genome…");
  const result = await ai("genomize", { text: clean }, [], "Reading");
  if (!result) return;
  const raw = result.idea;
  const idea = store.addIdea(raw, { origin: "human", humanText: clean, pos: board.placeFor(state.ideas) });
  store.logEvent("human", `Human idea: "${clean}" → "${idea.title}" (L${idea.level})`, idea.id);
  render();
  board.flash(idea.id);
}

// dir: "up" (bolder), "down" (tamer) or "side" (same level). Used by the Evolve tools and the detail panel.
function evolve(id, dir) {
  const idea = store.getIdea(id);
  if (!idea) return;
  const to = evolveTarget(idea.level, dir);
  if (to == null) {
    const where = dir === "up" ? "the boldest level (L5 Extreme)" : "the tamest level (L1 Conventional)";
    toast(`"${idea.title}" is already at ${where}. Try Sideways.`);
    return;
  }
  return mutate(id, to);
}

async function mutate(id, toLevel) {
  const idea = store.getIdea(id);
  if (!idea) return;
  const from = idea.level;
  const label = toLevel > from ? `Bolder → L${toLevel}` : toLevel < from ? `Tamer → L${toLevel}` : "Mutating sideways";
  const result = await ai("mutate", { idea: store.ideaPayload(idea), targetLevel: toLevel, lockedGene: idea.lockedGene }, [id], label);
  const now = store.getIdea(id);
  if (!now || !result) return;
  const changed = result.changed.map(geneLabel).join(", ");
  const note = result.note || (changed ? `changed ${changed}` : "mutated");
  const oldTitle = now.title;
  store.evolveIdea(now, result.idea, note);
  store.logEvent("mutate", `Mutated "${oldTitle}" L${from} → L${toLevel}: "${now.title}". ${note}`, id);
  render();
  board.flash(id);
}

async function crossover(aId, bId) {
  const a = store.getIdea(aId);
  const b = store.getIdea(bId);
  if (!a || !b) return;
  const result = await ai("crossover", { a: store.ideaPayload(a), b: store.ideaPayload(b) }, [aId, bId], "Breeding");
  if (!result) return;
  const raw = result.idea;
  const bNow = store.getIdea(bId) || b;
  const pos = board.placeFor(state.ideas, bNow.pos); // next to the card it was dropped on
  const child = store.addIdea(raw, {
    origin: "crossover",
    parents: [aId, bId],
    generation: Math.max(a.generation, b.generation) + 1,
    inherited: result.inherited,
    note: result.note,
    pos,
  });
  store.logEvent("crossover", `Bred "${a.title}" × "${b.title}" → "${child.title}" (L${child.level})`, child.id);
  render();
  board.flash(child.id);
  selectIdea(child.id);
}

async function refine(id) {
  const idea = store.getIdea(id);
  if (!idea) return;
  const result = await ai("refine", { idea: store.ideaPayload(idea), lockedGene: idea.lockedGene }, [id], "Refining");
  const now = store.getIdea(id);
  if (!result || !now) return;
  const oldTitle = now.title;
  const note = [result.note, ...result.changes].filter(Boolean).join(" · ") || "refined";
  store.evolveIdea(now, result.idea, `refined: ${note}`);
  if (result.protectedGene) now.lockedGene = result.protectedGene;
  store.save();
  store.logEvent("refine", `Refined "${oldTitle}" keeping ${geneLabel(now.lockedGene)}: "${now.title}". ${note}`, id);
  render();
  board.flash(id);
}

async function envtest(id, companyId) {
  const idea = store.getIdea(id);
  const company = DOMAIN.companies.find((c) => c.id === companyId);
  if (!idea || !company) return;
  toast(`Testing against ${company.label.toLowerCase()}s. Web research can take up to a minute.`);
  const result = await ai("envtest", { idea: store.ideaPayload(idea), companyId }, [id], `Testing: ${company.label}`);
  const now = store.getIdea(id);
  if (!result || !now) return;
  now.tests.push({ ...result, companyId, companyLabel: company.label, at: new Date().toISOString(), ideaVersion: now.generation });
  store.save();
  store.logEvent("envtest", `Tested "${now.title}" with ${company.label}: ${result.company}, fit ${result.fit}/5, path ${result.path.type}`, id);
  selectIdea(id);
  board.flash(id);
}

async function prototype(id) {
  const idea = store.getIdea(id);
  if (!idea) return;
  const result = await ai("prototype", { idea: store.ideaPayload(idea), tests: idea.tests.slice(-3) }, [id], "Prototyping");
  const now = store.getIdea(id);
  if (!result || !now) return;
  now.prototype = { ...result, at: new Date().toISOString() };
  store.save();
  store.logEvent("prototype", `Prototype sheet for "${now.title}": ${result.name}`, id);
  selectIdea(id);
}

function reject(id, reason) {
  const idea = store.rejectIdea(id, reason);
  if (!idea) return;
  if (selectedId === id) selectedId = null;
  store.logEvent("reject", `Rejected "${idea.title}" (${reason})`, id);
  render();
  toast(`"${idea.title}" moved to the fossil record.`, {
    action: {
      label: "Undo",
      run: () => {
        store.restoreIdea(id);
        store.logEvent("restore", `Restored "${idea.title}"`, id);
        render();
      },
    },
  });
}

function vote(id, dir) {
  const idea = store.getIdea(id);
  if (!idea) return;
  if (dir > 0) idea.votes.up += 1;
  else idea.votes.down += 1;
  store.save();
  store.logEvent("vote", `${dir > 0 ? "▲" : "▼"} "${idea.title}"`, id);
  render();
  board.flash(id, dir > 0 ? "flash-up" : "flash-down");
}

// ---------- drag & drop (shared by mouse and hands) ----------

function dropTargetAt(x, y, dragId) {
  for (const z of document.querySelectorAll("[data-zone]")) {
    const r = z.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      const [type, arg] = z.dataset.zone.split(":"); // "evolve:up", "fossil"
      return { type, arg, el: z };
    }
  }
  const cardId = board.cardAt(x, y, dragId);
  if (cardId && !pending.has(cardId)) return { type: "card", id: cardId };
  return null;
}

function clearTargets(d) {
  if (d.target?.el) d.target.el.classList.remove("target");
  if (d.target?.type === "card") board.markTarget(d.target.id, false);
  d.target = null;
}

function beginDrag(key, id, x, y) {
  if (pending.has(id) || drags.has(key)) return false;
  for (const d of drags.values()) if (d.id === id) return false;
  const idea = store.getIdea(id);
  if (!idea) return false;
  const c = board.cardCenter(id) || board.toClient(idea.pos);
  board.moveCard(id, c.x, c.y); // freeze any running slide animation where it is
  drags.set(key, { id, dx: x - c.x, dy: y - c.y, start: { ...idea.pos }, sx: x, sy: y, moved: false, samples: [{ t: performance.now(), x, y }], target: null });
  board.setDragging(id, true);
  return true;
}

function moveDrag(key, x, y) {
  const d = drags.get(key);
  if (!d) return;
  d.samples.push({ t: performance.now(), x, y });
  if (d.samples.length > 30) d.samples.shift();
  if (!d.moved && Math.hypot(x - d.sx, y - d.sy) > 6) d.moved = true;
  const cx = x - d.dx;
  const cy = y - d.dy;
  board.moveCard(d.id, cx, cy);

  const t = dropTargetAt(x, y, d.id);
  const same = t && d.target && t.type === d.target.type && (t.id ?? t.arg) === (d.target.id ?? d.target.arg);
  if (!same) {
    clearTargets(d);
    if (t) {
      d.target = t;
      if (t.el) t.el.classList.add("target");
      if (t.type === "card") board.markTarget(t.id, true);
    }
  }
  board.showHint(dropHint(t, store.getIdea(d.id)));
}

function dropHint(t, idea) {
  if (!t || !idea) return "";
  if (t.type === "card") return "Drop to breed these two ideas";
  if (t.type === "fossil") return "Drop to reject";
  if (t.type === "evolve") {
    if (t.arg === "side") return "Drop to mutate sideways (same level)";
    const to = evolveTarget(idea.level, t.arg);
    if (to == null) return `Already L${idea.level} ${DOMAIN.levels[idea.level - 1].label}. Try Sideways`;
    return `Drop to make it ${t.arg === "up" ? "bolder" : "tamer"} → L${to} ${DOMAIN.levels[to - 1].label}`;
  }
  return "";
}

// placeOnly: the hand was lost mid-drag. Leave the card where it was last seen and skip drop actions,
// so a tracking blink never breeds, tests or rejects an idea by accident.
function endDrag(key, x, y, { cancel = false, clickSelects = true, placeOnly = false } = {}) {
  const d = drags.get(key);
  if (!d) return;
  drags.delete(key);
  board.setDragging(d.id, false);
  const target = d.target;
  clearTargets(d);
  board.showHint("");
  const idea = store.getIdea(d.id);
  if (!idea) return render();

  if (placeOnly) {
    const cx = x - d.dx;
    const cy = y - d.dy;
    if (d.moved && board.containsPoint(cx, cy)) {
      const c = board.clampCenter(cx, cy);
      idea.pos = board.toNorm(c.x, c.y);
      store.save();
    } else idea.pos = d.start;
    return render();
  }

  if (cancel || !d.moved) {
    idea.pos = d.start;
    render();
    if (!cancel && clickSelects) selectIdea(d.id);
    return;
  }
  if (target?.type === "fossil") {
    idea.pos = d.start;
    return reject(d.id, "dropped in the fossil bin");
  }
  if (target?.type === "evolve") {
    idea.pos = d.start;
    render();
    return evolve(d.id, target.arg);
  }
  if (target?.type === "card") {
    idea.pos = d.start;
    render();
    return crossover(d.id, target.id);
  }
  if (isFlick(d.samples)) {
    idea.pos = d.start;
    return reject(d.id, "flicked away");
  }
  const cx = x - d.dx;
  const cy = y - d.dy;
  if (!board.containsPoint(cx, cy)) {
    idea.pos = d.start;
    return render();
  }
  // A plain drop just moves the card (to cluster ideas); keep the whole card on the canvas.
  const c = board.clampCenter(cx, cy);
  idea.pos = board.toNorm(c.x, c.y);
  store.save();
  render();
}

// Mouse / touch / pen
$("#board").addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  const card = e.target.closest(".card");
  if (!card) return;
  const voteBtn = e.target.closest("[data-vote]");
  if (voteBtn) {
    vote(card.dataset.id, Number(voteBtn.dataset.vote));
    return;
  }
  e.preventDefault();
  beginDrag(`ptr-${e.pointerId}`, card.dataset.id, e.clientX, e.clientY);
});
window.addEventListener("pointermove", (e) => {
  if (drags.has(`ptr-${e.pointerId}`)) moveDrag(`ptr-${e.pointerId}`, e.clientX, e.clientY);
});
window.addEventListener("pointerup", (e) => endDrag(`ptr-${e.pointerId}`, e.clientX, e.clientY));
window.addEventListener("pointercancel", (e) => endDrag(`ptr-${e.pointerId}`, 0, 0, { cancel: true }));

// ---------- hands ----------

function cursorFor(key) {
  let el = cursors.get(key);
  if (!el) {
    el = document.createElement("div");
    el.className = `hand-cursor ${key.includes("Left") ? "left" : "right"}`;
    el.innerHTML = '<span class="ring"></span><span class="glabel"></span>';
    $("#cursors").appendChild(el);
    cursors.set(key, el);
  }
  return el;
}

const GESTURE_TEXT = { Thumb_Up: "▲ vote", Thumb_Down: "▼ vote", Open_Palm: "open details" };
const hovered = new Map();
const lastHandPos = new Map();
const taps = new Map(); // hand key -> button being pinch-tapped
// A pinch grabs the card under the cursor, or the nearest one within this many pixels.
const GRAB_SLACK_PX = 40;
// Panels float above the canvas: a pinch over one is meant for the panel, not for a card behind it.
const PANEL_SELECTOR = "#detail, .rail, .topbar, .modal, .toasts";
const overPanel = (x, y) => Boolean(document.elementFromPoint(x, y)?.closest(PANEL_SELECTOR));
const cardNear = (x, y) => (overPanel(x, y) ? null : board.cardAt(x, y) || board.nearestCard(x, y, GRAB_SLACK_PX));
const buttonAt = (x, y) => document.elementFromPoint(x, y)?.closest("button:not(:disabled)") || null;

function onHandPointer({ key, x, y, pinching, pinchEvent, gesture, holdProgress }) {
  const el = cursorFor(key);
  el.style.transform = `translate(${x}px, ${y}px)`;
  el.classList.toggle("pinching", pinching);
  el.style.setProperty("--hold", holdProgress);
  el.querySelector(".glabel").textContent = !pinching && GESTURE_TEXT[gesture] ? GESTURE_TEXT[gesture] : "";
  lastHandPos.set(key, { x, y });

  if (pinchEvent === "start") {
    const id = cardNear(x, y);
    if (id) beginDrag(key, id, x, y);
    else {
      // Pinch-tap: a quick pinch and release on a button presses it.
      const btn = buttonAt(x, y);
      if (btn) {
        btn.classList.add("hand-press");
        taps.set(key, { btn, x, y, t: performance.now() });
      }
    }
  } else if (pinchEvent === "end") {
    if (drags.has(key)) endDrag(key, x, y);
    const tap = taps.get(key);
    if (tap) {
      taps.delete(key);
      tap.btn.classList.remove("hand-press");
      const quick = performance.now() - tap.t < 1500 && Math.hypot(x - tap.x, y - tap.y) < 45;
      if (quick && buttonAt(x, y) === tap.btn) tap.btn.click();
    }
  } else if (drags.has(key)) {
    moveDrag(key, x, y);
  }

  const over = drags.has(key) ? null : cardNear(x, y);
  const prev = hovered.get(key);
  if (prev !== over) {
    if (prev) board.cardEls.get(prev)?.classList.remove("hover");
    if (over) board.cardEls.get(over)?.classList.add("hover");
    hovered.set(key, over);
  }
}

function onHandLost(key) {
  const last = lastHandPos.get(key);
  if (drags.has(key)) endDrag(key, last?.x ?? 0, last?.y ?? 0, last ? { placeOnly: true } : { cancel: true });
  lastHandPos.delete(key);
  taps.get(key)?.btn.classList.remove("hand-press");
  taps.delete(key);
  const prev = hovered.get(key);
  if (prev) board.cardEls.get(prev)?.classList.remove("hover");
  hovered.delete(key);
  cursors.get(key)?.remove();
  cursors.delete(key);
}

function onHandGesture({ type, dir, x, y }) {
  if (overPanel(x, y)) return;
  const id = board.cardAt(x, y) || board.nearestCard(x, y, 90);
  if (!id) return;
  if (type === "vote") vote(id, dir);
  else selectIdea(id);
}

// ---------- camera ----------
// With the camera on, its image is the canvas background (body.camera-on). Without it, the canvas is blank.

const CAM_LABEL = { off: "Turn on camera", starting: "Waiting for camera…", loading: "Loading hand tracking…", on: "Turn off camera" };

function onCameraStatus(s) {
  const btn = $("#cam-btn");
  btn.dataset.state = s;
  btn.setAttribute("aria-pressed", String(s === "on" || s === "loading"));
  btn.disabled = s === "starting";
  btn.title = s === "off" ? "Track your hands with the camera" : s === "on" ? "The mouse keeps working without the camera" : "";
  $("#cam-label").textContent = CAM_LABEL[s] || CAM_LABEL.off;
  document.body.classList.toggle("camera-on", s === "loading" || s === "on");
  if (s !== "on") $("#track-chip").hidden = true;
}

// Live tracking speed in the top bar. Under ~15 frames a second gestures feel laggy.
function onTrackingStats({ fps, inferMs, delegate }) {
  const chip = $("#track-chip");
  chip.hidden = !tracker.running;
  const slow = fps < 15;
  chip.dataset.slow = String(slow);
  chip.textContent = `Hands ${fps} fps${delegate === "CPU" ? " · CPU" : ""}`;
  chip.title = `Hand tracking: ${fps} frames a second, ${inferMs} ms per frame on the ${delegate === "CPU" ? "processor (no graphics acceleration)" : "graphics chip"}.${
    slow ? " Slow: close other tabs and apps, use Chrome or Edge with hardware acceleration on, and add light so the camera can keep a fast frame rate." : ""
  }`;
}

const tracker = new HandTracker({
  video: $("#cam-video"),
  canvas: $("#cam-canvas"),
  onPointer: onHandPointer,
  onPointerLost: onHandLost,
  onGesture: onHandGesture,
  onStatus: onCameraStatus,
  onStats: onTrackingStats,
});

async function startCamera() {
  try {
    await tracker.start();
    if (!tracker.running) return;
    store.logEvent("camera", "Hand tracking started");
    toast("Camera on. Pinch a card to pick it up.");
  } catch (err) {
    const next =
      err.code === "denied"
        ? "You have a blank canvas: drag cards with the mouse and use the tools on the left. To use gestures later, allow the camera from the address bar, then press Turn on camera."
        : "You have a blank canvas: drag cards with the mouse and use the tools on the left.";
    toast(`${err.message} ${next}`, { kind: "error", ms: 9000 });
  }
}

function cameraDeclined() {
  toast("Camera off. Brainstorm with the mouse and the tools on the left. You can turn the camera on from the top bar.", { ms: 6500 });
}

$("#cam-btn").addEventListener("click", () => {
  if (!tracker.active) return startCamera();
  tracker.stop();
  store.logEvent("camera", "Hand tracking stopped");
  toast("Camera off. The mouse still works.");
});

// Asked every time the app opens. Resolves true for "Turn on camera", false for "Not now" (or closing it).
let cameraAnswer = null;

function askForCamera() {
  $("#camera-modal").hidden = false;
  $("#cam-yes").focus();
  return new Promise((resolve) => {
    cameraAnswer = resolve;
  });
}

function answerCamera(yes) {
  if (!cameraAnswer) return;
  const resolve = cameraAnswer;
  cameraAnswer = null;
  $("#camera-modal").hidden = true;
  resolve(yes);
}

$("#cam-yes").addEventListener("click", () => answerCamera(true));
$("#cam-no").addEventListener("click", () => answerCamera(false));

// ---------- voice / text input ----------

const ideaInput = $("#idea-input");
$("#idea-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = ideaInput.value;
  ideaInput.value = "";
  addHumanIdea(text);
});

// Voice: talk for as long as you like; recording stops after 10 s without new words, or when the mic
// is pressed again. The AI then reads the whole transcript and carries it out on the canvas.
const SILENCE_MS = 10000;
const micBtn = $("#mic-btn");
const voiceBox = $("#voice-live");
const voiceText = $("#voice-text");
const voiceStatus = $("#voice-status");
let stopListening = null;

function showVoice(text, statusText) {
  voiceBox.hidden = false;
  if (text != null) {
    voiceText.textContent = text || "…";
    voiceText.scrollTop = voiceText.scrollHeight;
  }
  if (statusText != null) voiceStatus.textContent = statusText;
}

function setMicListening(on) {
  micBtn.classList.toggle("listening", on);
  micBtn.setAttribute("aria-pressed", String(on));
  micBtn.title = on ? "Stop and use what was heard" : "Talk: describe ideas or say what to do";
}

if (!speechSupported()) {
  micBtn.disabled = true;
  micBtn.title = "Voice input needs Chrome or Edge";
}

micBtn.addEventListener("click", () => {
  if (stopListening) return stopListening();
  // Only one recognition can run at a time: pause the "close details" listener while dictating.
  if (closeVoice.stop) {
    closeVoice.stop();
    closeVoice.stop = null;
  }
  setMicListening(true);
  showVoice("", "Listening… stops after 10 s of silence, or press the mic again.");
  let closedByVoice = false;
  const finish = () => {
    stopListening = null;
    setMicListening(false);
    syncCloseListener();
  };
  try {
    stopListening = listen({
      silenceMs: SILENCE_MS,
      onUpdate: (t) => {
        // "Close details" acts at once instead of waiting for the AI.
        if (!closedByVoice && CLOSE_DETAILS.test(t)) {
          closedByVoice = true;
          closeDetailsByVoice();
          // If that was all they said, stop listening straight away.
          if (!removeCloseDetails(t)) stopListening?.();
        }
        showVoice(removeCloseDetails(t), null);
      },
      onTick: (left) => {
        if (left <= 5000) showVoice(null, `No words heard: stopping in ${Math.ceil(left / 1000)} s…`);
        else showVoice(null, "Listening… stops after 10 s of silence, or press the mic again.");
      },
      onError: (err) =>
        toast(err === "not-allowed" || err === "service-not-allowed" ? "Microphone permission was denied." : `Voice input stopped (${err}).`, { kind: "error" }),
      onDone: (said) => {
        finish();
        const text = removeCloseDetails(said);
        if (!text) {
          voiceBox.hidden = true;
          if (!closedByVoice) toast("I didn't hear anything. Press the mic and try again.");
          return;
        }
        interpretSpeech(text);
      },
    });
  } catch (err) {
    finish();
    voiceBox.hidden = true;
    toast(`Could not start voice input: ${err.message}`, { kind: "error" });
  }
});

// Sends what was said to the AI with the ideas on the canvas, then carries out the steps it returns:
// new ideas are placed together (next to a related idea when there is one), then the other steps run in order.
async function interpretSpeech(text) {
  const transcript = text.trim().slice(0, MAX_TRANSCRIPT_CHARS);
  showVoice(transcript, "Working out what you meant…");
  store.logEvent("voice", `Said: "${transcript}"`);
  const ideas = state.ideas.map((i) => ({ ref: `#${i.num}`, title: i.title, level: i.level, votes: i.votes.up - i.votes.down }));
  const shown = tips.list.slice(); // the suggestions on screen while they were talking
  const suggestions = shown.map((s) => ({ ref: s.ref, headline: s.headline }));
  const result = await ai("interpret", { transcript, ideas, suggestions }, [], "Understanding");
  voiceBox.hidden = true;
  if (!result) return;
  if (!result.steps.length) {
    toast(result.heard || "I couldn't find an idea or an instruction in that.", { ms: 6500 });
    store.logEvent("voice", `Understood: ${result.heard || "nothing to do"}`);
    return;
  }
  toast(result.heard ? `Got it: ${result.heard}` : `Got it: ${result.steps.length} step(s).`, { ms: 7000 });
  store.logEvent("voice", `Understood: ${result.heard} (${result.steps.length} step${result.steps.length === 1 ? "" : "s"})`);
  await runVoiceSteps(result.steps, transcript, shown);
}

async function runVoiceSteps(steps, transcript, shown = []) {
  const idOf = new Map(state.ideas.map((i) => [`#${i.num}`, i.id]));
  const resolve = (ref) => {
    const id = idOf.get(ref);
    return id && store.getIdea(id) ? id : null;
  };

  // 1. New ideas first, so everything said at once appears together on the canvas.
  const added = [];
  for (const s of steps.filter((x) => x.type === "add")) {
    const nearId = s.near ? resolve(s.near) : added.at(-1);
    const near = nearId ? store.getIdea(nearId)?.pos : null;
    const idea = store.addIdea(s.idea, { origin: "human", humanText: s.quote || transcript, pos: board.placeFor(state.ideas, near) });
    idOf.set(s.key, idea.id);
    added.push(idea.id);
    store.logEvent("human", `Voice idea: "${s.quote || transcript}" → "${idea.title}" (L${idea.level})`, idea.id);
  }
  if (added.length) {
    render();
    added.forEach((id) => board.flash(id));
  }

  // 2. Then the other steps, one at a time, in the order they were asked for.
  for (const s of steps) {
    if (s.type === "add") continue;
    const id = resolve(s.ref);
    if (s.type === "evolve" && id) await evolve(id, s.dir);
    else if (s.type === "breed" && resolve(s.a) && resolve(s.b)) await crossover(resolve(s.a), resolve(s.b));
    else if (s.type === "vote" && id) vote(id, s.dir);
    else if (s.type === "test" && id) await envtest(id, s.company);
    else if (s.type === "refine" && id) {
      if (s.protect) store.getIdea(id).lockedGene = s.protect;
      await refine(id);
    } else if (s.type === "prototype" && id) await prototype(id);
    else if (s.type === "reject" && id) reject(id, s.reason);
    else if (s.type === "close_details") selectIdea(null);
    else if (s.type === "apply_suggestion") {
      const i = tips.list.indexOf(shown[s.n - 1]);
      if (i >= 0) applySuggestion(i);
      else toast(`Suggestion ${s.n} is no longer on the list.`);
    }
  }
}

// ---------- panels, header buttons ----------

$("#detail").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || !selectedId) return;
  const id = selectedId;
  if (b.dataset.lock) {
    const idea = store.getIdea(id);
    idea.lockedGene = idea.lockedGene === b.dataset.lock ? null : b.dataset.lock;
    store.save();
    store.logEvent("lock", idea.lockedGene ? `Protected ${geneLabel(idea.lockedGene)} on "${idea.title}"` : `Unprotected genes on "${idea.title}"`, id);
    return render();
  }
  if (b.dataset.test) return envtest(id, b.dataset.test);
  const act = b.dataset.act;
  if (act === "close") selectIdea(null);
  else if (act === "refine") refine(id);
  else if (act === "bolder") evolve(id, "up");
  else if (act === "tamer") evolve(id, "down");
  else if (act === "sideways") evolve(id, "side");
  else if (act === "prototype") prototype(id);
  else if (act === "reject") reject(id, "rejected from the detail panel");
  else if (act === "up") vote(id, 1);
  else if (act === "down") vote(id, -1);
});

$("#seed-btn").addEventListener("click", seedIdeas);
$("#brief-btn").addEventListener("click", () => {
  const f = $("#brief-form");
  f.customer.value = state.brief.customer;
  f.moment.value = state.brief.moment;
  f.frustration.value = state.brief.frustration;
  openModal("#brief-modal");
});
$("#brief-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  state.brief = { customer: f.customer.value.trim(), moment: f.moment.value.trim(), frustration: f.frustration.value.trim() };
  store.save();
  store.logEvent("brief", `Brief: ${state.brief.customer} | ${state.brief.moment} | ${state.brief.frustration}`);
  closeModals();
  renderBrief();
  toast("Brief saved. New AI calls will use it.");
});

$("#access-form").addEventListener("submit", (e) => {
  e.preventDefault();
  setAccessCode(e.target.code.value.trim());
  closeModals();
  toast("Access code saved. Try the action again.");
});

$("#help-btn").addEventListener("click", () => openModal("#help-modal"));
$("#fossil-btn").addEventListener("click", () => {
  const list = $("#fossil-list");
  list.innerHTML = state.fossils.length
    ? state.fossils
        .slice()
        .reverse()
        .map((f) => `<li><div><b>${esc(f.title)}</b> <span class="muted">L${f.level} · ${esc(f.rejectReason || "")}</span></div><button data-restore="${f.id}">Restore</button></li>`)
        .join("")
    : '<li class="muted">Nothing rejected yet.</li>';
  openModal("#fossil-modal");
});
$("#fossil-list").addEventListener("click", (e) => {
  const id = e.target.closest("[data-restore]")?.dataset.restore;
  if (!id) return;
  const idea = store.restoreIdea(id);
  if (idea) {
    const at = board.toClient(idea.pos);
    if (!board.containsPoint(at.x, at.y)) idea.pos = board.placeFor(state.ideas, null, idea.id);
    store.logEvent("restore", `Restored "${idea.title}"`, id);
  }
  closeModals();
  render();
});

function download(name, data, type) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Local date and time for file names, e.g. 202612021430.
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`;
}

$("#export-pdf").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = "Preparing PDF…";
  try {
    const blob = await exportPdf(state, { mode: status.mode, model: status.model });
    download(`petri-brainstorm-${stamp()}.pdf`, blob);
    store.logEvent("export", "Exported the brainstorm as PDF");
  } catch (err) {
    toast(err.message || "Could not make the PDF.", { kind: "error", ms: 6500 });
  } finally {
    btn.disabled = false;
    btn.textContent = "Export PDF";
  }
});
$("#export-json").addEventListener("click", () => download(`petri-session-${stamp()}.json`, store.exportJson({ mode: status.mode, model: status.model }), "application/json"));
$("#reset-btn").addEventListener("click", () => openModal("#reset-modal"));
$("#reset-confirm").addEventListener("click", () => {
  store.resetSession();
  selectedId = null;
  closeModals();
  render();
  renderBrief();
  toast("New session started.");
});

for (const m of document.querySelectorAll(".modal")) {
  m.addEventListener("click", (e) => {
    if (e.target === m || e.target.closest("[data-close]")) closeModals();
  });
}
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    const modalOpen = [...document.querySelectorAll(".modal")].some((m) => !m.hidden);
    closeModals();
    if (selectedId && !modalOpen) selectIdea(null);
  }
});

function renderBrief() {
  $("#brief-summary").textContent = `${state.brief.customer} · ${state.brief.frustration}`;
}

// ---------- AI suggestions (left panel) ----------
// A few seconds after the ideas on the canvas change, the AI suggests specific improvements to them.
// Each suggestion already contains the improved idea, so Apply is instant. Empty canvas: empty list.

const SUGGEST_DELAY_MS = 4000;
const tips = { list: [], key: "", loading: false, timer: null, error: "" };

// What the suggestions depend on: which ideas exist and their content (not votes or positions).
const canvasKey = () => JSON.stringify(state.ideas.map((i) => [i.id, i.title, i.level, i.lockedGene, i.genes]));
const ideaSig = (i) => JSON.stringify([i.title, i.level, i.genes]);

function scheduleSuggestions() {
  if (!state.ideas.length) {
    clearTimeout(tips.timer);
    if (tips.list.length || tips.key || tips.loading || tips.error) {
      Object.assign(tips, { list: [], key: "", loading: false, error: "" });
      renderSuggestions();
    }
    return;
  }
  if (canvasKey() === tips.key) return;
  clearTimeout(tips.timer);
  tips.timer = setTimeout(refreshSuggestions, SUGGEST_DELAY_MS);
}

async function refreshSuggestions() {
  clearTimeout(tips.timer);
  if (!state.ideas.length) return scheduleSuggestions();
  // Wait for other AI tasks and for the server status, so suggestions see the finished canvas.
  if (inflight > 0 || status.mode === "unknown") {
    tips.timer = setTimeout(refreshSuggestions, 2500);
    return;
  }
  const key = canvasKey();
  const chosen = [...state.ideas]
    .sort((a, b) => b.votes.up - b.votes.down - (a.votes.up - a.votes.down) || b.num - a.num)
    .slice(0, SUGGEST_MAX_IDEAS);
  const basis = new Map(chosen.map((i) => [`#${i.num}`, { id: i.id, sig: ideaSig(i) }]));
  tips.loading = true;
  tips.error = "";
  renderSuggestions();
  try {
    const ideas = chosen.map((i) => ({ ref: `#${i.num}`, votes: i.votes.up - i.votes.down, ...store.ideaPayload(i) }));
    const res = await callPetri("suggest", { brief: state.brief, ideas });
    if (canvasKey() !== key) return; // the canvas changed while we waited: a new request is scheduled
    tips.list = res.result.suggestions.map((s) => ({ ...s, ...basis.get(s.ref) })).filter((s) => s.id);
    tips.key = key;
    store.logEvent("suggest", `AI suggested ${tips.list.length} improvement(s): ${tips.list.map((s) => `${s.ref} ${s.headline}`).join("; ") || "none"}`);
  } catch (err) {
    tips.error = err.code === "ACCESS" ? "Enter the class access code to get suggestions." : "Couldn't get suggestions. Press ↻ to try again.";
    tips.key = key;
  } finally {
    tips.loading = false;
    renderSuggestions();
    scheduleSuggestions();
  }
}

function renderSuggestions() {
  const list = $("#suggestions");
  const empty = !state.ideas.length;
  $("#suggest-refresh").hidden = empty || tips.loading;
  $("#suggest-note").textContent = empty ? "" : tips.loading ? "thinking…" : "";
  if (empty) {
    list.innerHTML = "";
    return;
  }
  if (tips.error) {
    list.innerHTML = `<li class="suggest-msg muted small">${esc(tips.error)}</li>`;
    return;
  }
  if (!tips.list.length) {
    list.innerHTML = tips.loading || !tips.key ? "" : '<li class="suggest-msg muted small">No improvements to suggest right now.</li>';
    return;
  }
  list.innerHTML = tips.list
    .map(
      (s, n) => `<li class="suggestion${tips.loading ? " stale" : ""}">
        <div class="suggest-top">
          <span class="suggest-n">${n + 1}</span><b class="num">${esc(s.ref)}</b><b class="suggest-headline">${esc(s.headline)}</b>
          <button class="primary suggest-apply" data-apply="${n}" ${pending.has(s.id) ? "disabled" : ""} title="Apply this change to ${esc(s.ref)}">Apply</button>
        </div>
        <p class="suggest-text">${esc(s.suggestion)}</p>
        ${s.why ? `<p class="suggest-why muted">${esc(s.why)}</p>` : ""}
      </li>`,
    )
    .join("");
}

function applySuggestion(n) {
  const s = tips.list[n];
  if (!s) return;
  const idea = store.getIdea(s.id);
  if (!idea || ideaSig(idea) !== s.sig) {
    toast("That idea has changed since this suggestion. Getting fresh suggestions…");
    refreshSuggestions();
    return;
  }
  if (pending.has(idea.id)) return;
  const oldTitle = idea.title;
  store.evolveIdea(idea, s.idea, `AI suggestion: ${s.headline}`);
  store.logEvent("improve", `Applied AI suggestion to "${oldTitle}" (${s.ref}): ${s.headline} → "${idea.title}"`, idea.id);
  tips.list = tips.list.filter((x) => x !== s);
  renderSuggestions();
  render();
  board.flash(idea.id);
  toast(`Applied: ${s.headline}`);
}

$("#suggestions").addEventListener("click", (e) => {
  const b = e.target.closest("[data-apply]");
  if (b) applySuggestion(Number(b.dataset.apply));
});
$("#suggest-refresh").addEventListener("click", () => {
  tips.key = "";
  refreshSuggestions();
});

function renderLevelScale() {
  const n = DOMAIN.levels.length;
  $("#level-scale").innerHTML = `
    <div class="scale-bar">${DOMAIN.levels.map((l, i) => `<span style="--lvl: var(--l${i + 1})" title="L${i + 1}: ${esc(l.label)}">L${i + 1}</span>`).join("")}</div>
    <div class="scale-ends muted"><span>${esc(DOMAIN.levels[0].label)}</span><span>${esc(DOMAIN.levels[n - 1].label)}</span></div>`;
}

let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    board.resize();
    render();
  }, 80);
});

// ---------- start ----------

$("#domain-name").textContent = DOMAIN.name;
renderLevelScale();
renderBrief();
board.resize();
render();
renderStatus();
loadStatus().then(renderStatus);

function showHelpOnce() {
  try {
    if (!localStorage.getItem("petri-help-seen")) {
      openModal("#help-modal");
      localStorage.setItem("petri-help-seen", "1");
    }
  } catch {
    /* storage unavailable */
  }
}

// Every time the app opens: ask for the camera first, then (first visit only) show the gesture guide.
askForCamera().then(async (yes) => {
  if (yes) await startCamera();
  else cameraDeclined();
  showHelpOnce();
});

// Exposed for the in-browser tests and for debugging in the console.
window.petri = {
  state,
  board,
  tracker,
  render,
  actions: { seedIdeas, addHumanIdea, evolve, mutate, crossover, refine, envtest, prototype, reject, vote, interpretSpeech },
  drag: { beginDrag, moveDrag, endDrag },
  camera: { askForCamera, answerCamera, startCamera },
  suggestions: { tips, refreshSuggestions, applySuggestion },
};
