// The canvas: a blank area (or the live camera image) with the idea cards on it. A card's position
// carries no meaning, so people can cluster ideas freely; its level (L1-L5) is shown on the card.
// All hit-testing uses viewport (client) coordinates, shared by the mouse and hand cursors.

import { DOMAIN } from "./domain.js";

const ORIGIN_LABEL = { "ai-seed": "AI idea", human: "Human", crossover: "Child" };

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

const LOCK_ICON =
  '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M5 7V5a3 3 0 1 1 6 0v2h.5A1.5 1.5 0 0 1 13 8.5v5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 13.5v-5A1.5 1.5 0 0 1 4.5 7H5Zm1.5 0h3V5a1.5 1.5 0 0 0-3 0v2Z"/></svg>';

export class Board {
  constructor(el) {
    this.el = el;
    this.layer = el.querySelector(".cards");
    this.hint = el.querySelector(".drop-hint");
    this.cardEls = new Map();
    this.resize();
  }

  resize() {
    const r = this.el.getBoundingClientRect();
    this.rect = r;
    this.cx = r.left + r.width / 2;
    this.cy = r.top + r.height / 2;
    // Positions are stored relative to the centre and half-size, so cards keep their layout when the window resizes.
    this.Rx = Math.max(110, r.width / 2 - 12);
    this.Ry = Math.max(110, r.height / 2 - 12);
    this.cardW = Math.round(Math.min(190, Math.max(132, Math.min(r.width, r.height) * 0.24)));
    this.el.style.setProperty("--card-w", `${this.cardW}px`);
  }

  get cardH() {
    const first = this.cardEls.values().next().value;
    return first?.offsetHeight || 78;
  }

  toClient(pos) {
    return { x: this.cx + pos.nx * this.Rx, y: this.cy + pos.ny * this.Ry };
  }

  toNorm(x, y) {
    return { nx: (x - this.cx) / this.Rx, ny: (y - this.cy) / this.Ry };
  }

  containsPoint(x, y) {
    const r = this.rect;
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  // Keeps a card centre far enough from the edges that the whole card stays on the canvas.
  clampCenter(x, y) {
    const r = this.rect;
    const hw = this.cardW / 2 + 6;
    const hh = this.cardH / 2 + 6;
    const fit = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
    return { x: fit(x, r.left + hw, r.right - hw), y: fit(y, r.top + hh, r.bottom - hh - 22) };
  }

  // Finds a free spot for a new card, spiralling out from `near` (default: the centre).
  // If the canvas is full, returns the least-crowded spot.
  placeFor(ideas, near = null, excludeId = null) {
    const W = this.cardW + 14;
    const H = this.cardH + 14;
    const others = ideas.filter((o) => o.pos && o.id !== excludeId).map((o) => this.toClient(o.pos));
    const c = near ? this.toClient(near) : { x: this.cx, y: this.cy };
    const step = Math.min(W, H) * 0.55;
    let best = null;
    let bestScore = -1;
    for (let ring = 0; ring < 16; ring++) {
      const steps = ring === 0 ? 1 : 6 + ring * 3;
      for (let i = 0; i < steps; i++) {
        const a = ring * 0.9 + (i / steps) * Math.PI * 2;
        // Wider than tall, like the cards and the screen.
        const p = this.clampCenter(c.x + ring * step * 1.5 * Math.cos(a), c.y + ring * step * Math.sin(a));
        let score = Infinity;
        for (const q of others) score = Math.min(score, Math.max(Math.abs(p.x - q.x) / W, Math.abs(p.y - q.y) / H));
        if (score >= 1) return this.toNorm(p.x, p.y);
        if (score > bestScore) {
          bestScore = score;
          best = p;
        }
      }
    }
    return this.toNorm(best.x, best.y);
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
      const sig = JSON.stringify([idea.num, idea.title, idea.level, idea.votes, idea.lockedGene, idea.tests.length, idea.origin, idea.borrowedFrom, idea.prototype ? 1 : 0, pend]);
      if (el.dataset.sig !== sig) {
        el.dataset.sig = sig;
        el.innerHTML = `
          <div class="card-top">
            <span class="num" title="Idea number: say &quot;number ${idea.num}&quot; to refer to it">#${idea.num}</span>
            <span class="lvl" title="Level ${idea.level}: ${esc(DOMAIN.levels[idea.level - 1].label)}">L${idea.level}</span>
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

  // The pill at the top of the canvas that says what dropping the card will do.
  showHint(text = "") {
    if (!this.hint) return;
    this.hint.textContent = text;
    this.hint.hidden = !text;
  }
}
