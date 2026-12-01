// The petri dish: 5 rings (centre = conventional, edge = extreme) and the idea cards on it.
// All hit-testing uses viewport (client) coordinates, shared by the mouse and hand cursors.

import { DOMAIN } from "./domain.js";
import { RING_EDGES, levelFromRadius, ringBand, ringMidRadius } from "./gestures.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const ORIGIN_LABEL = { "ai-seed": "AI seed", human: "Human", crossover: "Child" };

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

const LOCK_ICON =
  '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M5 7V5a3 3 0 1 1 6 0v2h.5A1.5 1.5 0 0 1 13 8.5v5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 13.5v-5A1.5 1.5 0 0 1 4.5 7H5Zm1.5 0h3V5a1.5 1.5 0 0 0-3 0v2Z"/></svg>';

export class Board {
  constructor(el) {
    this.el = el;
    this.svg = el.querySelector("svg.rings");
    this.layer = el.querySelector(".cards");
    this.hint = el.querySelector(".ring-hint");
    this.cardEls = new Map();
    this.activeRing = null;
    this.resize();
  }

  resize() {
    const r = this.el.getBoundingClientRect();
    this.rect = r;
    this.cx = r.left + r.width / 2;
    this.cy = r.top + r.height / 2;
    // Oval rings fill the board, so wide screens give ideas more room.
    this.Rx = Math.max(110, r.width / 2 - 12);
    this.Ry = Math.max(110, r.height / 2 - 12);
    this.cardW = Math.round(Math.min(190, Math.max(132, Math.min(r.width, r.height) * 0.24)));
    this.el.style.setProperty("--card-w", `${this.cardW}px`);
    this.drawRings();
  }

  get cardH() {
    const first = this.cardEls.values().next().value;
    return first?.offsetHeight || 78;
  }

  drawRings() {
    const { width, height } = this.rect;
    const ox = width / 2;
    const oy = height / 2;
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.svg.replaceChildren();
    for (let lvl = 5; lvl >= 1; lvl--) {
      const e = document.createElementNS(SVG_NS, "ellipse");
      e.setAttribute("cx", ox);
      e.setAttribute("cy", oy);
      e.setAttribute("rx", this.Rx * RING_EDGES[lvl - 1]);
      e.setAttribute("ry", this.Ry * RING_EDGES[lvl - 1]);
      e.setAttribute("class", `ring ring-${lvl}`);
      e.dataset.level = lvl;
      this.svg.appendChild(e);
    }
    for (let lvl = 1; lvl <= 5; lvl++) {
      const [inner, outer] = ringBand(lvl);
      const t = document.createElementNS(SVG_NS, "text");
      t.setAttribute("x", ox);
      t.setAttribute("y", lvl === 1 ? oy - this.Ry * outer + 16 : oy - this.Ry * (inner + outer) / 2 + 4);
      t.setAttribute("class", "ring-label");
      t.textContent = `${lvl} · ${DOMAIN.levels[lvl - 1].label}`;
      this.svg.appendChild(t);
    }
    if (this.activeRing) this.showRing(this.activeRing);
  }

  toClient(pos) {
    return { x: this.cx + pos.nx * this.Rx, y: this.cy + pos.ny * this.Ry };
  }

  toNorm(x, y) {
    return { nx: (x - this.cx) / this.Rx, ny: (y - this.cy) / this.Ry };
  }

  levelAt(x, y) {
    const { nx, ny } = this.toNorm(x, y);
    return levelFromRadius(Math.hypot(nx, ny));
  }

  angleOf(pos) {
    return Math.atan2(pos.ny, pos.nx);
  }

  containsPoint(x, y) {
    const r = this.rect;
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  // Finds a spot inside a level's ring where the card does not overlap others, near an optional angle.
  // If the ring is full, returns the least-crowded spot.
  placeFor(level, ideas, angleHint) {
    const [inner, outer] = ringBand(level);
    const W = this.cardW + 10;
    const H = this.cardH + 10;
    const others = ideas.filter((o) => o.pos).map((o) => this.toClient(o.pos));
    const radii = level === 1 ? [0, 0.12, 0.2, 0.26] : [ringMidRadius(level), inner + (outer - inner) * 0.3, inner + (outer - inner) * 0.7];
    const start = angleHint ?? Math.random() * Math.PI * 2;
    let best = null;
    let bestScore = -1;
    for (const rr of radii) {
      for (let i = 0; i < 26; i++) {
        const a = start + Math.ceil(i / 2) * 0.25 * (i % 2 ? 1 : -1);
        const pos = { nx: rr * Math.cos(a), ny: rr * Math.sin(a) };
        const p = this.toClient(pos);
        let score = Infinity;
        for (const q of others) score = Math.min(score, Math.max(Math.abs(p.x - q.x) / W, Math.abs(p.y - q.y) / H));
        if (score >= 1) return pos;
        if (score > bestScore) {
          bestScore = score;
          best = pos;
        }
        if (rr === 0) break;
      }
    }
    return best;
  }

  render(ideas, { selectedId, pending, dragging }) {
    const alive = new Set();
    for (const idea of ideas) {
      alive.add(idea.id);
      let el = this.cardEls.get(idea.id);
      const isNew = !el;
      if (isNew) {
        // "entering" disables transitions, so the card appears in place instead of sliding in from the corner.
        el = document.createElement("div");
        el.className = "card entering";
        el.dataset.id = idea.id;
        this.layer.appendChild(el);
        this.cardEls.set(idea.id, el);
      }
      const pend = pending.get(idea.id);
      const sig = JSON.stringify([idea.title, idea.level, idea.votes, idea.lockedGene, idea.tests.length, idea.origin, idea.borrowedFrom, idea.prototype ? 1 : 0, pend]);
      if (el.dataset.sig !== sig) {
        el.dataset.sig = sig;
        el.innerHTML = `
          <div class="card-top">
            <span class="lvl">L${idea.level}</span>
            <span class="origin">${esc(ORIGIN_LABEL[idea.origin] || idea.origin)}</span>
            ${idea.lockedGene ? `<span class="lock" title="Protected gene">${LOCK_ICON}</span>` : ""}
            ${idea.borrowedFrom ? `<span class="borrowed" title="Gene borrowed from ${esc(idea.borrowedFrom)}">↗ ${esc(idea.borrowedFrom)}</span>` : ""}
          </div>
          <div class="title">${esc(idea.title)}</div>
          <div class="card-foot">
            <button class="vote up" data-vote="1" aria-label="Vote up">▲ <b>${idea.votes.up}</b></button>
            <button class="vote down" data-vote="-1" aria-label="Vote down">▼ <b>${idea.votes.down}</b></button>
            ${idea.tests.length ? `<span class="tag">Tested ×${idea.tests.length}</span>` : ""}
            ${idea.prototype ? '<span class="tag">Prototype</span>' : ""}
          </div>
          ${pend ? `<div class="pending"><span class="spinner"></span>${esc(pend)}</div>` : ""}`;
      }
      el.title = idea.pitch || idea.title;
      el.classList.toggle("selected", idea.id === selectedId);
      el.classList.toggle("busy", Boolean(pend));
      el.style.setProperty("--lvl", `var(--l${idea.level})`);
      if (!dragging.has(idea.id)) this.placeEl(el, this.toClient(idea.pos));
      if (isNew) {
        void el.offsetWidth;
        requestAnimationFrame(() => el.classList.remove("entering"));
      }
    }
    for (const [id, el] of this.cardEls) {
      if (!alive.has(id)) {
        el.remove();
        this.cardEls.delete(id);
      }
    }
  }

  placeEl(el, p) {
    const x = p.x - this.rect.left - el.offsetWidth / 2;
    const y = p.y - this.rect.top - el.offsetHeight / 2;
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  moveCard(id, x, y) {
    const el = this.cardEls.get(id);
    if (el) this.placeEl(el, { x, y });
  }

  // Where the card is actually drawn right now (may differ from its stored position mid-animation).
  cardCenter(id) {
    const el = this.cardEls.get(id);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  setDragging(id, on) {
    this.cardEls.get(id)?.classList.toggle("dragging", on);
  }

  cardAt(x, y, excludeId = null) {
    const els = [...this.cardEls.entries()].reverse();
    for (const [id, el] of els) {
      if (id === excludeId) continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return id;
    }
    return null;
  }

  nearestCard(x, y, maxDist = 140) {
    let best = null;
    let bestD = maxDist;
    for (const [id, el] of this.cardEls) {
      const r = el.getBoundingClientRect();
      const dx = Math.max(r.left - x, 0, x - r.right);
      const dy = Math.max(r.top - y, 0, y - r.bottom);
      const d = Math.hypot(dx, dy);
      if (d < bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  }

  markTarget(id, on) {
    this.cardEls.get(id)?.classList.toggle("target", on);
  }

  flash(id, cls = "flash") {
    const el = this.cardEls.get(id);
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  showRing(level, text = "") {
    this.activeRing = level;
    for (const c of this.svg.querySelectorAll(".ring")) c.classList.toggle("active", Number(c.dataset.level) === level);
    if (this.hint) {
      this.hint.textContent = text;
      this.hint.hidden = !text;
    }
  }

  clearRing() {
    this.showRing(null, "");
  }
}
