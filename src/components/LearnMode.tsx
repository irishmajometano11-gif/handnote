
import { useState } from "react";
import { NOTES, type NoteId } from "../lib/notes";
import { playNote } from "../lib/audio";
import HandGestureGuide from "./HandGestureGuide";

type LearnModeProps = {
  detectedNote: NoteId | null;
  onTargetChange: (note: NoteId) => void;
};

export default function LearnMode({
  onTargetChange,
}: LearnModeProps) {
  const [selectedNote, setSelectedNote] =
    useState<NoteId>("do");

  const note = NOTES[selectedNote];

  function handleSelectNote(id: NoteId) {
    setSelectedNote(id);
    onTargetChange(id);
  }

  return (
    <section className="learning-panel">
      <div className="learning-header">
        <h2>Learn Mode</h2>
      </div>

      {/* Note selection */}
      <div className="note-grid">
        {(Object.keys(NOTES) as NoteId[]).map((id) => (
          <button
            key={id}
            className={`note-button ${
              selectedNote === id ? "selected" : ""
            }`}
            onClick={() => handleSelectNote(id)}
            aria-pressed={selectedNote === id}
          >
            {NOTES[id].name}
          </button>
        ))}
      </div>

      {/* Selected note */}
      <div className="selected-note-card">
        <span className="section-label">
          CURRENT MUSICAL NOTE
        </span>

        <h3>{note.name}</h3>

        <p className="note-frequency">
          Frequency: {note.frequency} Hz
        </p>

        {/* Visual guide */}
        <div className="learning-gesture-section">
          <h4>Hand Gesture Guide</h4>

          <HandGestureGuide note={selectedNote} />
        </div>

        {/* Sound */}
        <button
          className="play-note-button"
          onClick={() => playNote(selectedNote)}
        >
          ▶ Play {note.name} Sound
        </button>
      </div>
    </section>
  );
}
