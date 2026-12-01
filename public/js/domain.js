// Domain configuration for Petri.
// Everything domain-specific lives here, so the group can swap the domain
// (e.g. to hotels or museums) by editing this one file. Both the browser and
// the Vercel function import it, so prompts and the canvas always agree.

export const DOMAIN = {
  id: "insurance-young-adults",
  name: "Insurance for young working adults (20–35)",
  short: "Young-adult insurance",
  users:
    "product teams at insurers, insurtech founders, and students designing new insurance products",
  problem:
    "Many young adults see insurance as confusing, poor value or untrustworthy, so they under-insure or never buy it.",

  // The 8 genes every idea is written in. `near` values are conventional for the
  // industry; `far` values break its assumptions or borrow from other industries.
  genes: [
    {
      key: "risk",
      label: "Risk covered",
      near: ["phone and gadget damage", "hospital bills", "travel disruption", "income loss from illness"],
      far: ["burnout and mental-health leave", "a cancelled wedding or big event", "a failed side business", "rent shortfall when gig work dries up", "pet emergencies", "losing a job offer or visa"],
    },
    {
      key: "trigger",
      label: "Trigger",
      near: ["an accident", "a doctor's diagnosis", "a flight delayed over 3 hours"],
      far: ["a resignation you chose", "a missed rent payment", "a wearable signal such as weeks of poor sleep", "a weather index crossing a threshold", "friends vouching for the claim"],
    },
    {
      key: "payer",
      label: "Who pays",
      near: ["the customer", "the employer"],
      far: ["a group of friends", "a brand sponsor", "the landlord", "the gig platform the customer works for", "future earnings (pay later)"],
    },
    {
      key: "pool",
      label: "Who shares the risk",
      near: ["the insurer"],
      far: ["a circle of friends", "a community of similar workers", "investors through a parametric contract", "customers who share a hobby"],
    },
    {
      key: "duration",
      label: "Duration",
      near: ["yearly", "monthly"],
      far: ["per trip", "per hour of gig work", "weekends only", "switched on and off in an app", "per life event"],
    },
    {
      key: "channel",
      label: "Channel",
      near: ["an agent", "the insurer's app", "a comparison website"],
      far: ["inside a ride-hailing app", "at checkout when buying a phone", "bundled with a gym membership", "inside a group chat"],
    },
    {
      key: "pricing",
      label: "Pricing",
      near: ["fixed premium", "age-based premium"],
      far: ["based on behaviour", "pay-what-you-want", "subscription with streak discounts", "priced by group size", "set by auction"],
    },
    {
      key: "reward",
      label: "Reward",
      near: ["none", "no-claim discount"],
      far: ["cashback", "unclaimed premiums donated to charity", "streak bonuses", "perks from partner brands", "a share of the pool's surplus"],
    },
  ],

  // Distant industries the AI may borrow genes from at high mutation levels.
  farIndustries: [
    "mobile gaming",
    "dating apps",
    "airline loyalty programmes",
    "music streaming",
    "ride-hailing",
    "fitness trackers",
    "crowdfunding",
    "group buying",
    "esports",
    "resale marketplaces",
  ],

  // Company "environments" for Function 2. Each becomes a drop zone on the canvas.
  companies: [
    {
      id: "incumbent",
      label: "Traditional insurer",
      examples: "AIA, Prudential, Allianz",
      note: "Large agent networks, licences and actuarial data; slower product cycles.",
    },
    {
      id: "insurtech",
      label: "Insurtech startup",
      examples: "Lemonade, Root, Oscar Health",
      note: "App-first, fast to launch, smaller balance sheets; often rely on reinsurers.",
    },
    {
      id: "platform",
      label: "Platform partner",
      examples: "Grab, Airbnb, Uber",
      note: "Own the customer moment and data; sell insurance embedded in their apps through insurer partners.",
    },
  ],

  levels: [
    { n: 1, label: "Conventional", hint: "close to what insurers already sell" },
    { n: 2, label: "Familiar twist", hint: "one unusual element" },
    { n: 3, label: "Unusual", hint: "plausible but rarely seen" },
    { n: 4, label: "Bold", hint: "breaks an industry assumption" },
    { n: 5, label: "Extreme", hint: "borrows from distant industries" },
  ],

  defaultBrief: {
    customer: "Freelancers and gig workers aged 22–30",
    moment: "Their first few years of irregular income",
    frustration: "Insurance feels expensive, rigid and built for people with salaried jobs",
  },

  // Used only in demo mode (no AI key), so the canvas still has something to show.
  demoSeeds: [
    { title: "Monthly phone cover in an app", pitch: "Pay a small monthly fee in the insurer's app to cover screen cracks and theft.", genes: { risk: "phone and gadget damage", trigger: "an accident", payer: "the customer", pool: "the insurer", duration: "monthly", channel: "the insurer's app", pricing: "fixed premium", reward: "none" } },
    { title: "Per-trip travel cover", pitch: "Buy travel insurance for one trip at a time instead of a yearly plan.", genes: { risk: "travel disruption", trigger: "a flight delayed over 3 hours", payer: "the customer", pool: "the insurer", duration: "per trip", channel: "a comparison website", pricing: "fixed premium", reward: "none" } },
    { title: "Employer hospital cover", pitch: "A basic hospital plan that small employers offer to young staff.", genes: { risk: "hospital bills", trigger: "a doctor's diagnosis", payer: "the employer", pool: "the insurer", duration: "yearly", channel: "an agent", pricing: "age-based premium", reward: "no-claim discount" } },
    { title: "Illness income protection", pitch: "Replaces part of your income if illness stops you working for over a month.", genes: { risk: "income loss from illness", trigger: "a doctor's diagnosis", payer: "the customer", pool: "the insurer", duration: "yearly", channel: "an agent", pricing: "age-based premium", reward: "no-claim discount" } },
  ],
};

export const GENE_KEYS = DOMAIN.genes.map((g) => g.key);

export function geneLabel(key) {
  const g = DOMAIN.genes.find((x) => x.key === key);
  return g ? g.label : key;
}
