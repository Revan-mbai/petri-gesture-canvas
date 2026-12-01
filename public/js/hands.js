// Webcam hand tracking with MediaPipe Gesture Recognizer, running entirely in the browser.
// No video leaves the laptop. Emits pointer updates (one per hand) and held gestures.

import { HoldDetector, LM, PinchState, PointFilter, mapToScreen, pinchPoint, pinchRatio } from "./gestures.js";

const VERSION = "0.10.14";
const TASKS_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/vision_bundle.mjs`;
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";

const HELD_GESTURES = ["Thumb_Up", "Thumb_Down", "Open_Palm"];
const LOST_AFTER_MS = 250;

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

export class HandTracker {
  constructor({ video, canvas, onPointer, onPointerLost, onGesture, onStatus }) {
    Object.assign(this, { video, canvas, onPointer, onPointerLost, onGesture, onStatus });
    this.hands = new Map();
    this.running = false;
    this.recognizer = null;
    this.stream = null;
    this.lastVideoTime = -1;
    this.loop = this.loop.bind(this);
  }

  async createRecognizer() {
    const vision = await import(TASKS_URL);
    const fileset = await vision.FilesetResolver.forVisionTasks(WASM_URL);
    const make = (delegate) =>
      vision.GestureRecognizer.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.5,
      });
    try {
      return await make("GPU");
    } catch {
      return await make("CPU");
    }
  }

  async start() {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot use the camera. Try Chrome or Edge.");
    this.onStatus?.("loading");
    try {
      if (!this.recognizer) this.recognizer = await this.createRecognizer();
    } catch (err) {
      this.onStatus?.("off");
      throw new Error("Could not load the hand-tracking model. Check your internet connection.", { cause: err });
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
        audio: false,
      });
    } catch (err) {
      this.onStatus?.("off");
      throw new Error(err?.name === "NotAllowedError" ? "Camera permission was denied." : "No camera found.", { cause: err });
    }
    this.video.srcObject = this.stream;
    await this.video.play();
    this.running = true;
    this.onStatus?.("on");
    requestAnimationFrame(this.loop);
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    for (const key of this.hands.keys()) this.onPointerLost?.(key);
    this.hands.clear();
    const ctx = this.canvas.getContext("2d");
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.onStatus?.("off");
  }

  loop() {
    if (!this.running) return;
    requestAnimationFrame(this.loop);
    if (this.video.readyState < 2 || this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;
    const now = performance.now();
    let result;
    try {
      result = this.recognizer.recognizeForVideo(this.video, now);
    } catch {
      return;
    }
    this.process(result, now);
    this.draw(result);
  }

  process(result, now) {
    const seen = new Set();
    const landmarks = result.landmarks || [];
    const handedness = result.handedness || result.handednesses || [];
    const w = window.innerWidth;
    const h = window.innerHeight;

    landmarks.forEach((lm, i) => {
      let key = `hand-${handedness[i]?.[0]?.categoryName || i}`;
      if (seen.has(key)) key = `${key}-${i}`;
      seen.add(key);

      let hand = this.hands.get(key);
      if (!hand) {
        hand = { filter: new PointFilter({ minCutoff: 1.2, beta: 0.01 }), pinch: new PinchState(), hold: new HoldDetector(650, 1500), lastSeen: now };
        this.hands.set(key, hand);
      }
      hand.lastSeen = now;

      const p = pinchPoint(lm);
      const point = hand.filter.filter(mapToScreen(p.x, p.y, w, h), now);
      const pinchEvent = hand.pinch.update(pinchRatio(lm));
      const top = result.gestures?.[i]?.[0];
      const gesture = top && top.score > 0.6 ? top.categoryName : "None";
      const palm = mapToScreen(lm[LM.MIDDLE_MCP].x, lm[LM.MIDDLE_MCP].y, w, h);

      let holdProgress = 0;
      if (hand.pinch.active) {
        hand.hold.reset();
      } else {
        const label = HELD_GESTURES.includes(gesture) ? gesture : null;
        const fired = hand.hold.update(label, now);
        if (label && !hand.hold.fired) holdProgress = Math.min(1, (now - hand.hold.since) / hand.hold.holdMs);
        if (fired) {
          this.onGesture?.({
            key,
            type: fired === "Open_Palm" ? "select" : "vote",
            dir: fired === "Thumb_Up" ? 1 : fired === "Thumb_Down" ? -1 : 0,
            x: palm.x,
            y: palm.y,
          });
        }
      }

      this.onPointer?.({ key, x: point.x, y: point.y, pinching: hand.pinch.active, pinchEvent, gesture, holdProgress });
    });

    for (const [key, hand] of this.hands) {
      if (!seen.has(key) && now - hand.lastSeen > LOST_AFTER_MS) {
        this.hands.delete(key);
        this.onPointerLost?.(key);
      }
    }
  }

  draw(result) {
    const c = this.canvas;
    const ctx = c.getContext("2d");
    if (c.width !== c.clientWidth || c.height !== c.clientHeight) {
      c.width = c.clientWidth;
      c.height = c.clientHeight;
    }
    ctx.clearRect(0, 0, c.width, c.height);
    const X = (p) => (1 - p.x) * c.width; // mirrored, like the video preview
    const Y = (p) => p.y * c.height;
    ctx.lineWidth = 2;
    for (const lm of result.landmarks || []) {
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.beginPath();
      for (const [a, b] of CONNECTIONS) {
        ctx.moveTo(X(lm[a]), Y(lm[a]));
        ctx.lineTo(X(lm[b]), Y(lm[b]));
      }
      ctx.stroke();
      ctx.fillStyle = "#19c2a0";
      for (const p of lm) {
        ctx.beginPath();
        ctx.arc(X(p), Y(p), 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
