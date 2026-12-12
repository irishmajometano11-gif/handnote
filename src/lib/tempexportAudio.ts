import {
  PIANO,
  noteFrequency,
  partialEnvelope,
  partialsFor,
  type PlayedNote,
} from "./audio";
import { NOTES, type NoteId } from "./notes";

export type CompositionStep = {
  notes: PlayedNote[]; // notes played together
  beats: number; // how long the step lasts
};

// Every exported file is exactly 10 minutes long
export const EXPORT_SECONDS = 10 * 60;

// 22.05 kHz keeps the 10-minute file around 25 MB
const SAMPLE_RATE = 22050;

const BLOCK = 16; // envelope is calculated every 16 samples (faster)

// One piano-style note, same sound as live playback
function addPianoNote(
  data: Float32Array,
  frequency: number,
  startSample: number,
  seconds: number
) {
  const length = Math.min(
    Math.round((seconds + 0.02) * SAMPLE_RATE),
    data.length - startSample
  );

  if (length <= 0) return;

  const release = PIANO.release;

  for (const p of partialsFor(frequency)) {
    const w = (2 * Math.PI * p.freq) / SAMPLE_RATE;

    let envPrev = partialEnvelope(0, p.amp, p.decay);

    for (let i = 0; i < length; i += BLOCK) {
      const envNext = partialEnvelope(
        (i + BLOCK) / SAMPLE_RATE,
        p.amp,
        p.decay
      );

      const end = Math.min(i + BLOCK, length);

      for (let j = i; j < end; j++) {
        const t = j / SAMPLE_RATE;

        let fade = 1;
        if (t >= seconds) fade = 0;
        else if (t > seconds - release) fade = (seconds - t) / release;

        const env = envPrev + (envNext - envPrev) * ((j - i) / BLOCK);

        data[startSample + j] +=
          Math.sin(w * j) * env * PIANO.level * fade;
      }

      envPrev = envNext;
    }
  }
}

function encodeWav(samples: Float32Array, scale: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeText(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, samples.length * 2, true);

  const pcm = new Int16Array(buffer, 44, samples.length);

  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i] * scale));
    pcm[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

// Accepts new notes ({ id, octave }) and older saved ones ("C")
function toPlayedNote(raw: any): PlayedNote | null {
  const id = (typeof raw === "string" ? raw : raw?.id ?? raw?.note) as NoteId;

  if (!NOTES[id]) {
    console.warn("Skipped unknown note:", raw);
    return null;
  }

  return { id, octave: raw?.octave ?? 0 };
}

export async function exportCompositionWav(
  steps: CompositionStep[],
  tempo: number,
  filename: string
): Promise<void> {
  // Let the "Preparing..." message appear first
  await new Promise((resolve) => setTimeout(resolve, 0));

  const beatSeconds = 60 / tempo;
  // File length = recording length, max 10 minutes
let elapsed = 0;
let totalSeconds = 0;

for (const step of steps) {
  const duration = step.beats * beatSeconds;
  const ring = Math.max(duration, PIANO.shortSeconds);

  totalSeconds = Math.max(totalSeconds, elapsed + ring);
  elapsed += duration;
}

totalSeconds = Math.min(totalSeconds, EXPORT_SECONDS);

const data = new Float32Array(Math.ceil(SAMPLE_RATE * totalSeconds));

  let time = 0;

  for (let s = 0; s < steps.length; s++) {
    const step = steps[s];
    const duration = step.beats * beatSeconds;
    const startSample = Math.round(time * SAMPLE_RATE);

    if (startSample >= data.length) break;

    // Same ring time as live playback
    const ring = Math.max(duration, PIANO.shortSeconds);

    for (const raw of step.notes) {
      const note = toPlayedNote(raw);
      if (note) {
        addPianoNote(data, noteFrequency(note), startSample, ring);
      }
    }

    time += duration;

    // Keep the page responsive on long compositions
    if (s % 20 === 19) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  // Keep chords from clipping
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    const value = Math.abs(data[i]);
    if (value > peak) peak = value;
  }

  const scale = peak > 0.95 ? 0.95 / peak : 1;

  const blob = encodeWav(data, scale);
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}