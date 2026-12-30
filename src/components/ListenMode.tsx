import { useEffect, useRef, useState } from "react";
import { NOTES, type NoteId } from "../lib/notes";
import { enableAudio, noteLabel, playNote, type Octave, type PlayedNote } from "../lib/audio";
import { PASS_ACCURACY, trackerSound } from "../lib/songs";
import HandGestureGuide from "./HandGestureGuide";

type Props = {
  detectedNote: NoteId | null;
  detectedOctave: Octave;
  gestureEvent: number;
  active: boolean;
};

type Level = 0 | 1 | 2;

// Testing switch: true opens every level. Set it to false before participants use the system.
const UNLOCK_ALL = true;

const PROGRESS_KEY = "handnote-listen-passed";
const noteIds = Object.keys(NOTES) as NoteId[];

const LEVELS = [
  {
    title: "Level 1: Guess the Note",
    help: "Listen, then perform the note you heard with one hand.",
  },
  {
    title: "Level 2: Higher or Lower",
    help: "You hear a note, then the same note again. Use your pitch hand: thumb and index for higher, thumb, index and middle for lower.",
  },
  {
    title: "Level 3: Note and Pitch",
    help: "Perform the note you heard. Add the pitch hand if it sounds higher or lower.",
  },
];

function shuffle<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Low High Do sounds the same as Do, so it is left out
const allowed = (note: PlayedNote) => !(note.id === "highDo" && note.octave < 0);

function makeQuestions(level: Level): PlayedNote[] {
  if (level === 0) return shuffle(noteIds.map((id) => ({ id, octave: 0 as Octave })));

  if (level === 1) {
    const pitches: Octave[] = [1, 1, 1, 1, -1, -1, -1, -1];

    return pitches.map((octave) => {
      let note: PlayedNote;
      do note = { id: noteIds[Math.floor(Math.random() * noteIds.length)], octave };
      while (!allowed(note));
      return note;
    });
  }

  const all: PlayedNote[] = noteIds
    .flatMap((id) => ([-1, 0, 1] as Octave[]).map((octave) => ({ id, octave })))
    .filter(allowed);

  return shuffle(all).slice(0, 10);
}

function readPassed(): number[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "[]");
    return Array.isArray(data) ? (data as number[]) : [];
  } catch {
    return [];
  }
}

const pitchName = (octave: Octave) => (octave > 0 ? "higher" : octave < 0 ? "lower" : "normal");

export default function ListenMode({ detectedNote, detectedOctave, gestureEvent, active }: Props) {
  const [level, setLevel] = useState<Level>(0);
  const [passed, setPassed] = useState<number[]>(readPassed);
  const [questions, setQuestions] = useState<PlayedNote[]>(() => makeQuestions(0));
  const [index, setIndex] = useState(0);
  const [errors, setErrors] = useState(0);
  const [tries, setTries] = useState(0); // wrong attempts on this question
  const [missed, setMissed] = useState<Record<string, number>>({});
  const [result, setResult] = useState<"neutral" | "correct" | "incorrect" | "pitch">("neutral");
  const [message, setMessage] = useState("Press Play Sound, then show thumbs up to start.");

  const lastEvent = useRef(gestureEvent);
  const waitingForPitch = useRef(false);
  const needNeutral = useRef(false); // Level 2: lower the pitch hand between answers
  const timers = useRef<number[]>([]);

  const finished = index >= questions.length;
  const target = questions[Math.min(index, questions.length - 1)];
  const attempts = index + errors;
  const accuracy = attempts === 0 ? 0 : Math.round((index / attempts) * 100);
  const passedNow = accuracy >= PASS_ACCURACY;
  const isOpen = (l: number) => UNLOCK_ALL || l === 0 || passed.includes(l - 1);

  function clearTimers() {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
  }

  // Level 2 plays the normal note first, then the higher or lower one
  async function playQuestion(question: PlayedNote = target, lv: Level = level) {
    clearTimers();
    await enableAudio();

    if (lv === 1) {
      playNote(question.id, 0);
      timers.current.push(window.setTimeout(() => playNote(question.id, question.octave), 1300));
    } else {
      playNote(question.id, question.octave);
    }
  }

  function begin(nextLevel: Level) {
    clearTimers();
    lastEvent.current = gestureEvent;
    waitingForPitch.current = false;
    needNeutral.current = false;
    setLevel(nextLevel);
    setQuestions(makeQuestions(nextLevel));
    setIndex(0);
    setErrors(0);
    setTries(0);
    setMissed({});
    setResult("neutral");
    setMessage("Press Play Sound, then show thumbs up to start.");
  }

  useEffect(() => {
    trackerSound.muted = active; // this step plays the sound itself
    if (!active) clearTimers();

    return () => {
      trackerSound.muted = false;
      clearTimers();
    };
  }, [active]);

  useEffect(() => {
    if (finished && passedNow && !passed.includes(level)) {
      const next = [...passed, level];
      setPassed(next);

      try {
        localStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
      } catch {
        // progress is kept only until the page is refreshed
      }
    }
  }, [finished]);

  function wrongAnswer(text: string) {
    const label = noteLabel(target);

    setErrors(errors + 1);
    setTries(tries + 1);
    setMissed({ ...missed, [label]: (missed[label] ?? 0) + 1 });
    setResult("incorrect");
    setMessage(text);
  }

  function rightAnswer() {
    waitingForPitch.current = false;
    needNeutral.current = true;

    if (level !== 1) playNote(target.id, target.octave);

    setIndex(index + 1);
    setTries(0);
    setResult("correct");
    setMessage("Correct!");

    // Play the next question by itself
    const next = questions[index + 1];

    if (next) {
      timers.current.push(window.setTimeout(() => playQuestion(next), 1500));
    }
  }

  useEffect(() => {
    const isNewGesture = gestureEvent !== lastEvent.current;
    lastEvent.current = gestureEvent;

    if (!active || finished) return;

    // ---- Level 2: answer with the pitch hand only ----
    if (level === 1) {
      if (detectedOctave === 0) {
        needNeutral.current = false;
        return;
      }

      if (needNeutral.current) return;

      needNeutral.current = true;

      if (detectedOctave === target.octave) rightAnswer();
      else wrongAnswer(`That was ${pitchName(detectedOctave)}. Listen again and try again.`);
      return;
    }

    // ---- Levels 1 and 3: answer with the note (and pitch) ----
    if (detectedNote === null) {
      waitingForPitch.current = false;
      return;
    }

    if (!isNewGesture && !waitingForPitch.current) return;

    if (detectedNote !== target.id) {
      waitingForPitch.current = false;
      if (!isNewGesture) return;

      wrongAnswer(`You performed ${NOTES[detectedNote].name}. Listen again and try again.`);
    } else if (detectedOctave !== target.octave) {
      waitingForPitch.current = true;
      setResult("pitch");
      setMessage(
        target.octave === 0
          ? "Right note. Lower your pitch hand."
          : `Right note. Does it sound ${pitchName(target.octave)}? Use your pitch hand.`
      );
    } else {
      rightAnswer();
    }
  }, [gestureEvent, detectedNote, detectedOctave]);

  const hint =
    tries >= 3 && !finished
      ? level === 1
        ? `Hint: it is ${pitchName(target.octave)}.`
        : `Hint: the note is ${noteLabel(target)}.`
      : "";

  return (
    <section className="practice-panel" style={{ maxHeight: "calc(100vh - 170px)", overflowY: "auto" }}>
      <div className="practice-header">
        <h2>Listen &amp; Guess</h2>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {LEVELS.map((item, i) => (
          <button
            key={item.title}
            type="button"
            className="practice-restart-button"
            disabled={!isOpen(i)}
            onClick={() => begin(i as Level)}
            aria-pressed={level === i}
            style={{ flex: "1 1 140px", opacity: isOpen(i) ? 1 : 0.5 }}
          >
            {passed.includes(i) ? "Passed: " : isOpen(i) ? "" : "Locked: "}
            Level {i + 1}
          </button>
        ))}
      </div>

      <p>
        <strong>{LEVELS[level].title}</strong>
        <br />
        {LEVELS[level].help}
      </p>
      <p>Get at least {PASS_ACCURACY}% accuracy to unlock the next level.</p>

      <div className="practice-target-card">
        {finished ? (
          <div role="status">
            <span className="practice-section-label">RESULTS</span>
            <h3>{accuracy}%</h3>
            <p style={{ color: passedNow ? "#4ade80" : "#f87171" }}>
              {passedNow
                ? level < 2
                  ? "Passed! The next level is unlocked."
                  : "Passed! You finished all listening levels."
                : `You need ${PASS_ACCURACY}% to pass. Try again.`}
            </p>
            <p>
              Attempts: {attempts} · Correct: {index} · Incorrect: {errors}
            </p>
            {errors > 0 && (
              <p>
                Review these: {Object.entries(missed).map(([label, n]) => `${label} (${n})`).join(", ")}
              </p>
            )}
          </div>
        ) : (
          <>
            <span className="practice-section-label">QUESTION {index + 1} OF {questions.length}</span>
            <h3>Listen carefully</h3>
            <button type="button" className="practice-restart-button" onClick={() => playQuestion()}>
              Play Sound
            </button>

            {level > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "center", marginTop: 12 }}>
                <div style={{ flex: "1 1 180px" }}>
                  <strong>Higher pitch hand</strong>
                  <HandGestureGuide raised={[0, 1]} mirror />
                </div>
                <div style={{ flex: "1 1 180px" }}>
                  <strong>Lower pitch hand</strong>
                  <HandGestureGuide raised={[0, 1, 2]} mirror />
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <div
        className={`practice-feedback ${result === "pitch" ? "incorrect" : result}`}
        role="status"
        aria-live="polite"
      >
        <span style={{ color: result === "correct" ? "#4ade80" : result === "neutral" ? undefined : "#f87171" }}>
          {message} {hint}
        </span>
      </div>

      <p>
        Progress: {Math.min(index, questions.length)}/{questions.length} · Correct: {index} · Incorrect: {errors}
      </p>
      <div className="practice-progress-track">
        <div className="practice-progress-fill" style={{ width: `${(index / questions.length) * 100}%` }} />
      </div>

      <button className="practice-restart-button" onClick={() => begin(level)}>
        {finished ? "Retry Level" : "Restart Level"}
      </button>

      {finished && passedNow && level < 2 && (
        <button className="practice-restart-button" onClick={() => begin((level + 1) as Level)}>
          Proceed to Level {level + 2}
        </button>
      )}
    </section>
  );
}