// Webcam hand tracking with MediaPipe Gesture Recognizer, running entirely in the browser.
// The camera image fills the screen behind the canvas. No video leaves the laptop.
// Emits pointer updates (one per hand) and held gestures.

import { CURSOR_FILTER, HoldDetector, PinchState, PointFilter, coverLayout, pinchPoint, pinchRatio, videoToScreen } from "./gestures.js";

const VERSION = "0.10.14";
const TASKS_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/vision_bundle.mjs`;
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";

const HELD_GESTURES = ["Thumb_Up", "Thumb_Down", "Open_Palm"];
const GESTURE_MIN_SCORE = 0.55;
// How long a hand can vanish before it counts as gone. Longer while pinching, because fast moves
// blur the image and tracking often blinks out for a few frames mid-drag.
const LOST_AFTER_MS = 300;
const LOST_WHILE_PINCHING_MS = 800;
// One hand: with two, MediaPipe re-runs its (slow) whole-frame palm search on every frame
// until it finds a second hand, which is what made tracking lag with one hand up.
const NUM_HANDS = 1;

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

function cameraError(err) {
  const name = err?.name;
  let message = "Could not start the camera.";
  let code = "failed";
  if (name === "NotAllowedError" || name === "SecurityError") {
    message = "Camera access was denied.";
    code = "denied";
  } else if (name === "NotFoundError" || name === "OverconstrainedError") {
    message = "No camera was found.";
    code = "missing";
  } else if (name === "NotReadableError") {
    message = "The camera is being used by another app.";
    code = "busy";
  }
  const e = new Error(message, { cause: err });
  e.code = code;
  return e;
}

export class HandTracker {
  constructor({ video, canvas, onPointer, onPointerLost, onGesture, onStatus, onStats }) {
    Object.assign(this, { video, canvas, onPointer, onPointerLost, onGesture, onStatus, onStats });
    this.hands = new Map();
    this.running = false;
    this.starting = false;
    this.recognizer = null;
    this.delegate = null;
    this.stream = null;
    this.layout = null;
    this.lastVideoTime = -1;
    this.frames = 0;
    this.inferMs = 0;
    this.statsAt = 0;
    this.loop = this.loop.bind(this);
    this.updateLayout = this.updateLayout.bind(this);
    video.addEventListener("loadedmetadata", this.updateLayout);
    video.addEventListener("resize", this.updateLayout);
    window.addEventListener("resize", this.updateLayout);
  }

  get active() {
    return Boolean(this.stream);
  }

  async createRecognizer() {
    const vision = await import(TASKS_URL);
    const fileset = await vision.FilesetResolver.forVisionTasks(WASM_URL);
    const make = (delegate) =>
      vision.GestureRecognizer.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: "VIDEO",
        numHands: NUM_HANDS,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      const r = await make("GPU");
      this.delegate = "GPU";
      return r;
    } catch {
      const r = await make("CPU");
      this.delegate = "CPU";
      return r;
    }
  }

  // Asks for the camera first, so the browser's permission prompt appears straight away,
  // then shows the video while the hand model downloads.
  async start() {
    if (this.running || this.starting) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      const e = new Error("This browser can't use the camera here. Use Chrome or Edge on an https:// or localhost address.");
      e.code = "unsupported";
      throw e;
    }
    this.starting = true;
    try {
      this.onStatus?.("starting");
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: "user" },
          audio: false,
        });
      } catch (err) {
        this.onStatus?.("off");
        throw cameraError(err);
      }
      this.video.srcObject = this.stream;
      try {
        await this.video.play();
      } catch {
        /* muted inline video normally plays; the frames still arrive if it does not */
      }
      this.updateLayout();
      this.onStatus?.("loading");
      try {
        if (!this.recognizer) this.recognizer = await this.createRecognizer();
      } catch (err) {
        this.stop();
        const e = new Error("Could not load the hand-tracking model. Check your internet connection.", { cause: err });
        e.code = "model";
        throw e;
      }
      if (!this.stream) return; // stopped while the model was loading
      this.running = true;
      this.onStatus?.("on");
      requestAnimationFrame(this.loop);
    } finally {
      this.starting = false;
    }
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    for (const key of this.hands.keys()) this.onPointerLost?.(key);
    this.hands.clear();
    this.frames = 0;
    this.inferMs = 0;
    this.statsAt = 0;
    this.canvas.getContext("2d").clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.onStatus?.("off");
  }

  // Sizes the video to cover the viewport. The hand cursor uses the same layout.
  updateLayout() {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (!vw || !vh) return;
    this.layout = coverLayout(vw, vh, window.innerWidth, window.innerHeight);
    const { left, top, width, height } = this.layout;
    Object.assign(this.video.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  }

  loop() {
    if (!this.running) return;
    requestAnimationFrame(this.loop);
    if (this.video.readyState < 2 || this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;
    if (!this.layout) this.updateLayout();
    if (!this.layout) return;
    const now = performance.now();
    let result;
    try {
      result = this.recognizer.recognizeForVideo(this.video, now);
    } catch {
      return;
    }
    this.countFrame(now, performance.now() - now);
    this.process(result, now);
    this.draw(result);
  }

  // Reports tracked frames per second and model time about once a second, for the top-bar readout.
  countFrame(now, ms) {
    this.frames += 1;
    this.inferMs += ms;
    if (!this.statsAt) this.statsAt = now;
    const span = now - this.statsAt;
    if (span >= 1000) {
      this.onStats?.({ fps: Math.round((this.frames * 1000) / span), inferMs: Math.round(this.inferMs / this.frames), delegate: this.delegate });
      this.frames = 0;
      this.inferMs = 0;
      this.statsAt = now;
    }
  }

  process(result, now) {
    const seen = new Set();
    const landmarks = result.landmarks || [];
    const handedness = result.handedness || result.handednesses || [];
    const layout = this.layout;

    landmarks.forEach((lm, i) => {
      let key = `hand-${handedness[i]?.[0]?.categoryName || i}`;
      if (seen.has(key)) key = `${key}-${i}`;
      seen.add(key);

      let hand = this.hands.get(key);
      if (!hand) {
        hand = { filter: new PointFilter(CURSOR_FILTER), pinch: new PinchState(), hold: new HoldDetector(), lastSeen: now };
        this.hands.set(key, hand);
      }
      // After a gap, restart smoothing so the cursor jumps to the hand instead of sliding from the old spot.
      if (now - hand.lastSeen > 150) hand.filter.reset();
      hand.lastSeen = now;

      const p = pinchPoint(lm);
      const point = hand.filter.filter(videoToScreen(p.x, p.y, layout), now);
      const pinchEvent = hand.pinch.update(pinchRatio(lm));
      const top = result.gestures?.[i]?.[0];
      const gesture = top && top.score >= GESTURE_MIN_SCORE ? top.categoryName : "None";

      let holdProgress = 0;
      if (hand.pinch.active) {
        hand.hold.reset();
      } else {
        const label = HELD_GESTURES.includes(gesture) ? gesture : null;
        const fired = hand.hold.update(label, now);
        if (label && !hand.hold.fired) holdProgress = Math.min(1, (now - hand.hold.since) / hand.hold.holdMs);
        if (fired) {
          // Aim with the cursor the person sees (not the palm centre, which sits lower).
          this.onGesture?.({
            key,
            type: fired === "Open_Palm" ? "select" : "vote",
            dir: fired === "Thumb_Up" ? 1 : fired === "Thumb_Down" ? -1 : 0,
            x: point.x,
            y: point.y,
          });
        }
      }

      this.onPointer?.({ key, x: point.x, y: point.y, pinching: hand.pinch.active, pinchEvent, gesture, holdProgress });
    });

    for (const [key, hand] of this.hands) {
      const limit = hand.pinch.active ? LOST_WHILE_PINCHING_MS : LOST_AFTER_MS;
      if (!seen.has(key) && now - hand.lastSeen > limit) {
        this.hands.delete(key);
        this.onPointerLost?.(key);
      }
    }
  }

  // Draws a light hand skeleton over the video, lined up with the hand you see.
  // Drawn at 1 canvas pixel per CSS pixel: sharper is not worth clearing a 4x larger canvas every frame.
  draw(result) {
    const c = this.canvas;
    const ctx = c.getContext("2d");
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    ctx.clearRect(0, 0, w, h);
    const at = (p) => videoToScreen(p.x, p.y, this.layout, { clamp: false });
    ctx.lineWidth = 2;
    for (const lm of result.landmarks || []) {
      const pts = lm.map(at);
      ctx.strokeStyle = "rgba(255,255,255,0.7)";
      ctx.beginPath();
      for (const [a, b] of CONNECTIONS) {
        ctx.moveTo(pts[a].x, pts[a].y);
        ctx.lineTo(pts[b].x, pts[b].y);
      }
      ctx.stroke();
      ctx.fillStyle = "#19c2a0";
      for (const p of pts) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
