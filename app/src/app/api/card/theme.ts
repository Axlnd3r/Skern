// Colors of the share card. The card is rendered by satori, which cannot read CSS variables, so the values
// are literals here; globals.contrast.test.ts fails if any of them drifts from the matching :root token.
// The card is a chalkboard like the site: a dark board, a slightly lighter slab, chalk-white ink.
export const CARD_TOKENS = {
  "--paper": "#1d2321",
  "--card": "#262d2a",
  "--ink": "#ecebe4",
  "--muted": "#a9ada3",
  "--green": "#58c883",
  "--red": "#f0746a",
  "--blue": "#7fabee",
  "--ochre": "#e2bb3c",
  "--ochre-ink": "#ecc850",
  "--hilite": "#3a3414",
  "--shade": "#0b0f0d",
} as const;

export const C = {
  paper: CARD_TOKENS["--paper"],
  card: CARD_TOKENS["--card"],
  ink: CARD_TOKENS["--ink"],
  muted: CARD_TOKENS["--muted"],
  green: CARD_TOKENS["--green"],
  red: CARD_TOKENS["--red"],
  blue: CARD_TOKENS["--blue"],
  ochre: CARD_TOKENS["--ochre"],
  ochreInk: CARD_TOKENS["--ochre-ink"],
  hilite: CARD_TOKENS["--hilite"],
  shade: CARD_TOKENS["--shade"],
} as const;

// The chalk grid behind the card: the page's grid, ink at --grid-pct (6%) over transparent. It is the one
// transparent color, so it is not a :root token of its own; globals.contrast.test.ts derives it from --ink and --grid-pct.
export const CARD_GRID_LINE = "rgba(236,235,228,0.06)";
