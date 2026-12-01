# Petri: gesture canvas for AI ideation

A prototype ideation platform where ideas behave like organisms in a petri dish. Each idea is a **genome of 8 genes** (risk covered, trigger, who pays, who shares the risk, duration, channel, pricing, reward). You move ideas with your hands (webcam) or a mouse, and every move is an ideation step that Claude carries out.

**Domain:** insurance for young working adults (20–35). The classroom is where the platform is demonstrated and tested; it is not the domain. To change the domain, edit [public/js/domain.js](public/js/domain.js) (genes, example values, company types, demo seeds).

## Camera or no camera

Every time the app opens it asks to turn on the camera.

- **Turn on camera:** the live camera image becomes the canvas background, and your hand (with a light skeleton drawn over it) moves the cards. The tools panel, the details panel and the top bar are see-through so the camera shows behind them; cards behind an open details panel are faded. The cursor sits on the fingertip you see on screen.
- **Not now**, or the browser's permission is denied: you get a blank canvas and use the mouse. The camera can be turned on later from the top bar.

The tools float on the left: add ideas, **Evolve** (Bolder / Tamer / Sideways), **AI suggestions** and the fossil record. An idea's details float on the right, including its **company tests**.

## AI suggestions

A few seconds after the ideas on the canvas change, the AI suggests up to 4 specific improvements to them (highest-voted ideas first): what to change, and why. **Apply** turns the suggestion into a new version of that idea straight away (the old version stays in its history). Apply with the mouse, a quick pinch on the button, or by saying "apply suggestion 1". When the canvas is empty, the section is empty. ↻ asks for fresh suggestions. Each refresh is one AI call, so it waits until other AI tasks finish and only runs when the ideas themselves change (not on votes or moves).

## What each gesture does

| Ideation step | Hand (webcam) | Mouse |
|---|---|---|
| Move / cluster | Pinch a card, move, release | Drag |
| **Mutate** bolder, tamer or sideways | Release it on Bolder, Tamer or Sideways (left) | Drop on Bolder, Tamer or Sideways, or use the buttons in the detail panel |
| **Breed** (crossover) | Release one card on another | Drop one card on another |
| **Vote** | Hold 👍 or 👎 near a card | ▲ / ▼ on the card |
| Open details | Hold an open palm near a card | Click |
| **Test** novelty and company fit | Open details, pinch-tap a company type | Open details, press a company type (or say "test 2 with a startup") |
| **Improve** with AI suggestions | Pinch-tap Apply | Press Apply (or say "apply suggestion 1") |
| Press any button | Quick pinch on it | Click |
| **Reject** | Flick it away fast | Fling it, or drop on the fossil record |

Hand tracking follows one hand. A pinch grabs the card under the cursor or the nearest one within 40 px; one noisy frame does not grab or drop a card; if tracking blinks out mid-drag, the card stays where it was. The top bar shows the tracking speed (frames per second); below 15 it turns red.

## Talking to it

Press the mic and talk for as long as you like. Recording stops after **10 seconds without new words** (or when you press the mic again). The AI then reads the whole transcript together with the ideas on the canvas and carries it out:

- describe ideas, and they are added (placed next to a related idea when there is one)
- or say what to do: "make number 2 bolder", "combine 1 and 3", "test 4 with a startup", "refine the travel one", "I like number 5", "get rid of 2"

While an idea's details panel is open, just say **"close details"** to close it: no need to press the mic, so it works hands-free. The panel shows "🎙 Say “close details” to close" while it listens; if the microphone is blocked, the hint disappears and the ✕ button still works.

Every card has a number (#1, #2, ...) that never changes, so you can refer to it. The transcript and what the AI understood are saved in the process log. Speech-to-text uses the browser's speech service (Chrome or Edge). In demo mode, simple keyword matching stands in for the AI.

## The canvas

The canvas is blank (no rings or grid), so a card's position means nothing and ideas can be clustered freely. Each card shows its **level**, from L1 Conventional to L5 Extreme. In the detail panel you can **lock** the gene that makes an idea original, then **Refine**: the AI makes the idea more feasible without touching that gene. **Prototype sheet** turns an idea into a customer journey, pricing, risks and a first experiment.

## How it maps to the brief

| Brief requirement | Where it is |
|---|---|
| Defined domain and users | `public/js/domain.js` |
| Modified ideation technique | Morphological analysis (genes) + far analogies (borrowed genes) + evolution (mutate, breed, select) |
| Conventional and unconventional ideas | The level on each card (L1–L5); drop on Bolder or Tamer to push it further or pull it back |
| Human and AI ideas | "Add ideas" box (typed), the mic (spoken ideas and instructions, read by the AI) and "Generate ideas with AI" |
| Company data / evaluation (Function 2) | Company tests in the details panel: web search, novelty check, fit, path (direct / symbiosis / adaptation / migration) |
| Refining ideas with AI | AI suggestions panel: specific improvements to the ideas on the canvas, applied in one step |
| Evidence vs assumptions | Every claim is labelled Evidence (with a source), Assumption or Unknown. Unsourced "Evidence" is downgraded automatically |
| Improve without losing originality | Protected gene + Refine |
| Partial prototype | Prototype sheet |
| Documenting the process | **Export PDF**: a brainstorm report with the brief, a summary, ideas ranked by votes, every idea's genome, tests (Evidence / Assumption / Unknown with sources), prototypes and earlier versions, rejected ideas, and the full process log. **.json** gives the raw data |

## Run it on Vercel

1. Push this folder to a GitHub repository.
2. In Vercel: **Add New → Project → Import** the repository. No build settings are needed (`vercel.json` serves `public/` and `api/petri.js` becomes a serverless function).
3. In **Project → Settings → Environment Variables**, add:
   - `ANTHROPIC_API_KEY`: your key from the Anthropic Console (pay-as-you-go, separate from a claude.ai subscription). **Without it the app runs in demo mode**, with no AI and random gene changes.
   - `ACCESS_CODE` (recommended): a code classmates must enter, so strangers with the link can't spend your credits.
   - `PETRI_MODEL` (optional): defaults to `claude-opus-5-5`.
4. Redeploy. The header chip shows **AI on**, **Demo mode** or **Offline demo**.

Also set a monthly spending limit in the Anthropic Console before demo day.

### Notes on the AI calls

- All prompts are in [public/js/core.js](public/js/core.js). The prompt version is recorded in every export, so you can compare testing rounds.
- Company tests use Claude's web search tool (up to 3 searches per test) and can take up to a minute.
- Requests opt in to Anthropic's server-side refusal fallback (`fallbacks: "default"`): if a safety classifier declines a request, the API retries it on a recommended fallback model instead of failing.
- The API key stays on the server. Hand tracking runs in the browser (MediaPipe), so **no video leaves the laptop**.

## Run it locally

- **With AI:** install Node.js 20+, run `npm install -g vercel`, put your key in a `.env` file (see `.env.example`), then run `vercel dev`.
- **Demo only:** serve the `public/` folder with any static web server. Without `/api` the app switches to offline demo mode.
- **Tests:** serve the repository root and open `/tests/index.html` (gesture maths, prompt building, JSON parsing, validation).

Camera and microphone need Chrome or Edge, on `https://` or `localhost`.

## Files

```
api/petri.js          Vercel function: calls Claude, keeps the key secret, demo mode without a key
public/index.html     Page layout
public/styles.css     Styles (light and dark)
public/js/domain.js   Domain config: genes, levels, company types
public/js/core.js     Prompts, response validation, demo responses (shared by browser and server)
public/js/gestures.js Pinch detection, smoothing, flick and hold detection, camera-to-screen mapping
public/js/hands.js    Webcam + MediaPipe Gesture Recognizer; draws the camera image as the background
public/js/board.js    The canvas: cards, free placement, hit-testing
public/js/app.js      Drag and drop, AI actions, panels
public/js/store.js    Session state, local saving, JSON export
public/js/pdf.js      PDF brainstorm report (pdfmake, loaded from the CDN when you export)
public/js/speech.js   Voice input (Web Speech API): no time limit, stops after 10 s of silence
tests/index.html      Browser unit tests
```
