// Speech-to-text (Web Speech API: Chrome and Edge). Note: these browsers send the audio to their
// speech service to transcribe it.

export function speechSupported() {
  return typeof window !== "undefined" && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

const FATAL = new Set(["not-allowed", "service-not-allowed", "audio-capture", "language-not-supported"]);

// Spoken command that closes the idea details panel: "close details", "close the detail panel",
// "hide details", "close panel".
export const CLOSE_DETAILS = /\b(?:close|hide|dismiss|exit)\s+(?:the\s+)?(?:details?(?:\s+panel)?|side\s+panel|panel)\b/i;

// Removes the close command from a transcript so the rest can still be read as ideas or instructions.
export function removeCloseDetails(text) {
  return String(text || "")
    .replace(new RegExp(CLOSE_DETAILS.source, "gi"), " ")
    .replace(/\s+([.,!?])/g, "$1") // "sick.  ." -> "sick.."
    .replace(/([.,!?])[.,!?]+/g, "$1") // "sick.." -> "sick."
    .replace(/^(?:\s*(?:and|then|ok|okay|so|please|[.,!?]))+\s*/i, "") // leftover joining words at the start
    .replace(/\s+/g, " ")
    .trim();
}

// Listens in the background for one short command and calls onMatch each time it is heard.
// Keeps restarting the browser's recognition session (which ends on its own now and then) until stopped.
// Returns a stop function.
export function watchFor(pattern, { onMatch, onError, lang } = {}) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  let stopped = false;
  const restarts = [];

  function startSession() {
    const matched = new Set(); // result indexes already acted on in this session
    rec = new SR();
    rec.lang = lang || navigator.language || "en-US";
    rec.interimResults = true; // react to the words as they are recognised, not after the pause
    rec.continuous = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (matched.has(i)) continue;
        if (pattern.test(e.results[i][0].transcript)) {
          matched.add(i);
          onMatch?.();
        }
      }
    };
    rec.onerror = (e) => {
      if (FATAL.has(e.error)) {
        stopped = true;
        onError?.(e.error);
      }
    };
    rec.onend = () => {
      if (stopped) return;
      const now = Date.now();
      restarts.push(now);
      while (restarts.length && now - restarts[0] > 3000) restarts.shift();
      if (restarts.length > 5) {
        stopped = true;
        onError?.("restart-loop");
        return;
      }
      try {
        startSession();
      } catch {
        stopped = true;
      }
    };
    rec.start();
  }

  startSession();
  return () => {
    stopped = true;
    try {
      rec.abort();
    } catch {
      /* already ended */
    }
  };
}

// Listens with no time limit and stops after `silenceMs` without new words (or when the returned
// function is called). The browser ends recognition sessions on its own now and then (pauses,
// about a minute of speech), so a session that ends early is restarted and the text is kept.
//
// onUpdate(text): the full transcript so far, including words still being recognised.
// onTick(msLeft): about 4 times a second, how long until silence stops the recording.
// onDone(text, reason): once, with the final transcript. reason: "silence" | "stopped" | "error".
// onError(code): a problem that ends listening, e.g. "not-allowed" (microphone blocked).
export function listen({ onUpdate, onTick, onDone, onError, silenceMs = 10000, lang } = {}) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let kept = ""; // text from earlier recognition sessions
  let current = ""; // text from the session running now
  let rec = null;
  let running = false; // a recognition session is active
  let stopping = false;
  let done = false;
  let reason = "stopped";
  let lastHeard = Date.now();
  const restarts = [];

  const text = () => `${kept} ${current}`.replace(/\s+/g, " ").trim();

  const ticker = setInterval(() => {
    const left = Math.max(0, silenceMs - (Date.now() - lastHeard));
    onTick?.(left);
    if (left === 0) stop("silence");
  }, 250);

  function finish() {
    if (done) return;
    done = true;
    clearInterval(ticker);
    onDone?.(text(), reason);
  }

  function startSession() {
    rec = new SR();
    rec.lang = lang || navigator.language || "en-US";
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      let t = "";
      for (let i = 0; i < e.results.length; i++) t += `${e.results[i][0].transcript} `;
      if (t.trim() !== current.trim()) lastHeard = Date.now();
      current = t;
      onUpdate?.(text());
    };
    rec.onerror = (e) => {
      if (FATAL.has(e.error)) {
        reason = "error";
        stopping = true;
        onError?.(e.error);
      }
      // "no-speech", "network" and "aborted" just end this session; onend decides what to do.
    };
    rec.onend = () => {
      running = false;
      kept = text();
      current = "";
      if (stopping) return finish();
      // Restart, unless the browser keeps ending sessions immediately (then give up).
      const now = Date.now();
      restarts.push(now);
      while (restarts.length && now - restarts[0] > 3000) restarts.shift();
      if (restarts.length > 5) {
        reason = "error";
        onError?.("restart-loop");
        return finish();
      }
      try {
        startSession();
      } catch {
        reason = "error";
        finish();
      }
    };
    rec.start();
    running = true;
  }

  function stop(why = "stopped") {
    if (stopping || done) return;
    stopping = true;
    reason = why;
    if (running) {
      try {
        rec.stop(); // onend follows and calls finish() with any last words
      } catch {
        finish();
      }
    } else finish();
  }

  try {
    startSession();
  } catch (err) {
    clearInterval(ticker);
    throw err;
  }
  return () => stop("stopped");
}
