// Pure gesture maths: no DOM, no camera. Unit-tested in tests/index.html.

// MediaPipe hand landmark indices used here.
export const LM = { WRIST: 0, THUMB_TIP: 4, INDEX_TIP: 8, MIDDLE_MCP: 9 };

export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Thumb-to-index distance relative to palm size, so it works at any distance from the camera.
// Roughly 0.1-0.3 when pinched and 0.8+ with the hand open.
export function pinchRatio(lm) {
  const palm = dist(lm[LM.WRIST], lm[LM.MIDDLE_MCP]) || 1e-6;
  return dist(lm[LM.THUMB_TIP], lm[LM.INDEX_TIP]) / palm;
}

// Cursor point: midway between thumb and index tips, so it barely moves when a pinch closes.
export function pinchPoint(lm) {
  return {
    x: (lm[LM.THUMB_TIP].x + lm[LM.INDEX_TIP].x) / 2,
    y: (lm[LM.THUMB_TIP].y + lm[LM.INDEX_TIP].y) / 2,
  };
}

// Pinch on/off with hysteresis so the grab does not flicker at the threshold.
// A pinch starts after `startFrames` closed frames in a row and ends after `endFrames` open frames in a row,
// so one noisy frame during a fast move does not drop the card.
export class PinchState {
  constructor(on = 0.38, off = 0.55, { startFrames = 2, endFrames = 3 } = {}) {
    this.on = on;
    this.off = off;
    this.startFrames = startFrames;
    this.endFrames = endFrames;
    this.active = false;
    this.streak = 0;
  }
  update(ratio) {
    const flipping = this.active ? ratio > this.off : ratio < this.on;
    this.streak = flipping ? this.streak + 1 : 0;
    if (!this.active && this.streak >= this.startFrames) {
      this.active = true;
      this.streak = 0;
      return "start";
    }
    if (this.active && this.streak >= this.endFrames) {
      this.active = false;
      this.streak = 0;
      return "end";
    }
    return null;
  }
  reset() {
    this.active = false;
    this.streak = 0;
  }
}

// One Euro filter: smooths jitter when the hand is still, stays responsive when it moves.
class LowPass {
  constructor() {
    this.y = null;
  }
  filter(x, a) {
    this.y = this.y == null ? x : a * x + (1 - a) * this.y;
    return this.y;
  }
}

function alpha(cutoff, dt) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

export class OneEuro {
  constructor({ minCutoff = 1.0, beta = 0.007, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }
  reset() {
    this.x = new LowPass();
    this.dx = new LowPass();
    this.tPrev = null;
    this.xPrev = null;
  }
  filter(x, tMs) {
    if (this.tPrev == null) {
      this.tPrev = tMs;
      this.xPrev = x;
      this.dx.filter(0, 1);
      return this.x.filter(x, 1);
    }
    const dt = Math.max(1e-3, (tMs - this.tPrev) / 1000);
    this.tPrev = tMs;
    const dxRaw = (x - this.xPrev) / dt;
    const edx = this.dx.filter(dxRaw, alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const y = this.x.filter(x, alpha(cutoff, dt));
    this.xPrev = y;
    return y;
  }
}

// Settings for the hand cursor (pixels). Lighter smoothing than the One Euro defaults so the cursor
// keeps up with the hand: a faster speed estimate (dCutoff) and more speed-adaptive cutoff (beta).
export const CURSOR_FILTER = { minCutoff: 2.0, beta: 0.04, dCutoff: 2.0 };

export class PointFilter {
  constructor(opts) {
    this.fx = new OneEuro(opts);
    this.fy = new OneEuro(opts);
  }
  filter(p, tMs) {
    return { x: this.fx.filter(p.x, tMs), y: this.fy.filter(p.y, tMs) };
  }
  reset() {
    this.fx.reset();
    this.fy.reset();
  }
}

// Where the camera image is drawn: it covers the whole viewport (no distortion), zoomed in a little so
// the frame edges, which hands rarely reach comfortably, fall off-screen. anchorY < 0.5 crops more from
// the bottom of the frame (desk, torso) than from the top.
export function coverLayout(videoW, videoH, viewW, viewH, { zoom = 1.25, anchorY = 0.4 } = {}) {
  const s = Math.max(viewW / videoW, viewH / videoH) * zoom;
  const width = videoW * s;
  const height = videoH * s;
  return { left: (viewW - width) / 2, top: (viewH - height) * anchorY, width, height, viewW, viewH };
}

// Map normalised camera coordinates (0-1) to viewport pixels using the same layout as the video,
// so the hand cursor sits on the fingertip you see on screen. The image is mirrored, so moving your
// hand right moves the cursor right. clamp keeps the cursor inside the viewport.
export function videoToScreen(nx, ny, layout, { mirror = true, clamp = true } = {}) {
  const x = layout.left + (mirror ? 1 - nx : nx) * layout.width;
  const y = layout.top + ny * layout.height;
  if (!clamp) return { x, y };
  return { x: Math.min(layout.viewW, Math.max(0, x)), y: Math.min(layout.viewH, Math.max(0, y)) };
}

// Velocity of the last `windowMs` of a drag, in px/s. samples: [{t, x, y}] in time order.
export function releaseVelocity(samples, windowMs = 100) {
  if (!samples || samples.length < 2) return { vx: 0, vy: 0, speed: 0, distance: 0 };
  const last = samples[samples.length - 1];
  let first = samples[0];
  for (let i = samples.length - 1; i >= 0; i--) {
    if (last.t - samples[i].t >= windowMs) {
      first = samples[i];
      break;
    }
    first = samples[i];
  }
  const dt = Math.max(1, last.t - first.t) / 1000;
  const vx = (last.x - first.x) / dt;
  const vy = (last.y - first.y) / dt;
  return { vx, vy, speed: Math.hypot(vx, vy), distance: Math.hypot(last.x - first.x, last.y - first.y) };
}

// A flick is a release while still moving fast. Placing a card (move, slow down, release) is not.
export function isFlick(samples, { speed = 2000, minDistance = 80, windowMs = 100 } = {}) {
  const v = releaseVelocity(samples, windowMs);
  return v.speed >= speed && v.distance >= minDistance;
}

// Fires once when the same label is held for `holdMs`. The same label must then wait
// `cooldownMs` before it can fire again (stops accidental double votes); other labels are not blocked.
// The gesture classifier often drops to "None" for a frame or two while a hand is held still;
// gaps shorter than `graceMs` do not restart the hold.
export class HoldDetector {
  constructor(holdMs = 500, cooldownMs = 1500, graceMs = 250) {
    this.holdMs = holdMs;
    this.cooldownMs = cooldownMs;
    this.graceMs = graceMs;
    this.label = null;
    this.since = 0;
    this.lastSeen = -Infinity;
    this.fired = false;
    this.lastFired = { label: null, at: -Infinity };
  }
  update(label, t) {
    if (label && label === this.label) {
      this.lastSeen = t;
      if (this.fired) return null;
      const coolingDown = this.lastFired.label === label && t - this.lastFired.at < this.cooldownMs;
      if (t - this.since >= this.holdMs && !coolingDown) {
        this.fired = true;
        this.lastFired = { label, at: t };
        return label;
      }
      return null;
    }
    if (!label && this.label && t - this.lastSeen <= this.graceMs) return null; // brief dropout
    this.label = label;
    this.since = t;
    this.lastSeen = t;
    this.fired = false;
    return null;
  }
  reset() {
    this.label = null;
    this.fired = false;
    this.lastSeen = -Infinity;
  }
}

// Target level for the Bolder / Tamer / Sideways tools. Returns null when the idea is already at the limit.
export function evolveTarget(level, dir) {
  if (dir === "side") return level;
  const next = level + (dir === "up" ? 1 : -1);
  return next < 1 || next > 5 ? null : next;
}
