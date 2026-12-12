import { useEffect, useRef, useState } from "react";

import HandTracker from "./components/HandTracker";
import LearnMode from "./components/LearnMode";
import PracticeMode from "./components/PracticeMode";
import CompositionMode from "./components/CompositionMode";
import HomePage from "./components/HandNoteLanding";
import HowItWorksPage from "./components/HowItWorksPage";
import About from "./components/AboutPage";

import {
  enableAudio,
  noteLabel,
  type Octave,
  type PlayedNote,
} from "./lib/audio";
import { type NoteId } from "./lib/notes";

// "learn" and "practice" are the two steps of one feature: Learn & Practice
type Mode = "home" | "how" | "about" | "learn" | "practice" | "composition";

export default function App() {
  const [mode, setMode] = useState<Mode>("home");

  // Track whether the user has started learning
  const [learningStarted, setLearningStarted] = useState(false);
  const [detectedNote, setDetectedNote] = useState<NoteId | null>(null);
  const [detectedOctave, setDetectedOctave] = useState<Octave>(0);
  const [targetNote, setTargetNote] = useState<NoteId>("do");
  const [targetOctave, setTargetOctave] = useState<Octave>(0);
  const [gestureEvent, setGestureEvent] = useState(0);

  // Notes currently held by the hands (Composition mode)
  const [activeNotes, setActiveNotes] = useState<PlayedNote[]>([]);

  // Fixed header: measure its height so the content starts below it
  const headerRef = useRef<HTMLDivElement>(null);
  const [headerHeight, setHeaderHeight] = useState(80);

  useEffect(() => {
    const element = headerRef.current;
    if (!element) return;

    const update = () => setHeaderHeight(element.offsetHeight);
    update();

    const observer = new ResizeObserver(update);
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  // Turn sound on automatically at the user's first interaction
  useEffect(() => {
    function unlockAudio() {
      enableAudio().catch((error) => {
        console.error("Failed to enable sound:", error);
      });
    }

    window.addEventListener("pointerdown", unlockAudio, { once: true });
    window.addEventListener("keydown", unlockAudio, { once: true });

    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, []);

  // Always start at the top when switching screens
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [mode]);

  // Start Learning button
  function handleStartLearning() {
    // Make sure sound is on before the learning screen opens
    enableAudio().catch((error) => {
      console.error("Failed to enable sound:", error);
    });

    setLearningStarted(true);
    setMode("learn");
  }

  function handleNavigate(nextMode: Mode) {
    const isLearningMode =
      nextMode === "learn" || nextMode === "practice" || nextMode === "composition";

    // Prevent access to learning modes before starting
    if (isLearningMode && !learningStarted) return;

    setMode(nextMode);
  }

  function handleGestureDetected(note: NoteId | null) {
    setDetectedNote(note);

    if (note !== null) {
      setGestureEvent((previous) => previous + 1);
    }
  }

  function handleTargetChange(note: NoteId, octave: Octave) {
    setTargetNote(note);
    setTargetOctave(octave);
  }

  const isHome = mode === "home";
  // Home, How it works and About share the landing-style header
  const isLanding = mode === "home" || mode === "how" || mode === "about";
  const isLearnPractice = mode === "learn" || mode === "practice";

  // Correct = right note AND right pitch
  const isCorrect = detectedNote === targetNote && detectedOctave === targetOctave;

  function navButton(label: string, target: Mode, selected = mode === target) {
    return (
      <button
        type="button"
        className={selected ? "active" : ""}
        onClick={() => handleNavigate(target)}
        aria-current={selected ? "page" : undefined}
      >
        {label}
      </button>
    );
  }

  return (
    <div className={`handnote-app ${isLanding ? "home-active" : ""}`}>
      {/* FIXED HEADER (stays on screen while scrolling) */}
      <div ref={headerRef} className="app-header-fixed">
        <header className={`app-header ${isLanding ? "home-header" : ""}`}>
          <button
            type="button"
            className="app-brand brand-home-link"
            onClick={() => handleNavigate("home")}
            aria-label="Go to HandNote homepage"
          >
            <span className="brand-icon">♫</span>
            <div>
              <h1>HandNote</h1>
            </div>
          </button>

          <nav className="mode-navigation" aria-label="HandNote navigation">
            {navButton("Home", "home", isHome)}

            {isLanding ? (
              <>
                {navButton("How it works", "how")}
                {navButton("About", "about")}
              </>
            ) : (
              <>
                {navButton("Learn & Practice", "learn", isLearnPractice)}
                {navButton("Compose", "composition")}
              </>
            )}
          </nav>
        </header>
      </div>

      {/* SPACER: keeps the page content below the fixed header */}
      <div style={{ height: headerHeight, flexShrink: 0 }} aria-hidden="true" />

      {mode === "home" && (
        <HomePage
          onNavigate={(nextMode: Mode) => {
            if (nextMode === "learn") handleStartLearning();
            else handleNavigate(nextMode);
          }}
        />
      )}

      {mode === "how" && <HowItWorksPage />}

      {mode === "about" && <About />}

      {/* LEARNING DASHBOARD */}
      {!isLanding && learningStarted && (
        <main className="dashboard-layout">
          {/* WEBCAM */}
          <section className="webcam-column">
            <HandTracker
              onGestureDetected={handleGestureDetected}
              onOctaveChange={setDetectedOctave}
              multiHand={mode === "composition"}
              onActiveNotesChange={setActiveNotes}
            />

            {/* GESTURE FEEDBACK */}
            {mode === "learn" && (
              <div
                className={`gesture-feedback ${
                  detectedNote === null ? "waiting" : isCorrect ? "correct" : "incorrect"
                }`}
                role="status"
                aria-live="polite"
              >
                <span>
                  {detectedNote === null
                    ? " Waiting for gesture"
                    : isCorrect
                      ? "✓ Correct gesture!"
                      : detectedNote === targetNote
                        ? "↻ Right note, wrong pitch. Check your pitch hand."
                        : `↻ Try again — ${noteLabel({
                            id: detectedNote,
                            octave: detectedOctave,
                          })}`}
                </span>

                <span className="feedback-target">
                  Target: {noteLabel({ id: targetNote, octave: targetOctave })}
                </span>
              </div>
            )}
          </section>

          <section className="learning-column">
            {/* LEARN & PRACTICE: choose the step */}
            {isLearnPractice && (
              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                {(["learn", "practice"] as const).map((step) => (
                  <button
                    key={step}
                    type="button"
                    onClick={() => setMode(step)}
                    aria-pressed={mode === step}
                    style={{
                      flex: 1,
                      padding: 12,
                      borderRadius: 8,
                      border: "1px solid #38bdf8",
                      background: mode === step ? "#2563eb" : "#1e293b",
                      color: "#fff",
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    {step === "learn" ? "1. Learn" : "2. Practice"}
                  </button>
                ))}
              </div>
            )}

            {mode === "learn" && (
              <LearnMode detectedNote={detectedNote} onTargetChange={handleTargetChange} />
            )}

            {/* Kept mounted so progress is not lost when switching */}
            <div style={{ display: mode === "practice" ? "block" : "none" }}>
              <PracticeMode
                detectedNote={detectedNote}
                gestureEvent={gestureEvent}
                active={mode === "practice"}
              />
            </div>

            <div style={{ display: mode === "composition" ? "block" : "none" }}>
              <CompositionMode activeNotes={activeNotes} active={mode === "composition"} />
            </div>
          </section>
        </main>
      )}
    </div>
  );
}