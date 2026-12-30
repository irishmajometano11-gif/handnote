import { useEffect, useRef, useState } from "react";
import { NOTES, type NoteId } from "../lib/notes";
import {
  enableAudio,
  noteLabel,
  playNoteFor,
  type Octave,
  type SustainedNote,
} from "../lib/audio";
import { PASS_ACCURACY, trackerSound, type Song } from "../lib/songs";
import HandGestureGuide from "./HandGestureGuide";

type Props = {
  detectedNote: NoteId | null;
  detectedOctave: Octave;
  gestureEvent: number;
  active: boolean;
  song: Song;
  onFinish: (accuracy: number) => void;
};

const pitchName = (octave: Octave) => (octave > 0 ? "High" : octave < 0 ? "Low" : "Normal");

export default function SongPractice({
  detectedNote,
  detectedOctave,
  gestureEvent,
  active,
  song,
  onFinish,
}: Props) {
  const notes = song.lines.flat();
  const beatSeconds = 60 / song.tempo;
  const play = (note: (typeof notes)[number]) =>
    playNoteFor(note.id, note.octave, note.beats * beatSeconds);

  const [index, setIndex] = useState(0); // equals the number of correct notes
  const [errors, setErrors] = useState(0);
  const [missed, setMissed] = useState<Record<string, number>>({});
  const [wrong, setWrong] = useState<NoteId | null>(null);
  const [result, setResult] = useState<"neutral" | "correct" | "incorrect" | "pitch">("neutral");
  const [demoIndex, setDemoIndex] = useState<number | null>(null);

  const lastEvent = useRef(gestureEvent);
  const waitingForPitch = useRef(false); // right note held, pitch not yet right
  const timers = useRef<number[]>([]);
  const voices = useRef<SustainedNote[]>([]);

  const finished = index >= notes.length;
  const target = notes[Math.min(index, notes.length - 1)];
  const attempts = index + errors;
  const accuracy = attempts === 0 ? 0 : Math.round((index / attempts) * 100);
  const passed = accuracy >= PASS_ACCURACY;

  useEffect(() => {
    if (finished) onFinish(accuracy);
  }, [finished]);

  function stopSound() {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
    voices.current.forEach((voice) => voice.stop());
    voices.current = [];
    setDemoIndex(null);
  }

  async function playDemo() {
    stopSound();
    await enableAudio();
    stopSound(); // in case the button was pressed twice

    let time = 0;
    notes.forEach((note, i) => {
      timers.current.push(
        window.setTimeout(() => {
          setDemoIndex(i);
          voices.current.push(play(note));
        }, time * 1000)
      );
      time += note.beats * beatSeconds;
    });
    timers.current.push(window.setTimeout(() => setDemoIndex(null), time * 1000));
  }

  function restart() {
    stopSound();
    lastEvent.current = gestureEvent;
    waitingForPitch.current = false;
    setIndex(0);
    setErrors(0);
    setMissed({});
    setWrong(null);
    setResult("neutral");
  }

  useEffect(() => {
    trackerSound.muted = active;
    if (!active) stopSound();

    return () => {
      trackerSound.muted = false;
      stopSound();
    };
  }, [active]);

  useEffect(() => {
    const isNewGesture = gestureEvent !== lastEvent.current;
    lastEvent.current = gestureEvent;

    // Ignore gestures while inactive, finished, or during the demo
    if (!active || finished || demoIndex !== null) return;

    if (detectedNote === null) {
      waitingForPitch.current = false;
      return;
    }

    // A pitch change only matters while we are waiting for the right pitch
    if (!isNewGesture && !waitingForPitch.current) return;

    if (detectedNote !== target.id) {
      waitingForPitch.current = false;
      if (!isNewGesture) return;

      const label = noteLabel(target);
      setErrors(errors + 1);
      setMissed({ ...missed, [label]: (missed[label] ?? 0) + 1 });
      setWrong(detectedNote);
      setResult("incorrect");
    } else if (detectedOctave !== target.octave) {
      // Right note, wrong pitch: wait for the pitch hand (not counted as a mistake)
      waitingForPitch.current = true;
      setResult("pitch");
    } else {
      waitingForPitch.current = false;
      voices.current = [play(target)];
      setIndex(index + 1);
      setWrong(null);
      setResult("correct");
    }
  }, [gestureEvent, detectedNote, detectedOctave]);

  let count = 0; // position of each note in the whole song

  return (
    <>
      <div className="practice-target-card">
        <span className="practice-section-label">{song.title.toUpperCase()}</span>

        {finished ? (
          <div role="status">
            <h3>{accuracy}%</h3>
            <p style={{ color: passed ? "#4ade80" : "#f87171" }}>
              {passed ? "Level passed! 🎉" : `Get at least ${PASS_ACCURACY}% to pass. Try again.`}
            </p>
            <p>
              Song completed: {index}/{notes.length} notes
            </p>
            <p>
              Attempts: {attempts} · Correct: {index} · Incorrect: {errors}
            </p>
            {errors > 0 && (
              <p>
                Notes to review:{" "}
                {Object.entries(missed)
                  .map(([label, times]) => `${label} (${times})`)
                  .join(", ")}
              </p>
            )}
          </div>
        ) : (
          <>
            <h3>{noteLabel(target)}</h3>
            <p>
              Note {index + 1} of {notes.length}. Perform <strong>{NOTES[target.id].name}</strong> with
              one hand
              {target.octave !== 0 && ` and ${pitchName(target.octave)} pitch with the other`}. Lower
              your note hand briefly before repeating a note.
            </p>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "center" }}>
              <div style={{ flex: "1 1 220px" }}>
                <strong>Note hand</strong>
                <HandGestureGuide note={target.id} />
              </div>

              {target.octave !== 0 && (
                <div style={{ flex: "1 1 220px" }}>
                  <strong>Pitch hand</strong>
                  <HandGestureGuide raised={target.octave > 0 ? [0, 1] : [0, 1, 2]} mirror />
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {song.lines.map((line, lineNumber) => (
        <div className="practice-sequence-notes" key={lineNumber} style={{ flexWrap: "wrap", marginBottom: 8 }}>
          {line.map((note) => {
            const i = count++;
            const current = demoIndex === null ? i === index : i === demoIndex;
            const done = demoIndex === null && i < index;

            return (
              <span
                key={i}
                className={`practice-sequence-note ${current ? "current" : done ? "completed" : ""}`}
              >
                {noteLabel(note)}
              </span>
            );
          })}
        </div>
      ))}

      <div
        className={`practice-feedback ${result === "pitch" ? "incorrect" : result}`}
        role="status"
        aria-live="polite"
      >
        <span
          style={{
            color:
              result === "correct" ? "#4ade80" : result === "neutral" ? undefined : "#f87171",
          }}
        >
          {result === "correct"
            ? "✓ Correct!"
            : result === "pitch"
              ? `Right note. Now use ${pitchName(target.octave)} pitch.`
              : result === "incorrect" && wrong
                ? `! You performed ${NOTES[wrong].name}. Try ${NOTES[target.id].name} again.`
                : "Show thumbs up to start, then perform the highlighted note."}
        </span>
      </div>

      <p>
        Progress: {index}/{notes.length} · Correct: {index} · Incorrect: {errors}
      </p>
      <div className="practice-progress-track">
        <div className="practice-progress-fill" style={{ width: `${(index / notes.length) * 100}%` }} />
      </div>

      <button className="practice-restart-button" onClick={playDemo}>
        ▶ {demoIndex === null ? "Play Demonstration" : "Replay Demonstration"}
      </button>
      <button className="practice-restart-button" onClick={restart}>
        ↻ {finished ? "Retry Level" : "Restart Level"}
      </button>
    </>
  );
}