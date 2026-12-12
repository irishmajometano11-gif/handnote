import { NOTES, type NoteId } from "./notes";

let audioContext: AudioContext | null = null;

// Enable or resume the audio context
export async function enableAudio() {
  audioContext ??= new AudioContext();

  if (audioContext.state !== "running") {
    await audioContext.resume();
  }
}
// Unlock sound on the first click / tap / key press anywhere on the page
if (typeof window !== "undefined") {
  const unlock = () => {
    void enableAudio();
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };

  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
}

// -1 = one octave lower, 0 = normal, 1 = one octave higher
export type Octave = -1 | 0 | 1;

export type PlayedNote = { id: NoteId; octave: Octave };

export type SustainedNote = {
  stop: () => void;
};

const SILENT: SustainedNote = { stop() {} };

export function noteKey(note: PlayedNote): string {
  return `${note.id}|${note.octave}`;
}

export function noteFrequency(note: PlayedNote): number {
  return NOTES[note.id].frequency * Math.pow(2, note.octave);
}

export function noteLabel(note: PlayedNote): string {
  const name = NOTES[note.id].name;

  if (note.octave > 0) {
    return name.startsWith("High") ? `${name} ↑` : `High ${name}`;
  }

  if (note.octave < 0) {
    return name.startsWith("High")
      ? name.replace(/^High\s*/, "")
      : `Low ${name}`;
  }

  return name;
}

// ---------- Synthesized piano-style sound ----------
// Several harmonics, a fast "hammer" attack, and a natural decay where the
// higher harmonics fade faster (so the tone gets softer and rounder).
// These same numbers are used by the WAV export so both sound alike.

export const PIANO = {
  level: 0.11, // overall volume
  attack: 0.006, // seconds
  release: 0.12, // fade-out at the end of a note
  shortSeconds: 1.0, // how long a short note rings
  maxPartialHz: 9000, // skip harmonics above this
  stage1Target: 0.4, // first (fast) decay settles at 40%
  stage1Tau: 0.45,
  stage2Start: 1.2, // seconds
  stage2Target: 0.15, // then a slow decay toward 15%
  stage2Tau: 10,
};

const HARMONICS = [
  { ratio: 1, amp: 1.0, decay: 1.0 },
  { ratio: 2, amp: 0.55, decay: 0.7 },
  { ratio: 3, amp: 0.32, decay: 0.5 },
  { ratio: 4, amp: 0.2, decay: 0.38 },
  { ratio: 5, amp: 0.11, decay: 0.3 },
  { ratio: 6, amp: 0.06, decay: 0.25 },
];

export type PianoPartial = { freq: number; amp: number; decay: number };

export function partialsFor(frequency: number): PianoPartial[] {
  const result: PianoPartial[] = [];

  for (const h of HARMONICS) {
    // tiny stretch of the upper harmonics, like a real piano string
    const freq =
      frequency * h.ratio * Math.sqrt(1 + 0.0003 * h.ratio * h.ratio);

    if (freq > PIANO.maxPartialHz) break;

    result.push({ freq, amp: h.amp, decay: h.decay });
  }

  return result;
}

// Loudness of one harmonic, t seconds after the key is pressed
export function partialEnvelope(
  t: number,
  amp: number,
  decay: number
): number {
  if (t < 0) return 0;
  if (t < PIANO.attack) return amp * (t / PIANO.attack);

  const target1 = amp * PIANO.stage1Target;
  const tau1 = PIANO.stage1Tau * decay;
  const stage1 = (time: number) =>
    target1 + (amp - target1) * Math.exp(-(time - PIANO.attack) / tau1);

  if (t < PIANO.stage2Start) return stage1(t);

  const target2 = amp * PIANO.stage2Target;
  const tau2 = PIANO.stage2Tau * decay;

  return (
    target2 +
    (stage1(PIANO.stage2Start) - target2) *
      Math.exp(-(t - PIANO.stage2Start) / tau2)
  );
}

// Start one piano-style note. It sounds for holdSeconds,
// or until stop() is called (whichever comes first).
function startVoice(
  frequency: number,
  holdSeconds: number
): SustainedNote {
  if (!audioContext || audioContext.state !== "running") return SILENT;

  const ctx = audioContext;
  const start = ctx.currentTime;
  const endAt = start + Math.max(holdSeconds, 0.1);

  const master = ctx.createGain();
  master.gain.setValueAtTime(PIANO.level, start);
  master.gain.setValueAtTime(
    PIANO.level,
    Math.max(endAt - PIANO.release, start)
  );
  master.gain.linearRampToValueAtTime(0, endAt);
  master.connect(ctx.destination);

  const oscillators: OscillatorNode[] = [];

  for (const p of partialsFor(frequency)) {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();

    oscillator.type = "sine";
    oscillator.frequency.value = p.freq;

    const g = gain.gain;
    g.setValueAtTime(0, start);
    g.linearRampToValueAtTime(p.amp, start + PIANO.attack);
    g.setTargetAtTime(
      p.amp * PIANO.stage1Target,
      start + PIANO.attack,
      PIANO.stage1Tau * p.decay
    );
    g.setTargetAtTime(
      p.amp * PIANO.stage2Target,
      start + PIANO.stage2Start,
      PIANO.stage2Tau * p.decay
    );

    oscillator.connect(gain);
    gain.connect(master);

    oscillator.start(start);
    oscillator.stop(endAt + 0.05);

    oscillators.push(oscillator);
  }

  if (oscillators.length > 0) {
    oscillators[0].onended = () => master.disconnect();
  }

  let stopped = false;

  return {
    stop() {
      if (stopped) return;
      stopped = true;

      const t = ctx.currentTime;
      if (t >= endAt) return; // already finished on its own

      const current = master.gain.value;

      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(current, t);
      master.gain.linearRampToValueAtTime(0, t + 0.08);

      for (const oscillator of oscillators) {
        try {
          oscillator.stop(t + 0.1);
        } catch {
          // already stopped
        }
      }
    },
  };
}

// Short note (Learn, Practice)
export function playNote(
  note: NoteId,
  octave: Octave = 0
): SustainedNote {
  return playNoteFor(note, octave, PIANO.shortSeconds);
}

// Note that is held for a fixed time (composition playback)
export function playNoteFor(
  note: NoteId,
  octave: Octave,
  seconds: number
): SustainedNote {
  return startVoice(noteFrequency({ id: note, octave }), seconds);
}

// Note that keeps sounding until stop() is called,
// or until maxSeconds has passed (automatic cut-off).
export function startSustainedNote(
  note: NoteId,
  octave: Octave = 0,
  maxSeconds = 15
): SustainedNote {
  return startVoice(noteFrequency({ id: note, octave }), maxSeconds);
}

// Automatically enable sound and play a homepage note
export async function playHomeNote(note: NoteId) {
  try {
    await enableAudio();
    playNote(note);
  } catch (error) {
    console.error("Unable to play homepage note:", error);
  }
}