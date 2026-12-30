import { useEffect, useRef, useState } from "react";
import { NOTES, type NoteId } from "../lib/notes";
import { MEDIUM_LEVELS, HARD_LEVELS, PASS_ACCURACY } from "../lib/songs";
import type { Octave } from "../lib/audio";
import SongPractice from "./SongPractice";
import HandGestureGuide from "./HandGestureGuide";

type PracticeModeProps = {
  detectedNote: NoteId | null;
  detectedOctave: Octave;
  gestureEvent: number;
  active: boolean;
};

type Difficulty = "easy" | "medium" | "hard";

// Testing switch: true opens every level. Set it to false before participants use the system.
const UNLOCK_ALL = true;

const PROGRESS_KEY = "handnote-levels-passed";
const noteIds = Object.keys(NOTES) as NoteId[];

const gestureInstructions: Record<NoteId, string> = {
  do: "Raise only your index finger.",
  re: "Raise your index and middle fingers.",
  mi: "Raise your index, middle, and ring fingers.",
  fa: "Raise your index, middle, ring, and pinky fingers.",
  sol: "Extend your thumb and pinky while keeping the other fingers folded (Shaka gesture).",
  la: "Raise your thumb, index, and pinky fingers while keeping your middle and ring fingers folded.",
  ti: "Raise your middle, ring, and pinky fingers.",
  highDo: "Raise only your pinky finger.",
};

const initialFeedback = "Show the target gesture to the webcam.";

function readPassed(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "[]");
    return Array.isArray(stored) ? (stored as string[]) : [];
  } catch {
    return [];
  }
}

export default function PracticeMode({ detectedNote, detectedOctave, gestureEvent, active }: PracticeModeProps) {
  const [difficulty, setDifficulty] = useState<Difficulty>("easy");
  const [level, setLevel] = useState(0);
  const [passed, setPassed] = useState<string[]>(readPassed);

  // Easy level (single notes)
  const [targetIndex, setTargetIndex] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [errors, setErrors] = useState(0);
  const [missed, setMissed] = useState<Partial<Record<NoteId, number>>>({});
  const [feedback, setFeedback] = useState(initialFeedback);
  const [feedbackType, setFeedbackType] = useState<"neutral" | "correct" | "incorrect">("neutral");
  const lastProcessedEvent = useRef(gestureEvent);

  const finished = targetIndex >= noteIds.length;
  const target = noteIds[Math.min(targetIndex, noteIds.length - 1)];
  const attempts = correct + errors;
  const accuracy = attempts === 0 ? 0 : Math.round((correct / attempts) * 100);

  const levels = difficulty === "medium" ? MEDIUM_LEVELS : HARD_LEVELS;
  const levelId = (d: Difficulty, i: number) => `${d}-${i}`;
  const countPassed = (d: Difficulty, total: number) =>
    Array.from({ length: total }, (_, i) => levelId(d, i)).filter((id) => passed.includes(id)).length;

  const mediumOpen = UNLOCK_ALL || passed.includes("easy");
  const hardOpen =
    UNLOCK_ALL || countPassed("medium", MEDIUM_LEVELS.length) === MEDIUM_LEVELS.length;

  // A level opens after the one before it is passed
  const levelOpen = (i: number) =>
    UNLOCK_ALL || i === 0 || passed.includes(levelId(difficulty, i - 1));

  function markPassed(id: string, score: number) {
    if (score < PASS_ACCURACY) return;

    setPassed((current) => {
      if (current.includes(id)) return current;

      const next = [...current, id];

      try {
        localStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
      } catch {
        // progress is kept only until the page is refreshed
      }

      return next;
    });
  }

  useEffect(() => {
    if (finished) markPassed("easy", accuracy);
  }, [finished]);

  useEffect(() => {
    if (gestureEvent === lastProcessedEvent.current) return;
    lastProcessedEvent.current = gestureEvent;

    if (!active || difficulty !== "easy" || finished || detectedNote === null) return;

    if (detectedNote === target) {
      setCorrect(correct + 1);
      setFeedbackType("correct");
      setFeedback(`Correct! You performed ${NOTES[target].name}.`);
      setTargetIndex(targetIndex + 1);
    } else {
      // Stay on the same note so the user can retry
      setErrors(errors + 1);
      setMissed({ ...missed, [target]: (missed[target] ?? 0) + 1 });
      setFeedbackType("incorrect");
      setFeedback(
        `Try again. You performed ${NOTES[detectedNote].name}, but the target is ${NOTES[target].name}.`
      );
    }
  }, [gestureEvent]);

  function restart() {
    setTargetIndex(0);
    setCorrect(0);
    setErrors(0);
    setMissed({});
    setFeedback(initialFeedback);
    setFeedbackType("neutral");
  }

  function changeDifficulty(next: Difficulty) {
    setDifficulty(next);
    restart();

    // Start at the first level that is not yet passed
    const total = next === "medium" ? MEDIUM_LEVELS.length : HARD_LEVELS.length;
    setLevel(Math.min(countPassed(next, total), total - 1));
  }

  const selectStyle = {
    width: "100%",
    padding: 12,
    borderRadius: 8,
    marginTop: 4,
    background: "#2563eb",
    color: "#fff",
    border: "1px solid #38bdf8",
    fontWeight: 600,
    cursor: "pointer",
  };
  const optionStyle = { background: "#1e293b", color: "#fff" };

  // Button that appears once the current level is passed
  const currentId = difficulty === "easy" ? "easy" : levelId(difficulty, level);
  const lastLevel = difficulty !== "easy" && level === levels.length - 1;
  const nextLabel =
    difficulty === "easy"
      ? "Proceed to Medium"
      : !lastLevel
        ? `Proceed to Level ${level + 2}`
        : difficulty === "medium"
          ? "Proceed to Hard"
          : null; // nothing comes after the last Hard level

  function goNext() {
    if (difficulty === "easy") changeDifficulty("medium");
    else if (!lastLevel) setLevel(level + 1);
    else changeDifficulty("hard");
  }

  return (
    <section
      className="practice-panel"
      style={{ maxHeight: "calc(100vh - 170px)", overflowY: "auto" }}
    >
      <div className="practice-header">
        <h2>Practice Mode</h2>
      </div>

      <label>
        Difficulty
        <select
          style={selectStyle}
          value={difficulty}
          onChange={(event) => changeDifficulty(event.target.value as Difficulty)}
        >
          <option style={optionStyle} value="easy">Easy: Single Notes</option>
          <option style={optionStyle} value="medium" disabled={!mediumOpen}>
            {mediumOpen ? "" : "🔒 "}Medium: Note Sequences (
            {countPassed("medium", MEDIUM_LEVELS.length)}/{MEDIUM_LEVELS.length})
          </option>
          <option style={optionStyle} value="hard" disabled={!hardOpen}>
            {hardOpen ? "" : "🔒 "}Hard: Songs (
            {countPassed("hard", HARD_LEVELS.length)}/{HARD_LEVELS.length})
          </option>
        </select>
      </label>

      {difficulty !== "easy" && (
        <label style={{ display: "block", marginTop: 10 }}>
          Level
          <select
            style={selectStyle}
            value={level}
            onChange={(event) => setLevel(Number(event.target.value))}
          >
            {levels.map((item, i) => (
              <option style={optionStyle} key={item.title} value={i} disabled={!levelOpen(i)}>
                {passed.includes(levelId(difficulty, i)) ? "✓ " : levelOpen(i) ? "" : "🔒 "}
                Level {i + 1}: {item.title}
              </option>
            ))}
          </select>
        </label>
      )}

      <p>Get at least {PASS_ACCURACY}% accuracy to unlock the next level.</p>

      {passed.includes(currentId) && nextLabel && (
        <button
          onClick={goNext}
          style={{ ...selectStyle, marginTop: 0, marginBottom: 12 }}
        >
          {nextLabel} →
        </button>
      )}

      {difficulty !== "easy" ? (
        <SongPractice
          key={levelId(difficulty, level)}
          song={levels[level]}
          onFinish={(score) => markPassed(levelId(difficulty, level), score)}
          detectedNote={detectedNote}
          detectedOctave={detectedOctave}
          gestureEvent={gestureEvent}
          active={active}
        />
      ) : (
        <>
          <div className="practice-target-card">
            {finished ? (
              <div role="status">
                <span className="practice-section-label">SESSION SUMMARY</span>
                <h3>{accuracy}%</h3>
                <p>
                  Attempts: {attempts} · Correct: {correct} · Incorrect: {errors}
                </p>
                <p style={{ color: accuracy >= PASS_ACCURACY ? "#4ade80" : "#f87171" }}>
                  {accuracy >= PASS_ACCURACY
                    ? "Passed! Medium is unlocked."
                    : `You need ${PASS_ACCURACY}% to pass. Restart and try again.`}
                </p>

                {errors > 0 && (
                  <>
                    <p>Notes to review:</p>
                    <ul style={{ textAlign: "left" }}>
                      {noteIds.filter((id) => missed[id]).map((id) => (
                        <li key={id}>
                          <strong>{NOTES[id].name}</strong> ({missed[id]} missed):{" "}
                          {gestureInstructions[id]}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            ) : (
              <>
                <span className="practice-section-label">YOUR TARGET NOTE</span>
                <h3>{NOTES[target].name}</h3>
                <p>Note {targetIndex + 1} of {noteIds.length}</p>
                <HandGestureGuide note={target} />
              </>
            )}
          </div>

          <div
            className={`practice-feedback ${feedbackType}`}
            role="status"
            aria-live="polite"
            style={{
              color:
                feedbackType === "correct"
                  ? "#4ade80"
                  : feedbackType === "incorrect"
                    ? "#f87171"
                    : undefined,
            }}
          >
            <span>{feedback}</span>
          </div>

          <p>Correct: {correct} · Errors: {errors} · Accuracy: {accuracy}%</p>

          <button className="practice-restart-button" onClick={restart}>
            ↻ Restart Practice
          </button>
        </>
      )}
    </section>
  );
}