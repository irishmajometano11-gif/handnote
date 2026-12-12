import type { NoteId } from "./notes";

type Pt = { x: number; y: number };

export type PitchGesture = "higher" | "lower";

// Finger indexes: 0 = Thumb, 1 = Index, 2 = Middle, 3 = Ring, 4 = Pinky
export const FINGER_NAMES = ["Thumb", "Index", "Middle", "Ring", "Pinky"];

const NOTE_PATTERNS: Record<NoteId, number[]> = {
  do: [1],
  re: [1, 2],
  mi: [1, 2, 3],
  fa: [1, 2, 3, 4],
  sol: [0, 4],
  la: [0, 1, 4],
  ti: [2, 3, 4],
  highDo: [4],
};

const PITCH_PATTERNS: Record<PitchGesture, number[]> = {
  higher: [0, 1],
  lower: [0, 1, 2],
};

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const palmSize = (h: Pt[]) => dist(h[0], h[9]) || 1;

// Index, middle, ring, pinky: raised only when clearly straight and
// reaching away from the wrist. A relaxed, half-curled finger counts as folded.
function isFingerUp(h: Pt[], mcp: number, pip: number, dip: number, tip: number): boolean {
  const length =
    dist(h[mcp], h[pip]) + dist(h[pip], h[dip]) + dist(h[dip], h[tip]);
  const straight = dist(h[mcp], h[tip]) / (length || 1); // 1 = perfectly straight
  const reach = dist(h[tip], h[0]) / (dist(h[mcp], h[0]) || 1);

  return straight > 0.8 && reach > 1.3;
}

// Thumb: straight and sticking out from the palm.
// Distance based, so it works the same for the left or right hand.
function isThumbUp(h: Pt[]): boolean {
  const length = dist(h[2], h[3]) + dist(h[3], h[4]);
  const straight = dist(h[2], h[4]) / (length || 1);
  const spread = dist(h[4], h[5]) / palmSize(h);

  return straight > 0.75 && spread > 0.75;
}

export function getRaisedFingers(h: Pt[]): number[] {
  const up: number[] = [];

  if (isThumbUp(h)) up.push(0);
  if (isFingerUp(h, 5, 6, 7, 8)) up.push(1);
  if (isFingerUp(h, 9, 10, 11, 12)) up.push(2);
  if (isFingerUp(h, 13, 14, 15, 16)) up.push(3);
  if (isFingerUp(h, 17, 18, 19, 20)) up.push(4);

  return up;
}

function same(a: number[], b: number[]) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

// Which note is this hand showing? (left or right hand, both work)
export function recognizeGesture(h: Pt[]): NoteId | null {
  const raised = getRaisedFingers(h);

  for (const id of Object.keys(NOTE_PATTERNS) as NoteId[]) {
    if (same(raised, NOTE_PATTERNS[id])) return id;
  }

  return null;
}

// Is this hand showing a pitch gesture?
export function recognizePitchGesture(h: Pt[]): PitchGesture | null {
  const raised = getRaisedFingers(h);

  if (same(raised, PITCH_PATTERNS.higher)) return "higher";
  if (same(raised, PITCH_PATTERNS.lower)) return "lower";

  return null;
}

// Thumbs up = start, thumbs down = stop (only the thumb is out)
export function recognizeControlGesture(h: Pt[]): "start" | "stop" | null {
  if (!same(getRaisedFingers(h), [0])) return null;

  const rise = (h[0].y - h[4].y) / palmSize(h); // positive = thumb above wrist

  if (rise > 0.7) return "start";
  if (rise < -0.7) return "stop";

  return null;
}