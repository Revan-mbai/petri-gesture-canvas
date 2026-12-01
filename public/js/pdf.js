// Brainstorm report as a PDF: the brief, a summary, ideas ranked by votes, each idea in detail,
// rejected ideas and the process log. Built with pdfmake, which is loaded only when someone exports.

import { DOMAIN, GENE_KEYS, geneLabel } from "./domain.js";
import { PATH_LABEL, PROMPT_VERSION } from "./core.js";

const PDFMAKE_URL = "https://cdn.jsdelivr.net/npm/pdfmake@0.3.14/build";

const LEVEL_COLORS = ["#0d9488", "#0284c7", "#6366f1", "#a855f7", "#db2777"];
const CLAIM_COLORS = { Evidence: "#15803d", Assumption: "#b45309", Unknown: "#64748b" };
const ACCENT = "#0d9488";
const MUTED = "#5d6b67";
const LINE = "#d6dfdc";
const TINT = "#eef6f4";

const ORIGIN = { "ai-seed": "AI idea", human: "Human idea", crossover: "Bred from two ideas", restored: "Restored" };
const MODE = { ai: "AI on", demo: "Demo mode (no AI)", offline: "Offline demo (no AI)" };
const STEP = {
  seed: "AI ideas",
  human: "Human idea",
  vote: "Vote",
  mutate: "Mutate",
  crossover: "Breed",
  refine: "Refine",
  lock: "Protect gene",
  envtest: "Company test",
  prototype: "Prototype",
  reject: "Reject",
  restore: "Restore",
  brief: "Brief",
  camera: "Camera",
  voice: "Voice",
  suggest: "AI suggestions",
  improve: "Apply suggestion",
  export: "Export",
};

// The PDF font has no arrows, vote triangles, check marks or emoji. Swap the ones the app uses
// for plain text and drop the rest, so nothing prints as an empty box.
const SYMBOLS = { "→": "->", "←": "<-", "↔": "<->", "↗": "->", "↑": "up", "↓": "down", "▲": "+1", "▼": "-1", "✓": "yes", "✔": "yes", "✗": "no", "✘": "no" };

export function pdfSafe(value) {
  return String(value ?? "")
    .replace(/[→←↔↗↑↓▲▼✓✔✗✘]/g, (c) => SYMBOLS[c])
    .replace(/[←-⇿⌀-⏿■-➿⬀-⯿️]|[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

const levelLabel = (l) => `L${l} ${DOMAIN.levels[l - 1]?.label || ""}`.trim();
const net = (i) => i.votes.up - i.votes.down;
const votesText = (i) => `+${i.votes.up} / -${i.votes.down}`;
const isUrl = (s) => /^https?:\/\//i.test(String(s || ""));

function when(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const heading = (text, extra = {}) => ({ text, style: "h1", ...extra });

function statTiles(session) {
  const all = [...session.ideas, ...session.fossils];
  const count = (origin) => all.filter((i) => i.origin === origin).length;
  const tests = all.reduce((n, i) => n + i.tests.length, 0);
  const tiles = [
    [session.ideas.length, "ideas on the canvas"],
    [count("ai-seed"), "from the AI"],
    [count("human"), "from people"],
    [count("crossover"), "bred"],
    [session.fossils.length, "rejected"],
    [tests, "company tests"],
  ];
  return {
    table: {
      widths: tiles.map(() => "*"),
      body: [tiles.map(([n, label]) => ({ stack: [{ text: String(n), fontSize: 18, bold: true, color: ACCENT }, { text: label, style: "small" }], fillColor: TINT, margin: [6, 6, 6, 6] }))],
    },
    layout: { hLineWidth: () => 0, vLineWidth: () => 3, vLineColor: () => "#ffffff" },
  };
}

function levelSpread(ideas) {
  return {
    margin: [0, 8, 0, 0],
    columns: DOMAIN.levels.map((l, i) => ({
      width: "*",
      stack: [
        { canvas: [{ type: "rect", x: 0, y: 0, w: 92, h: 3, color: LEVEL_COLORS[i] }] },
        { text: [{ text: `L${i + 1} `, bold: true, color: LEVEL_COLORS[i] }, { text: `${ideas.filter((x) => x.level === i + 1).length}`, bold: true }], margin: [0, 3, 0, 0] },
        { text: l.label, style: "small" },
      ],
    })),
  };
}

function rankingTable(ranked) {
  const body = [[{ text: "#", style: "th" }, { text: "Idea", style: "th" }, { text: "Level", style: "th" }, { text: "Origin", style: "th" }, { text: "Votes", style: "th" }]];
  ranked.forEach((idea, n) =>
    body.push([
      `${n + 1}`,
      { text: pdfSafe(idea.title), bold: true },
      { text: levelLabel(idea.level), color: LEVEL_COLORS[idea.level - 1] },
      ORIGIN[idea.origin] || pdfSafe(idea.origin),
      votesText(idea),
    ]),
  );
  return { table: { headerRows: 1, widths: [14, "*", 90, 90, 48], body }, layout: "lightHorizontalLines" };
}

function genomeTable(idea) {
  return {
    table: {
      widths: [110, "*"],
      body: GENE_KEYS.map((k) => {
        const locked = idea.lockedGene === k;
        const fill = locked ? TINT : null;
        return [
          { text: geneLabel(k), color: MUTED, fillColor: fill },
          { text: [pdfSafe(idea.genes?.[k]), locked ? { text: "  (protected)", color: ACCENT, bold: true } : ""], fillColor: fill },
        ];
      }),
    },
    layout: { hLineWidth: (i) => (i === 0 ? 0 : 0.5), vLineWidth: () => 0, hLineColor: () => LINE, paddingTop: () => 3, paddingBottom: () => 3 },
    fontSize: 9,
  };
}

function testBlock(t) {
  const claims = (t.claims || []).map((c) => ({
    text: [
      { text: `${c.label}  `, bold: true, color: CLAIM_COLORS[c.label] || MUTED },
      pdfSafe(c.text),
      isUrl(c.source) ? { text: "  source", link: c.source, color: ACCENT, decoration: "underline" } : "",
    ],
    margin: [0, 0, 0, 2],
  }));
  const similar = t.novelty?.similar?.length ? ` (similar: ${t.novelty.similar.map((s) => pdfSafe(s.name)).join(", ")})` : "";
  return {
    margin: [0, 4, 0, 4],
    table: {
      widths: ["*"],
      body: [
        [
          {
            fillColor: "#f7f9f8",
            margin: [6, 5, 6, 5],
            stack: [
              { text: [{ text: `${pdfSafe(t.companyLabel)}: `, bold: true }, pdfSafe(t.company), { text: `   fit ${t.fit}/5`, bold: true, color: ACCENT }] },
              t.summary ? { text: pdfSafe(t.summary), margin: [0, 2, 0, 0] } : null,
              { text: [{ text: "Path: ", bold: true }, `${PATH_LABEL[t.path?.type] || pdfSafe(t.path?.type)}. `, pdfSafe(t.path?.detail)], margin: [0, 2, 0, 0] },
              { text: [{ text: "Novelty: ", bold: true }, pdfSafe(t.novelty?.verdict), similar], margin: [0, 2, 0, 3] },
              ...claims,
            ].filter(Boolean),
          },
        ],
      ],
    },
    layout: "noBorders",
  };
}

function prototypeBlock(p) {
  return [
    { text: "Prototype sheet", style: "h3" },
    { text: [{ text: pdfSafe(p.name), bold: true }, p.tagline ? ` - ${pdfSafe(p.tagline)}` : ""] },
    { text: [{ text: "Customer: ", bold: true }, pdfSafe(p.persona)], margin: [0, 2, 0, 0] },
    { ol: (p.journey || []).map(pdfSafe), margin: [0, 3, 0, 3] },
    { text: [{ text: "Pricing: ", bold: true }, pdfSafe(p.pricing)] },
    { text: [{ text: "Key features: ", bold: true }, (p.features || []).map(pdfSafe).join("; ")] },
    { text: [{ text: "Risks: ", bold: true }, (p.risks || []).map(pdfSafe).join("; ")] },
    { text: [{ text: "First experiment: ", bold: true }, pdfSafe(p.firstExperiment)] },
  ];
}

function ideaBlock(idea, n, titleOf) {
  const facts = [ORIGIN[idea.origin] || pdfSafe(idea.origin), `votes ${votesText(idea)}`, `generation ${idea.generation + 1}`];
  if (idea.borrowedFrom) facts.push(`gene borrowed from ${pdfSafe(idea.borrowedFrom)}`);
  const head = {
    unbreakable: true,
    stack: [
      {
        columns: [
          { text: `${n}. ${pdfSafe(idea.title)}${idea.num ? `  (#${idea.num})` : ""}`, style: "h2", width: "*" },
          { text: levelLabel(idea.level), width: "auto", bold: true, color: LEVEL_COLORS[idea.level - 1], margin: [8, 2, 0, 0] },
        ],
      },
      { text: facts.join("  ·  "), style: "small", margin: [0, 2, 0, 4] },
      idea.pitch ? { text: pdfSafe(idea.pitch), margin: [0, 0, 0, 4] } : null,
      idea.parents?.length ? { text: [{ text: "Parents: ", bold: true }, idea.parents.map((id) => pdfSafe(titleOf(id))).join("  ×  ")], style: "small" } : null,
      idea.humanText ? { text: [{ text: "Original human input: ", bold: true }, `“${pdfSafe(idea.humanText)}”`], style: "small" } : null,
    ].filter(Boolean),
  };
  const parts = [head, { text: "Genome", style: "h3" }, genomeTable(idea)];
  if (idea.tests.length) parts.push({ text: "Company tests", style: "h3" }, ...idea.tests.map(testBlock));
  if (idea.prototype) parts.push(...prototypeBlock(idea.prototype));
  if (idea.history.length) {
    parts.push(
      { text: "Earlier versions", style: "h3" },
      { ul: idea.history.map((h) => ({ text: [{ text: `L${h.level} ` }, { text: pdfSafe(h.title), bold: true }, h.note ? `: ${pdfSafe(h.note)}` : ""] })), fontSize: 9 },
    );
  }
  return {
    stack: parts,
    margin: [0, 0, 0, 14],
  };
}

const rule = { canvas: [{ type: "line", x1: 0, y1: 0, x2: 507, y2: 0, lineWidth: 0.5, lineColor: LINE }], margin: [0, 0, 0, 12] };

// Pure: builds the pdfmake document definition from a session. Unit-tested in tests/index.html.
export function buildPdfDoc(session, meta = {}, now = new Date()) {
  const all = [...session.ideas, ...session.fossils];
  const titleOf = (id) => all.find((i) => i.id === id)?.title || "(removed)";
  const ranked = [...session.ideas].sort((a, b) => net(b) - net(a) || b.votes.up - a.votes.up);
  const mode = MODE[meta.mode] || "Unknown mode";
  const content = [];

  content.push(
    { text: "BRAINSTORM REPORT", style: "kicker" },
    { text: pdfSafe(DOMAIN.name), style: "title" },
    { text: `${now.toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })}  ·  ${mode}${meta.model ? ` (${pdfSafe(meta.model)})` : ""}  ·  prompts ${PROMPT_VERSION}`, style: "meta" },
  );
  if (meta.mode && meta.mode !== "ai") {
    content.push({ text: "Made without AI: ideas and test results in this report are demo placeholders, not real AI output.", color: CLAIM_COLORS.Assumption, bold: true, margin: [0, 6, 0, 0] });
  }

  content.push(heading("The brief"), {
    table: {
      widths: [90, "*"],
      body: [
        ["Customer", pdfSafe(session.brief?.customer)],
        ["Life moment", pdfSafe(session.brief?.moment)],
        ["Frustration", pdfSafe(session.brief?.frustration)],
      ].map(([k, v]) => [{ text: k, color: MUTED }, v]),
    },
    layout: "noBorders",
  });

  content.push(heading("At a glance"), statTiles(session), levelSpread(session.ideas));

  content.push(heading("Ideas ranked by votes"));
  content.push(ranked.length ? rankingTable(ranked) : { text: "No ideas on the canvas yet.", color: MUTED });

  if (ranked.length) {
    content.push(heading("Idea details", { pageBreak: "before" }));
    ranked.forEach((idea, n) => {
      if (n > 0) content.push(rule);
      content.push(ideaBlock(idea, n + 1, titleOf));
    });
  }

  content.push(heading(`Rejected ideas (${session.fossils.length})`));
  if (session.fossils.length) {
    const body = [[{ text: "Idea", style: "th" }, { text: "Level", style: "th" }, { text: "Why", style: "th" }, { text: "When", style: "th" }]];
    for (const f of session.fossils) body.push([{ text: pdfSafe(f.title), bold: true }, levelLabel(f.level), pdfSafe(f.rejectReason), when(f.rejectedAt)]);
    content.push({ table: { headerRows: 1, widths: ["*", 90, 120, 70], body }, layout: "lightHorizontalLines" });
  } else {
    content.push({ text: "None.", color: MUTED });
  }

  content.push(heading("Appendix: process log", { pageBreak: "before" }), { text: "Every step taken in this session, in order.", style: "small", margin: [0, 0, 0, 6] });
  if (session.log.length) {
    const body = [[{ text: "When", style: "th" }, { text: "Step", style: "th" }, { text: "What happened", style: "th" }]];
    for (const e of session.log) body.push([when(e.at), STEP[e.type] || pdfSafe(e.type), pdfSafe(e.text)]);
    content.push({ table: { headerRows: 1, widths: [72, 66, "*"], body }, layout: "lightHorizontalLines", fontSize: 8.5 });
  } else {
    content.push({ text: "No steps recorded.", color: MUTED });
  }

  return {
    info: { title: `Petri brainstorm: ${pdfSafe(DOMAIN.name)}`, subject: "Brainstorm report", creator: "Petri" },
    pageSize: "A4",
    pageMargins: [44, 48, 44, 52],
    footer: (page, pages) => ({
      margin: [44, 16, 44, 0],
      columns: [
        { text: `Petri brainstorm  ·  ${pdfSafe(DOMAIN.name)}`, style: "small" },
        { text: `${page} / ${pages}`, style: "small", alignment: "right", width: "auto" },
      ],
    }),
    content,
    styles: {
      kicker: { fontSize: 8.5, bold: true, color: ACCENT, characterSpacing: 1.2 },
      title: { fontSize: 22, bold: true, margin: [0, 2, 0, 4] },
      meta: { fontSize: 9, color: MUTED },
      h1: { fontSize: 14, bold: true, color: ACCENT, margin: [0, 18, 0, 8] },
      h2: { fontSize: 12.5, bold: true },
      h3: { fontSize: 9, bold: true, color: MUTED, characterSpacing: 0.6, margin: [0, 8, 0, 3] },
      small: { fontSize: 8.5, color: MUTED },
      th: { fontSize: 8.5, bold: true, color: MUTED },
    },
    defaultStyle: { fontSize: 9.5, lineHeight: 1.2, color: "#15201d" },
  };
}

let loading = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(s);
  });
}

// Loads pdfmake and its fonts from the CDN the first time someone exports.
function loadPdfMake() {
  if (!loading) {
    loading = loadScript(`${PDFMAKE_URL}/pdfmake.min.js`)
      .then(() => loadScript(`${PDFMAKE_URL}/vfs_fonts.js`))
      .then(() => window.pdfMake)
      .catch((err) => {
        loading = null;
        throw new Error("Could not load the PDF maker. Check your internet connection and try again.", { cause: err });
      });
  }
  return loading;
}

export async function exportPdf(session, meta) {
  const pdfMake = await loadPdfMake();
  return pdfMake.createPdf(buildPdfDoc(session, meta)).getBlob();
}
