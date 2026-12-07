import type { Outcome } from "../shared/money";

/** Raw colors for canvas drawing (ECharts). Mirrors the @theme tokens in styles.css. */
export const colors = {
  gold: "#c48125",
  win: "#39ff14",
  loss: "#ff10f0",
  muted: "#c5c5c5",
  line: "#3b3b3b",
  panel: "#121212",
} as const;

/** A chart line's colors: one for winning trips, one for losing trips. Break-even is muted. */
export interface LinePalette {
  win: string;
  loss: string;
}

export const defaultLinePalette: LinePalette = { win: colors.win, loss: colors.loss };

/** A tracker's chart colors, falling back to the site defaults for any it doesn't set. */
export function paletteOf(tracker: {
  winColor: string | null;
  lossColor: string | null;
}): LinePalette {
  return {
    win: tracker.winColor ?? defaultLinePalette.win,
    loss: tracker.lossColor ?? defaultLinePalette.loss,
  };
}

/** Tailwind text classes per outcome. Written out in full so Tailwind can find them. */
export const outcomeText: Record<Outcome, string> = {
  win: "text-win",
  loss: "text-loss",
  even: "text-muted",
};

export const links = {
  casinoTears: "https://www.casinotears.vegas/",
  podcast: "https://www.casinotears.com/subscribe/",
  instagram: "https://www.instagram.com/casinotearspodcast/",
  merch: "https://www.casinotears.vegas/3mg/",
  email: "mailto:noseven@casinotears.com",
} as const;
