import { Fragment, useEffect, useRef, useState } from "react";

import { NOTES, type NoteId } from "../lib/notes";
import {
  PIANO,
  playNoteFor,
  noteKey,
  noteLabel,
  type PlayedNote,
  type SustainedNote,
} from "../lib/audio";
import {
  exportCompositionWav,
  type CompositionStep,
} from "../lib/tempexportAudio";

type CompositionModeProps = {
  activeNotes: PlayedNote[]; // notes currently held by the hands (duplicates allowed)
  active: boolean;
};

type SavedComposition = {
  id: string;
  name: string;
  steps: CompositionStep[];
  tempo: number;
  savedAt: string;
};

type PendingNote = {
  note: PlayedNote;
  start: number;
  end: number | null;
};

type PendingGroup = {
  startedAt: number;
  notes: PendingNote[];
};

type LiveNote = {
  note: PlayedNote;
  ms: number;
  beats: number;
};

const MAX_COMPOSITION_MS = 10 * 60 * 1000; // 10 minutes of composed music
const WARNING_MS = 9 * 60 * 1000 + 30 * 1000; // 9:30
const MAX_HOLD_MS = 15000; // sustain limit per note
const CHORD_WINDOW_MS = 350; // notes started within this time play together
const STORAGE_KEY = "handnote-saved-compositions";

// A breath mark is a silent step (no notes) that lasts half a beat, so it
// follows the tempo. Pressing the button twice gives a one-beat pause.
const BREATH_BEATS = 0.5;
const MAX_BREATH_IN_ROW = 5; // most breath marks allowed one after another

// How many breath marks would be in a row if one is inserted after "index"
function breathRunAround(steps: CompositionStep[], index: number): number {
  let run = 0;
  for (let k = index; k >= 0 && isBreath(steps[k]); k--) run++;
  for (let k = index + 1; k < steps.length && isBreath(steps[k]); k++) run++;
  return run;
}

function isBreath(step: CompositionStep): boolean {
  return step.notes.length === 0;
}

// localStorage holds about 5 million characters in most browsers
const STORAGE_LIMIT = 5 * 1024 * 1024;

const VALID_NOTES = Object.keys(NOTES) as NoteId[];

function isNoteId(value: unknown): value is NoteId {
  return VALID_NOTES.includes(value as NoteId);
}

// Accepts the new format ({ id, octave }) and the old format ("do")
function toPlayedNote(value: unknown): PlayedNote | null {
  if (isNoteId(value)) return { id: value, octave: 0 };

  if (value && typeof value === "object") {
    const item = value as { id?: unknown; octave?: unknown };
    const octave = item.octave;

    if (
      isNoteId(item.id) &&
      (octave === -1 || octave === 0 || octave === 1)
    ) {
      return { id: item.id, octave };
    }
  }

  return null;
}

function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

// Length of the composed music (sum of all note beats at the given tempo)
function compositionMs(steps: CompositionStep[], tempo: number): number {
  const beats = steps.reduce((sum, step) => sum + step.beats, 0);
  return beats * (60000 / tempo);
}

function countNotes(
  list: PlayedNote[]
): Map<string, { note: PlayedNote; count: number }> {
  const counts = new Map<string, { note: PlayedNote; count: number }>();

  for (const note of list) {
    const key = noteKey(note);
    const existing = counts.get(key);

    if (existing) existing.count++;
    else counts.set(key, { note, count: 1 });
  }

  return counts;
}

// Supports the new format (steps) and the old format (single notes)
function normalizeSteps(
  entry: Record<string, unknown>
): CompositionStep[] | null {
  if (Array.isArray(entry.steps)) {
    const steps: CompositionStep[] = [];

    for (const item of entry.steps) {
      if (!item || typeof item !== "object") return null;

      const step = item as { notes?: unknown; beats?: unknown };

      if (!Array.isArray(step.notes) || step.notes.length > 64) {
        return null;
      }

      // A breath mark has no notes and a short length
      if (step.notes.length === 0) {
        if (
          typeof step.beats !== "number" ||
          !Number.isFinite(step.beats) ||
          step.beats <= 0 ||
          step.beats > 8
        ) {
          return null;
        }

        steps.push({ notes: [], beats: step.beats });
        continue;
      }

      const notes: PlayedNote[] = [];

      for (const raw of step.notes) {
        const note = toPlayedNote(raw);
        if (!note) return null;
        notes.push(note);
      }

      if (
        typeof step.beats !== "number" ||
        !Number.isFinite(step.beats) ||
        step.beats < 1 ||
        step.beats > 1000
      ) {
        return null;
      }

      steps.push({ notes, beats: step.beats });
    }

    return steps;
  }

  if (Array.isArray(entry.notes)) {
    const steps: CompositionStep[] = [];

    for (const raw of entry.notes) {
      const note = toPlayedNote(raw);
      if (!note) return null;
      steps.push({ notes: [note], beats: 1 });
    }

    return steps;
  }

  return null;
}

function readSavedCompositions(): SavedComposition[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return [];

    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];

    const result: SavedComposition[] = [];

    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;

      const entry = item as Record<string, unknown>;
      const steps = normalizeSteps(entry);

      if (
        typeof entry.id !== "string" ||
        typeof entry.name !== "string" ||
        typeof entry.savedAt !== "string" ||
        typeof entry.tempo !== "number" ||
        !Number.isFinite(entry.tempo) ||
        entry.tempo < 60 ||
        entry.tempo > 1000 ||
        !steps
      ) {
        continue;
      }

      result.push({
        id: entry.id,
        name: entry.name,
        savedAt: entry.savedAt,
        tempo: entry.tempo,
        steps,
      });
    }

    return result;
  } catch (error) {
    console.error("Could not read saved compositions:", error);
    return [];
  }
}

function copySteps(steps: CompositionStep[]): CompositionStep[] {
  return steps.map((step) => ({
    notes: step.notes.map((note) => ({ ...note })),
    beats: step.beats,
  }));
}

// "Do + High Mi", "Do ×2"
function describeStep(step: CompositionStep): string {
  if (isBreath(step)) return "Breath mark ( , )";

  return Array.from(countNotes(step.notes).values())
    .map(({ note, count }) =>
      count > 1 ? `${noteLabel(note)} ×${count}` : noteLabel(note)
    )
    .join(" + ");
}

// Splits repeated notes into separate steps:
// [Do, Do] -> [Do], [Do]      [Do, Do, Mi] -> [Do, Mi], [Do]
function splitRepeats(notes: PendingNote[]): PendingNote[][] {
  const layers: PendingNote[][] = [];
  const seen = new Map<string, number>();

  for (const item of notes) {
    const key = noteKey(item.note);
    const index = seen.get(key) ?? 0;

    (layers[index] ??= []).push(item);
    seen.set(key, index + 1);
  }

  return layers;
}

export default function CompositionMode({
  activeNotes,
  active,
}: CompositionModeProps) {
  const [melody, setMelody] = useState<CompositionStep[]>([]);
  const [recording, setRecording] = useState(false);
  const [tempo, setTempo] = useState(100);
  const [playing, setPlaying] = useState(false);
  const [playIndex, setPlayIndex] = useState(0);

  // Music time of notes that are still being held (not saved yet)
  const [pendingMs, setPendingMs] = useState(0);
  const [liveNotes, setLiveNotes] = useState<LiveNote[]>([]);

  // Playback position (pauses when playback is paused)
  const [playPosMs, setPlayPosMs] = useState(0);

  const [message, setMessage] = useState(
    "Press Start Recording, then perform hand gestures."
  );

  const [compositionName, setCompositionName] = useState("");

  const [savedCompositions, setSavedCompositions] =
    useState<SavedComposition[]>(readSavedCompositions);

  const [currentCompositionId, setCurrentCompositionId] =
    useState<string | null>(null);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  const nextIndexRef = useRef(0);
  const stepStartRef = useRef(0);
  const melodyRef = useRef(melody);
  const tempoRef = useRef(tempo);
  const recordingRef = useRef(false);
  const warnedRef = useRef(false);

  // Notes currently sounding during playback (so Pause can silence them)
  const playVoicesRef = useRef<SustainedNote[]>([]);

  // Recording of held / simultaneous notes
  const pendingRef = useRef<PendingGroup[]>([]);
  const prevActiveRef = useRef<PlayedNote[]>([]);

  useEffect(() => {
    melodyRef.current = melody;
  }, [melody]);

  useEffect(() => {
    tempoRef.current = tempo;
  }, [tempo]);

  function setRecordingState(value: boolean) {
    recordingRef.current = value;
    setRecording(value);
  }

  function updateMelody(steps: CompositionStep[]) {
    melodyRef.current = steps;
    setMelody(steps);
  }

  function durationUpTo(index: number): number {
    return compositionMs(
      melodyRef.current.slice(0, index),
      tempoRef.current
    );
  }

  function silencePlaybackVoices() {
    playVoicesRef.current.forEach((voice) => voice.stop());
    playVoicesRef.current = [];
  }

  // silence = false lets the last note finish naturally at the end
  function stopPlayback(reset = false, silence = true) {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (silence) silencePlaybackVoices();

    setPlaying(false);

    if (reset) {
      nextIndexRef.current = 0;
      setPlayIndex(0);
      setPlayPosMs(0);
    }
  }

  // ---------- Recording (hands) ----------

  function startRecordedNote(note: PlayedNote, now: number) {
    let group = pendingRef.current[pendingRef.current.length - 1];

    if (!group || now - group.startedAt > CHORD_WINDOW_MS) {
      group = { startedAt: now, notes: [] };
      pendingRef.current.push(group);
    }

    group.notes.push({ note, start: now, end: null });
  }

  function endRecordedNote(note: PlayedNote, now: number) {
    const key = noteKey(note);

    for (const group of pendingRef.current) {
      const found = group.notes.find(
        (item) => noteKey(item.note) === key && item.end === null
      );

      if (found) {
        found.end = now;
        return;
      }
    }
  }

  // Turns finished groups into melody steps (in the order they started)
  function flushPending() {
    const beatMs = 60000 / tempoRef.current;
    const maxHoldBeats = Math.max(1, Math.round(MAX_HOLD_MS / beatMs));
    let usedMs = compositionMs(melodyRef.current, tempoRef.current);
    const added: CompositionStep[] = [];

    while (pendingRef.current.length > 0) {
      const head = pendingRef.current[0];

      if (head.notes.some((item) => item.end === null)) break;

      for (const layer of splitRepeats(head.notes)) {
        const holdMs = Math.max(
          ...layer.map((item) =>
            Math.min((item.end ?? item.start) - item.start, MAX_HOLD_MS)
          )
        );

        // Never go past the 10 minute limit
        const allowed = Math.floor(
          (MAX_COMPOSITION_MS - usedMs) / beatMs + 1e-9
        );

        if (allowed < 1) break;

        const beats = Math.min(
          maxHoldBeats,
          allowed,
          Math.max(1, Math.floor(holdMs / beatMs))
        );

        added.push({
          notes: layer.map((item) => ({ ...item.note })),
          beats,
        });

        usedMs += beats * beatMs;
      }

      pendingRef.current.shift();
    }

    if (added.length > 0) {
      updateMelody([...melodyRef.current, ...added]);
      setMessage(`${added.map(describeStep).join(", ")} added.`);
    }

    // No room left for another beat: stop recording
    if (MAX_COMPOSITION_MS - usedMs < beatMs - 1e-6) {
      pendingRef.current = [];
      setRecordingState(false);
      setMessage("10:00 limit reached. Recording stopped.");
    }
  }

  // Close anything still being held and save it
  function finishPending() {
    const now = performance.now();

    for (const group of pendingRef.current) {
      for (const item of group.notes) {
        if (item.end === null) item.end = now;
      }
    }

    flushPending();
    pendingRef.current = [];
  }

  // React to the notes the hands are holding
  useEffect(() => {
    const previous = prevActiveRef.current;
    prevActiveRef.current = activeNotes;

    if (!active || !recordingRef.current) return;

    const now = performance.now();

    const before = countNotes(previous);
    const after = countNotes(activeNotes);

    const keys = new Set<string>([...before.keys(), ...after.keys()]);

    for (const key of keys) {
      const b = before.get(key)?.count ?? 0;
      const a = after.get(key)?.count ?? 0;
      const note = (after.get(key) ?? before.get(key))!.note;

      for (let i = b; i < a; i++) startRecordedNote(note, now);
      for (let i = a; i < b; i++) endRecordedNote(note, now);
    }

    flushPending();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNotes]);

  // While recording: live beat bars, 9:30 warning, 10:00 stop.
  // The timer only moves when notes are being played.
  useEffect(() => {
    if (!recording) {
      setLiveNotes([]);
      setPendingMs(0);
      return;
    }

    const id = setInterval(() => {
      const now = performance.now();
      const beatMs = 60000 / tempoRef.current;

      const held: LiveNote[] = [];
      let pendingTotal = 0;

      for (const group of pendingRef.current) {
        for (const layer of splitRepeats(group.notes)) {
          let layerHold = 0;

          for (const item of layer) {
            const ms = Math.min(
              (item.end ?? now) - item.start,
              MAX_HOLD_MS
            );

            layerHold = Math.max(layerHold, ms);

            if (item.end === null) {
              held.push({
                note: item.note,
                ms,
                beats: Math.max(1, Math.floor(ms / beatMs)),
              });
            }
          }

          pendingTotal +=
            Math.max(1, Math.floor(layerHold / beatMs)) * beatMs;
        }
      }

      setLiveNotes(held);
      setPendingMs(pendingTotal);

      const total =
        compositionMs(melodyRef.current, tempoRef.current) +
        pendingTotal;

      if (total < WARNING_MS) {
        warnedRef.current = false;
      } else if (!warnedRef.current) {
        warnedRef.current = true;
        setMessage(
          "⚠ 30 seconds of composition left. Recording stops automatically at 10:00."
        );
      }

      if (total >= MAX_COMPOSITION_MS - 1e-6) {
        finishPending();
        setRecordingState(false);
        setMessage("10:00 limit reached. Recording stopped.");
      }
    }, 100);

    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording]);

  // Playback position clock
  useEffect(() => {
    if (!playing) return;

    const id = setInterval(() => {
      const steps = melodyRef.current;
      const index = nextIndexRef.current - 1;

      if (index < 0 || index >= steps.length) return;

      const beatMs = 60000 / tempoRef.current;
      const stepMs = steps[index].beats * beatMs;

      setPlayPosMs(
        durationUpTo(index) +
          Math.min(performance.now() - stepStartRef.current, stepMs)
      );
    }, 100);

    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  // Leaving Composition: stop everything (including sound)
  useEffect(() => {
    if (!active) {
      pendingRef.current = [];
      setRecordingState(false);
      stopPlayback(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // ---------- Playback (does NOT stop recording) ----------

  function scheduleNextNote() {
    const steps = melodyRef.current;
    const index = nextIndexRef.current;

    if (index >= steps.length) {
      // Finished naturally: let the last note ring out
      stopPlayback(true, false);
      setMessage("Playback completed.");
      return;
    }

    const step = steps[index];
    const beatMs = (60 / tempoRef.current) * 1000;

    // A breath mark is not a cut: the note before it keeps ringing and fades
    // naturally through the breath, so it sounds like a breath and not a stop
    let ringBeats = step.beats;
    for (let k = index + 1; k < steps.length && isBreath(steps[k]); k++) {
      ringBeats += steps[k].beats;
    }

    const ringSeconds = Math.max(
      (ringBeats * beatMs) / 1000,
      PIANO.shortSeconds
    );

    const handles = step.notes.map((note) =>
      playNoteFor(note.id, note.octave, ringSeconds)
    );

    // Remember recent notes so Pause can silence them
    playVoicesRef.current = [
      ...playVoicesRef.current,
      ...handles,
    ].slice(-128);

    stepStartRef.current = performance.now();
    setPlayIndex(index);
    nextIndexRef.current = index + 1;

    timerRef.current = setTimeout(
      scheduleNextNote,
      step.beats * beatMs
    );
  }

  function startPlayback() {
    if (melodyRef.current.length === 0) {
      setMessage("Record some notes before playing.");
      return;
    }

    if (playing) return;

    setPlaying(true);
    setMessage(
      recordingRef.current
        ? "Playing your composition. Recording is still active."
        : "Playing your composition..."
    );
    scheduleNextNote();
  }

  function pausePlayback() {
    // Resume will replay the step that was interrupted
    nextIndexRef.current = Math.max(0, nextIndexRef.current - 1);

    stopPlayback(); // also silences all sounding notes
    setPlayPosMs(durationUpTo(nextIndexRef.current));
    setMessage("Playback paused.");
  }

  function restartPlayback() {
    stopPlayback(true);

    if (melodyRef.current.length === 0) {
      setMessage("Record some notes before playing.");
      return;
    }

    nextIndexRef.current = 0;
    setPlayIndex(0);
    setPlayPosMs(0);
    setPlaying(true);
    setMessage(
      recordingRef.current
        ? "Playing from the beginning. Recording is still active."
        : "Playing from the beginning..."
    );

    scheduleNextNote();
  }

  // Stop/Resume recording keeps the composition and its timer
  function toggleRecording() {
    if (recording) {
      finishPending();
      setRecordingState(false);
      setMessage("Recording paused. Your composition time is kept.");
      return;
    }

    const beatMs = 60000 / tempoRef.current;
    const used = compositionMs(melodyRef.current, tempoRef.current);

    if (MAX_COMPOSITION_MS - used < beatMs - 1e-6) {
      setMessage(
        "The 10:00 limit is reached. Undo or clear notes to record more."
      );
      return;
    }

    pendingRef.current = [];
    setRecordingState(true);
    setMessage(
      melodyRef.current.length > 0
        ? "Recording resumed. New notes are added to the end."
        : "Recording active. Show 👍 to start recognition. One hand shows a note; the other hand sets the pitch (thumb + index = higher, thumb + index + middle = lower)."
    );
  }

  function undoNote() {
    stopPlayback(true);

    const last = melodyRef.current[melodyRef.current.length - 1];
    updateMelody(melodyRef.current.slice(0, -1));
    setMessage(
      last && isBreath(last) ? "Last breath mark removed." : "Last note removed."
    );
  }

  // Inserts a breath mark right after the step at the given position.
  // Recording is not interrupted, so the composer can keep making gestures.
  function insertBreathAfter(index: number) {
    if (playing) stopPlayback(true);

    const steps = melodyRef.current;

    if (breathRunAround(steps, index) >= MAX_BREATH_IN_ROW) {
      setMessage(`You can add up to ${MAX_BREATH_IN_ROW} breath marks in a row.`);
      return;
    }

    const beatMs = 60000 / tempoRef.current;
    const used = compositionMs(steps, tempoRef.current);

    if (MAX_COMPOSITION_MS - used < BREATH_BEATS * beatMs - 1e-6) {
      setMessage("The 10:00 limit is reached. No room for a breath mark.");
      return;
    }

    updateMelody([
      ...steps.slice(0, index + 1),
      { notes: [], beats: BREATH_BEATS },
      ...steps.slice(index + 1),
    ]);
    setMessage(`Breath mark added after step ${index + 1}.`);
  }

  // Removes one breath mark from the melody
  function removeBreathAt(index: number) {
    if (playing) stopPlayback(true);

    const steps = melodyRef.current;
    if (!steps[index] || !isBreath(steps[index])) return;

    updateMelody([...steps.slice(0, index), ...steps.slice(index + 1)]);
    setMessage("Breath mark removed.");
  }

  // Adds a short silent pause (breath mark) at the end of the melody
  function addBreathMark() {
    if (playing) stopPlayback(true);

    // Save any note that is still being held so the order stays correct
    if (recordingRef.current) finishPending();

    const beatMs = 60000 / tempoRef.current;
    const used = compositionMs(melodyRef.current, tempoRef.current);

    if (melodyRef.current.length === 0) {
      setMessage("Add at least one note before a breath mark.");
      return;
    }

    if (
      breathRunAround(melodyRef.current, melodyRef.current.length - 1) >=
      MAX_BREATH_IN_ROW
    ) {
      setMessage(`You can add up to ${MAX_BREATH_IN_ROW} breath marks in a row.`);
      return;
    }

    if (MAX_COMPOSITION_MS - used < BREATH_BEATS * beatMs - 1e-6) {
      setMessage("The 10:00 limit is reached. No room for a breath mark.");
      return;
    }

    updateMelody([
      ...melodyRef.current,
      { notes: [], beats: BREATH_BEATS },
    ]);
    setMessage("Breath mark added. Press it again for a longer pause.");
  }

  function clearMelody() {
    stopPlayback(true);
    pendingRef.current = [];
    setRecordingState(false);
    updateMelody([]);
    setCurrentCompositionId(null);
    setCompositionName("");
    setMessage("Composition cleared.");
  }

  function persistCompositions(compositions: SavedComposition[]) {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(compositions)
      );

      setSavedCompositions(compositions);
      return true;
    } catch (error) {
      console.error("Could not save compositions:", error);
      setMessage(
        "Saving failed. Check your browser storage settings."
      );
      return false;
    }
  }

  // Download an individual saved composition as a 10:00 WAV file.
  async function handleDownloadSavedComposition(
    composition: SavedComposition
  ) {
    if (composition.steps.length === 0) {
      setMessage("This composition has no notes to export.");
      return;
    }

    try {
      const length = formatTime(
        compositionMs(composition.steps, composition.tempo)
      );

      setMessage(
        `Preparing "${composition.name}" (${length} audio file)...`
      );

      const safeName = composition.name
        .trim()
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, "")
        .replace(/\s+/g, "-")
        .slice(0, 60);

      const filename = `HandNote-${
        safeName || "Composition"
      }.wav`;

      await exportCompositionWav(
        composition.steps,
        composition.tempo,
        filename
      );

      setMessage(`"${composition.name}" exported successfully!`);
    } catch (error) {
      console.error("Audio export failed:", error);
      setMessage("Unable to export audio. Please try again.");
    }
  }

  function saveComposition() {
    if (melodyRef.current.length === 0) {
      setMessage("Record some notes before saving.");
      return;
    }

    const name = compositionName.trim();

    if (!name) {
      setMessage("Please enter a composition name.");
      return;
    }

    const existing = savedCompositions.find(
      (item) => item.id === currentCompositionId
    );

    const composition: SavedComposition = {
      id: existing?.id ?? crypto.randomUUID(),
      name,
      steps: copySteps(melodyRef.current),
      tempo,
      savedAt: new Date().toISOString(),
    };

    const updated = existing
      ? savedCompositions.map((item) =>
          item.id === existing.id ? composition : item
        )
      : [composition, ...savedCompositions];

    if (persistCompositions(updated)) {
      setCurrentCompositionId(composition.id);
      setCompositionName(""); // clear the name box after saving
      setMessage(`"${name}" saved successfully.`);
    }
  }

  function loadComposition(composition: SavedComposition) {
    stopPlayback(true);
    pendingRef.current = [];
    setRecordingState(false);

    updateMelody(copySteps(composition.steps));
    setTempo(composition.tempo);
    tempoRef.current = composition.tempo;
    setCompositionName(composition.name);
    setCurrentCompositionId(composition.id);

    setMessage(`"${composition.name}" loaded successfully.`);
  }

  function deleteComposition(id: string) {
    const composition = savedCompositions.find(
      (item) => item.id === id
    );

    if (!composition) return;

    const confirmed = window.confirm(
      `Delete "${composition.name}"? This cannot be undone.`
    );

    if (!confirmed) return;

    const updated = savedCompositions.filter(
      (item) => item.id !== id
    );

    if (persistCompositions(updated)) {
      if (currentCompositionId === id) {
        setCurrentCompositionId(null);
      }

      setMessage(`"${composition.name}" deleted.`);
    }
  }

  function newComposition() {
    stopPlayback(true);
    pendingRef.current = [];
    setRecordingState(false);
    updateMelody([]);
    setTempo(100);
    tempoRef.current = 100;
    setCompositionName("");
    setCurrentCompositionId(null);
    setMessage("New composition started.");
  }

  // Clean up timers and sound on unmount.
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }

      playVoicesRef.current.forEach((voice) => voice.stop());
      playVoicesRef.current = [];
    };
  }, []);

  // Composition time = length of the music (silence does not count)
  const savedMs = compositionMs(melody, tempo);
  const composedMs = savedMs + pendingMs;
  const timePercent = Math.min(
    100,
    (composedMs / MAX_COMPOSITION_MS) * 100
  );
  const nearLimit = composedMs >= WARNING_MS;

  // Slowest tempo that keeps the current notes within 10:00
  const totalBeats = melody.reduce(
    (sum, step) => sum + step.beats,
    0
  );
  const minTempo = Math.min(
    1000,
    Math.max(60, Math.ceil(totalBeats / 10 / 5) * 5)
  );

  // How much of the browser storage the saved compositions use (approximate)
  const usedChars = savedCompositions.length
    ? JSON.stringify(savedCompositions).length
    : 0;
  const storagePercent = Math.min(100, (usedChars / STORAGE_LIMIT) * 100);
  const storageColor =
    storagePercent >= 90 ? "#f87171" : storagePercent >= 70 ? "#fbbf24" : "#2EE6A6";

  return (
    <section className="composition-panel">
      <div className="composition-header">
        <h2>Composition Mode</h2>

        <button
          className={`composition-record-button ${
            recording ? "recording" : ""
          }`}
          onClick={toggleRecording}
        >
          {recording
            ? "■ Pause Recording"
            : melody.length > 0
              ? "● Resume Recording"
              : "● Start Recording"}
        </button>
      </div>

      {/* Composition time (10 minute limit) */}
      <div
        style={{
          margin: "12px 0",
          padding: 12,
          borderRadius: 12,
          background: "rgba(255,255,255,0.06)",
          border: "1px solid rgba(255,255,255,0.12)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontWeight: 600,
            marginBottom: 8,
          }}
        >
          <span>
            {recording ? "● Recording" : "Composition time"}
          </span>

          <span style={{ color: nearLimit ? "#fbbf24" : "inherit" }}>
            {formatTime(composedMs)} /{" "}
            {formatTime(MAX_COMPOSITION_MS)}
          </span>
        </div>

        <div
          style={{
            height: 8,
            borderRadius: 999,
            background: "rgba(255,255,255,0.12)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: `${timePercent}%`,
              height: "100%",
              background: nearLimit ? "#fbbf24" : "#2EE6A6",
              transition: "width 0.1s linear",
            }}
          />
        </div>

        {nearLimit && (
          <p
            role="alert"
            style={{
              margin: "10px 0 0",
              color: "#fbbf24",
              fontWeight: 600,
            }}
          >
            {composedMs >= MAX_COMPOSITION_MS - 1
              ? "10:00 limit reached."
              : "⚠ Less than 30 seconds of composition left. Recording stops automatically at 10:00."}
          </p>
        )}

        {/* Live beat counter for held gestures */}
        {recording && (
          <div style={{ marginTop: 12 }}>
            {liveNotes.length === 0 ? (
              <p style={{ margin: 0, opacity: 0.7, fontSize: 14 }}>
                Hold a gesture to see its beats here.
              </p>
            ) : (
              <div style={{ display: "grid", gap: 8 }}>
                {liveNotes.map((live, index) => (
                  <div key={index}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: 14,
                        marginBottom: 4,
                      }}
                    >
                      <strong>{noteLabel(live.note)}</strong>

                      <span>
                        {live.beats}{" "}
                        {live.beats === 1 ? "beat" : "beats"} ·{" "}
                        {(live.ms / 1000).toFixed(1)}s
                      </span>
                    </div>

                    <div
                      style={{
                        height: 10,
                        borderRadius: 999,
                        background: "rgba(255,255,255,0.12)",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          width: `${Math.min(
                            100,
                            (live.ms / MAX_HOLD_MS) * 100
                          )}%`,
                          height: "100%",
                          background: "#FF6B5B",
                          transition: "width 0.1s linear",
                        }}
                      />
                    </div>
                  </div>
                ))}

                <small style={{ opacity: 0.7 }}>
                  A held note sounds for up to 15 seconds.
                </small>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Melody timeline */}
      <div className="composition-timeline">
        <div className="composition-section-heading">
          <h3>My Melody</h3>
          <span>
            {melody.filter((step) => !isBreath(step)).length} notes
            {melody.some(isBreath)
              ? ` · ${melody.filter(isBreath).length} breath`
              : ""}
          </span>
        </div>

        {melody.length === 0 ? (
          <div className="composition-empty">
            <span>♫</span>
            <p>No notes recorded yet.</p>
          </div>
        ) : (
          <div className="composition-notes">
            {melody.map((step, index) => (
              <Fragment key={index}>
                <div
                  className={`composition-note ${
                    isBreath(step) ? "breath" : ""
                  } ${playing && index === playIndex ? "playing" : ""}`}
                >
                  <small>
                    {index + 1}
                    {step.beats > 1 ? ` · ${step.beats} beats` : ""}
                  </small>
                  <strong>{isBreath(step) ? "," : describeStep(step)}</strong>
                  {isBreath(step) && (
                    <button
                      type="button"
                      title="Remove this breath mark"
                      aria-label={`Remove breath mark ${index + 1}`}
                      onClick={() => removeBreathAt(index)}
                      style={{
                        width: "auto",
                        height: "auto",
                        minWidth: 0,
                        margin: 0,
                        padding: "0 2px",
                        border: "none",
                        background: "transparent",
                        boxShadow: "none",
                        color: "inherit",
                        fontSize: 11,
                        lineHeight: 1,
                        opacity: 0.7,
                        cursor: "pointer",
                      }}
                    >
                      ×
                    </button>
                  )}
                </div>

                {/* "+" after a note adds a breath mark right after it */}
                {!(melody[index + 1] && isBreath(melody[index + 1])) &&
                  breathRunAround(melody, index) < MAX_BREATH_IN_ROW && (
                    <button
                      type="button"
                      title="Add a breath mark here"
                      aria-label={`Add a breath mark after step ${index + 1}`}
                      onClick={() => insertBreathAfter(index)}
                      style={{
                        alignSelf: "center",
                        width: "auto",
                        height: "auto",
                        minWidth: 0,
                        padding: "0 3px",
                        margin: 0,
                        border: "none",
                        background: "transparent",
                        boxShadow: "none",
                        borderRadius: 0,
                        fontSize: 14,
                        lineHeight: 1,
                        color: "inherit",
                        opacity: 0.6,
                        cursor: "pointer",
                      }}
                    >
                      +
                    </button>
                  )}
              </Fragment>
            ))}
          </div>
        )}
      </div>

      {/* Tempo (locked while recording so the timer stays accurate) */}
      <div className="composition-tempo">
        <div className="composition-section-heading">
          <h3>Playback Tempo</h3>
          <strong>{tempo} BPM</strong>
        </div>

        <input
          type="range"
          min={minTempo}
          max="1000"
          step="5"
          value={tempo}
          disabled={recording}
          onChange={(event) =>
            setTempo(Number(event.target.value))
          }
          aria-label="Playback tempo"
        />

        <div className="composition-tempo-labels">
          <span>Slow · {minTempo} BPM</span>
          <span>Fast · 1000 BPM</span>
        </div>

        {recording && (
          <small style={{ opacity: 0.7 }}>
            Tempo is locked while recording.
          </small>
        )}
      </div>

      {/* Playback controls */}
      <div className="composition-controls">
        <button
          onClick={startPlayback}
          disabled={playing || !melody.length}
        >
          ▶ {playIndex > 0 ? "Resume" : "Play"}
        </button>

        <button onClick={pausePlayback} disabled={!playing}>
          ⏸ Pause
        </button>

        <button
          onClick={restartPlayback}
          disabled={!melody.length}
        >
          ↻ Restart
        </button>
      </div>

      <p style={{ margin: "8px 0 0", fontSize: 14, opacity: 0.8 }}>
        Playback: {formatTime(playPosMs)} / {formatTime(savedMs)}
      </p>

      {/* Edit controls */}
      <div className="composition-edit-controls">
        <button onClick={undoNote} disabled={!melody.length}>
          ↶ Undo Last
        </button>

        <button
          onClick={addBreathMark}
          disabled={
            !melody.length ||
            breathRunAround(melody, melody.length - 1) >= MAX_BREATH_IN_ROW
          }
        >
          Breath Mark ( , )
        </button>

        <button onClick={clearMelody} disabled={!melody.length}>
          Clear Composition
        </button>
      </div>

      {/* Save composition */}
      <div className="composition-save-section">
        <div className="composition-section-heading">
          <h3>Save Composition</h3>
        </div>

        <div className="composition-save-row">
          <input
            type="text"
            value={compositionName}
            maxLength={60}
            placeholder="Enter composition name..."
            aria-label="Composition name"
            onChange={(event) =>
              setCompositionName(event.target.value)
            }
          />

          <button
            onClick={saveComposition}
            disabled={!melody.length}
          >
            Save
          </button>
        </div>

        {currentCompositionId && (
          <p className="composition-save-hint">Saving updates.</p>
        )}

        <button
          className="composition-new-button"
          onClick={newComposition}
        >
          + New Composition
        </button>
      </div>

      {/* Saved compositions */}
      <div className="composition-library">
        <div className="composition-section-heading">
          <h3>My Compositions</h3>
          <span>{savedCompositions.length} saved</span>
        </div>

        {/* Browser storage meter */}
        <div style={{ marginBottom: 12, fontSize: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
            <span>Browser storage used</span>
            <span>
              {(usedChars / 1024).toFixed(1)} KB of about 5 MB (
              {storagePercent.toFixed(1)}%)
            </span>
          </div>

          <div
            role="progressbar"
            aria-label="Browser storage used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(storagePercent)}
            style={{
              height: 8,
              borderRadius: 999,
              background: "rgba(255,255,255,0.12)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${storagePercent}%`,
                height: "100%",
                background: storageColor,
              }}
            />
          </div>

          {storagePercent >= 90 && (
            <p role="alert" style={{ margin: "8px 0 0", color: "#f87171" }}>
              ⚠ Storage is almost full. Download and delete old compositions.
            </p>
          )}
        </div>

        {savedCompositions.length === 0 ? (
          <p className="composition-library-empty">
            No saved compositions yet.
          </p>
        ) : (
          <div className="composition-library-list">
            {savedCompositions.map((composition) => (
              <div
                className="composition-library-item"
                key={composition.id}
              >
                <div className="composition-library-info">
                  <strong>{composition.name}</strong>

                  <span>
                    {composition.steps.filter((step) => !isBreath(step)).length} notes ·{" "}
                    {composition.tempo} BPM
                  </span>

                  <small>
                    Saved{" "}
                    {new Date(
                      composition.savedAt
                    ).toLocaleDateString()}
                  </small>
                </div>

                <div className="composition-library-actions">
                  <button
                    onClick={() => loadComposition(composition)}
                  >
                    Load
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadSavedComposition(composition)
                    }
                  >
                    ↓ Download
                  </button>

                  <button
                    className="composition-delete-button"
                    onClick={() =>
                      deleteComposition(composition.id)
                    }
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <p
        className="composition-message"
        role="status"
        aria-live="polite"
      >
        {message}
      </p>
    </section>
  );
}