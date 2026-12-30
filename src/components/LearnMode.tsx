import { useEffect, useState } from "react";
import { NOTES, type NoteId } from "../lib/notes";
import {
  enableAudio,
  noteFrequency,
  noteLabel,
  playNote,
  type Octave,
} from "../lib/audio";
import HandGestureGuide from "./HandGestureGuide";

type LearnModeProps = {
  detectedNote: NoteId | null;
  // Tells the parent which note AND pitch the learner should perform
  onTargetChange: (note: NoteId, octave: Octave) => void;
};

// Order: Normal, Low, High
const pitches: { octave: Octave; label: string }[] = [
  { octave: 0, label: "Normal" },
  { octave: -1, label: "Low Pitch ↓" },
  { octave: 1, label: "High Pitch ↑" },
];

export default function LearnMode({ onTargetChange }: LearnModeProps) {
  const [selectedNote, setSelectedNote] = useState<NoteId>("do");
  const [octave, setOctave] = useState<Octave>(0);

  const played = { id: selectedNote, octave };

  // Keeps the feedback in sync with the chosen note and pitch
  // (also runs when this screen opens)
  useEffect(() => {
    onTargetChange(selectedNote, octave);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNote, octave]);

  // Clicking a note selects it and plays it at the chosen pitch
  async function chooseNote(id: NoteId) {
    setSelectedNote(id);

    try {
      await enableAudio();
      playNote(id, octave);
    } catch (error) {
      console.error("Unable to play the note:", error);
    }
  }

  return (
    <section className="learning-panel">
      <div className="learning-header">
        <h2>Learn Mode</h2>
      </div>

      {/* Note selection: clicking a note also plays its sound */}
      <div className="note-grid">
        {(Object.keys(NOTES) as NoteId[]).map((id) => (
          <button
            key={id}
            className={`note-button ${selectedNote === id ? "selected" : ""}`}
            onClick={() => chooseNote(id)}
            aria-pressed={selectedNote === id}
          >
            {NOTES[id].name}
          </button>
        ))}
      </div>

      <div className="selected-note-card">
        <span className="section-label">CURRENT MUSICAL NOTE</span>

        <h3>{noteLabel(played)}</h3>

        <p className="note-frequency">
          Frequency: {noteFrequency(played).toFixed(2)} Hz
        </p>

        {/* Pitch selection */}
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          {pitches.map((item) => (
            <button
              key={item.octave}
              onClick={() => setOctave(item.octave)}
              aria-pressed={octave === item.octave}
              style={{
                flex: 1,
                padding: 10,
                borderRadius: 8,
                border: "1px solid #38bdf8",
                background: octave === item.octave ? "#2563eb" : "#1e293b",
                color: "#fff",
                cursor: "pointer",
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Visual guide: one hand for the note, the other for the pitch.
            The user chooses which hand to use for each. */}
        <div className="learning-gesture-section">
          <h4>Hand Gesture Guide</h4>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 12,
              justifyContent: "center",
            }}
          >
            <div style={{ flex: "1 1 220px" }}>
              <strong>{octave === 0 ? "One hand: note" : "Hand 1: note"}</strong>
              <HandGestureGuide note={selectedNote} />
            </div>

            {octave !== 0 && (
              <div style={{ flex: "1 1 220px" }}>
                <strong>Hand 2: pitch</strong>
                <HandGestureGuide
                  raised={octave > 0 ? [0, 1] : [0, 1, 2]}
                  mirror
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}