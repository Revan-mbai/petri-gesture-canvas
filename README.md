# Petri: gesture canvas for AI ideation

A prototype ideation platform where ideas behave like organisms in a petri dish. Each idea is a **genome of 8 genes** (risk covered, trigger, who pays, who shares the risk, duration, channel, pricing, reward). You move ideas with your hands (webcam) or a mouse, and every move is an ideation step that Claude carries out.

**Domain:** insurance for young working adults (20–35). The classroom is where the platform is demonstrated and tested; it is not the domain. To change the domain, edit [public/js/domain.js](public/js/domain.js) (genes, example values, company zones, demo seeds).

## What each gesture does

| Ideation step | Hand (webcam) | Mouse |
|---|---|---|
| Move / cluster | Pinch a card, move, release | Drag |
| **Mutate** bolder or tamer | Pinch and move it to an outer or inner ring | Drag across rings |
| **Breed** (crossover) | Release one card on another | Drop one card on another |
| **Vote** | Hold 👍 or 👎 near a card | ▲ / ▼ on the card |
| Open details | Hold an open palm near a card | Click |
| **Test** novelty and company fit | Release on a company zone | Drop on a company zone |
| **Reject** | Flick it away fast | Fling it, or drop on the fossil record |

The board is 5 rings: the centre is conventional and the edge is extreme, so a card's position shows how unconventional it is. In the detail panel you can **lock** the gene that makes an idea original, then **Refine**: the AI makes the idea more feasible without touching that gene. **Prototype sheet** turns an idea into a customer journey, pricing, risks and a first experiment.

## How it maps to the brief

| Brief requirement | Where it is |
|---|---|
| Defined domain and users | `public/js/domain.js` |
| Modified ideation technique | Morphological analysis (genes) + far analogies (borrowed genes) + evolution (mutate, breed, select) |
| Conventional and unconventional ideas | The ring a card sits on; drag outward to push further |
| Human and AI ideas | "Add ideas" box (typed or spoken) and "Seed ideas" |
| Company data / evaluation (Function 2) | Company zones: web search, novelty check, fit, path (direct / symbiosis / adaptation / migration) |
| Evidence vs assumptions | Every claim is labelled Evidence (with a source), Assumption or Unknown. Unsourced "Evidence" is downgraded automatically |
| Improve without losing originality | Protected gene + Refine |
| Partial prototype | Prototype sheet |
| Documenting the process | **Export .md / .json**: every idea, version history, test, rejected idea and event, ready for the report appendix |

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
public/js/domain.js   Domain config: genes, levels, company zones
public/js/core.js     Prompts, response validation, demo responses (shared by browser and server)
public/js/gestures.js Pinch detection, smoothing, flick and hold detection, ring geometry
public/js/hands.js    Webcam + MediaPipe Gesture Recognizer
public/js/board.js    The dish: rings, cards, hit-testing
public/js/app.js      Drag and drop, AI actions, panels
public/js/store.js    Session state, local saving, Markdown/JSON export
public/js/speech.js   Voice input (Web Speech API)
tests/index.html      Browser unit tests
```
