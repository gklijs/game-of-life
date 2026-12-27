/** A life-like rule for a 3D universe where each cell has 26 neighbours. */
export interface Rule {
  name: string;
  /** Neighbour counts that keep a live cell alive. */
  survive: number[];
  /** Neighbour counts that bring a dead cell to life. */
  birth: number[];
  /** Fraction of cells alive after randomizing that works well for this rule. */
  density: number;
  description: string;
}

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** The first preset is the default. */
export const PRESETS: Rule[] = [
  {
    name: "Coral",
    survive: range(5, 8),
    birth: [6, 7, 9, 12],
    density: 0.15,
    description: "Grows branching, coral-like walls that slowly shift.",
  },
  {
    name: "Chaos 4/4",
    survive: [4],
    birth: [4],
    density: 0.12,
    description: "Never settles: a boiling, ever-changing cloud.",
  },
  {
    name: "Pyroclastic",
    survive: range(4, 7),
    birth: range(6, 8),
    density: 0.15,
    description: "Dense, lava-like structures that keep churning.",
  },
  {
    name: "Builder",
    survive: [2, 6, 9],
    birth: [4, 6, 8, 9],
    density: 0.1,
    description: "Busy, foamy activity filling the whole space.",
  },
  {
    name: "Crystal",
    survive: range(0, 6),
    birth: [1, 3],
    density: 0.002,
    description: "A few seeds grow into pulsing crystals. Try a big universe.",
  },
  {
    name: "Bays 5766",
    survive: range(5, 7),
    birth: [6],
    density: 0.2,
    description: "Carter Bays' classic. Chaos settles into still lifes, and it supports gliders.",
  },
  {
    name: "Bays 4555",
    survive: [4, 5],
    birth: [5],
    density: 0.15,
    description: "Slowly decays into a handful of stable shapes.",
  },
];

export function toMask(counts: number[]): number {
  return counts.reduce((mask, n) => mask | (1 << n), 0);
}

/** Formats a list of counts compactly, like `5-7` or `6,7,9,12`. */
function formatCounts(counts: number[]): string {
  const sorted = [...new Set(counts)].sort((a, b) => a - b);
  const parts: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) {
      j++;
    }
    parts.push(j - i >= 2 ? `${sorted[i]}-${sorted[j]}` : sorted.slice(i, j + 1).join(","));
    i = j + 1;
  }
  return parts.join(",");
}

/** Formats a rule as `survive/birth`, for example `5-7/6`. */
export function formatRule(rule: Pick<Rule, "survive" | "birth">): string {
  return `${formatCounts(rule.survive)}/${formatCounts(rule.birth)}`;
}

function parseCounts(text: string): number[] | null {
  const counts: number[] = [];
  for (const part of text.split(",").map((p) => p.trim())) {
    if (part === "") {
      continue;
    }
    const match = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (match === null) {
      return null;
    }
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (from > to || to > 26) {
      return null;
    }
    counts.push(...range(from, to));
  }
  return counts;
}

/** Parses `survive/birth` notation, returns null when invalid. */
export function parseRule(text: string): Pick<Rule, "survive" | "birth"> | null {
  const halves = text.split("/");
  if (halves.length !== 2) {
    return null;
  }
  const survive = parseCounts(halves[0]);
  const birth = parseCounts(halves[1]);
  if (survive === null || birth === null || birth.length === 0) {
    return null;
  }
  return { survive, birth };
}
