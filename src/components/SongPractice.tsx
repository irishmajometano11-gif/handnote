import { useEffect, useRef, useState } from "react";
import { NOTES, type NoteId } from "../lib/notes";
import { enableAudio, noteLabel, playNoteFor, type SustainedNote } from "../lib/audio";
import { trackerSound, type Song } from "../lib/songs";
import HandGestureGuide from "./HandGestureGuide";

type Props = {
  detectedNote: NoteId | null;
  gestureEvent: number;
  active: boolean;
  song: Song;
  onFinish: (accuracy: number) => void;
};

export default function SongPractice({ detectedNote, gestureEvent, active, song, onFinish }: Props) {
  const notes = song.lines.flat();
  const beatSeconds = 60 / song.tempo;
  const play = (note: (typeof notes)[number]) =>
    playNoteFor(note.id, note.octave, note.beats * beatSeconds);

  const [index, setIndex] = useState(0); // equals the number of correct notes
  const [errors, setErrors] = useState(0);
  const [wrong, setWrong] = useState<NoteId | null>(null);
  const [result, setResult] = useState<"neutral" | "correct" | "incorrect">("neutral");
  const [demoIndex, setDemoIndex] = useState<number | null>(null);

  const lastEvent = useRef(gestureEvent);
  const timers = useRef<number[]>([]);
  const voices = useRef<SustainedNote[]>([]);

  const finished = index >= notes.length;
  const target = notes[Math.min(index, notes.length - 1)];
  const accuracy = index + errors === 0 ? 0 : Math.round((index / (index + errors)) * 100);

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
    setIndex(0);
    setErrors(0);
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
    if (gestureEvent === lastEvent.current) return;
    lastEvent.current = gestureEvent;

    // Ignore gestures while inactive, finished, or during the demo
    if (!active || finished || demoIndex !== null || detectedNote === null) return;

    if (detectedNote === target.id) {
      voices.current = [play(target)];
      setIndex(index + 1);
      setWrong(null);
      setResult("correct");
    } else {
      setErrors(errors + 1);
      setWrong(detectedNote);
      setResult("incorrect");
    }
  }, [gestureEvent]);

  let count = 0; // position of each note in the whole song

  return (
    <>
      <div className="practice-target-card">
        <span className="practice-section-label">{song.title.toUpperCase()}</span>

        {finished ? (
          <div role="status">
            <h3>{accuracy}%</h3>
            <p>{accuracy >= 80 ? "Level passed! 🎉" : "Get at least 80% to pass. Try again."}</p>
            <p>Correct notes: {index} · Incorrect attempts: {errors}</p>
          </div>
        ) : (
          <>
            <h3>{noteLabel(target)}</h3>
            <p>
              Note {index + 1} of {notes.length}. Perform <strong>{NOTES[target.id].name}</strong> with
              one hand. Lower your hand briefly before repeating a note.
            </p>
            <HandGestureGuide note={target.id} />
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

      <div className={`practice-feedback ${result}`} role="status" aria-live="polite">
        <span>
          {result === "correct"
            ? "✓ Correct!"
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