import { useEffect, useRef, useState } from "react";

import HandTracker from "./components/HandTracker";
import LearnMode from "./components/LearnMode";
import PracticeMode from "./components/PracticeMode";
import ListenMode from "./components/ListenMode";
import CompositionMode from "./components/CompositionMode";
import HomePage from "./components/HandNoteLanding";
import HowItWorksPage from "./components/HowItWorksPage";
import About from "./components/AboutPage";
import Assessment, { testStatus } from "./components/Assessment";

import {
  enableAudio,
  noteLabel,
  type Octave,
  type PlayedNote,
} from "./lib/audio";
import { type NoteId } from "./lib/notes";

// "learn", "practice" and "listen" are the steps of one feature: Learn & Practice
// "test" is the pre-test and post-test page
type Mode = "home" | "how" | "about" | "test" | "learn" | "practice" | "listen" | "composition";

export default function App() {
  const [mode, setMode] = useState<Mode>("home");

  // Track whether the user has started learning
  const [learningStarted, setLearningStarted] = useState(false);
  const [detectedNote, setDetectedNote] = useState<NoteId | null>(null);
  const [detectedOctave, setDetectedOctave] = useState<Octave>(0);
  const [targetNote, setTargetNote] = useState<NoteId>("do");
  const [targetOctave, setTargetOctave] = useState<Octave>(0);
  const [gestureEvent, setGestureEvent] = useState(0);

  // Which test was opened automatically ("Tests" button = null)
  const [autoTest, setAutoTest] = useState<"pre" | "post" | null>(null);
  const usedPracticeRef = useRef(false);

  // Post-test pop-up: the screen the user wanted to open, and where to go afterwards
  const [postPrompt, setPostPrompt] = useState<Mode | null>(null);
  const [afterPostTest, setAfterPostTest] = useState<Mode>("composition");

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

  useEffect(() => {
    if (mode === "practice" || mode === "listen") usedPracticeRef.current = true;
  }, [mode]);

  // Start Learning button
  function handleStartLearning() {
    // Make sure sound is on before the learning screen opens
    enableAudio().catch((error) => {
      console.error("Failed to enable sound:", error);
    });

    // The pre-test opens first
    if (!testStatus().pre) {
      setAutoTest("pre");
      setMode("test");
      return;
    }

    setLearningStarted(true);
    setMode("learn");
  }

  function handleNavigate(nextMode: Mode) {
    const isLearningMode =
      nextMode === "learn" ||
      nextMode === "practice" ||
      nextMode === "listen" ||
      nextMode === "composition";

    // Prevent access to learning modes before starting
    if (isLearningMode && !learningStarted) return;

    // Leaving Learn & Practice: offer the post-test
    const leaving =
      (mode === "learn" || mode === "practice" || mode === "listen") &&
      nextMode !== "learn" &&
      nextMode !== "practice" &&
      nextMode !== "listen";
    const status = testStatus();

    if (
      leaving &&
      usedPracticeRef.current &&
      status.pre &&
      !status.post
    ) {
      // Ask with the pop-up (see the end of this file) instead of a plain browser box
      setPostPrompt(nextMode);
      return;
    }

    if (nextMode === "test") setAutoTest(null);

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
  // Home, How it works, About and Tests share the landing-style header
  // (no camera on these pages)
  const isLanding =
    mode === "home" || mode === "how" || mode === "about" || mode === "test";
  const isLearnPractice = mode === "learn" || mode === "practice" || mode === "listen";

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

            {navButton("Tests", "test")}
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

      {mode === "test" && (
        <Assessment
          key={autoTest ?? "manual"}
          autoType={autoTest}
          onContinue={() => {
            const wasPreTest = autoTest === "pre";
            setAutoTest(null);

            // After the pre-test go to learning; after the post-test go back to
            // the screen the user wanted (Compose)
            if (wasPreTest && testStatus().pre) {
              setLearningStarted(true);
              setMode("learn");
            } else if (autoTest === "post") {
              setMode(afterPostTest);
            } else {
              setMode("home");
            }
          }}
        />
      )}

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
                {(["learn", "practice", "listen"] as const).map((step) => (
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
                    {step === "learn" ? "1. Learn" : step === "practice" ? "2. Practice" : "3. Listen & Guess"}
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
                detectedOctave={detectedOctave}
                gestureEvent={gestureEvent}
                active={mode === "practice"}
              />
            </div>

            <div style={{ display: mode === "listen" ? "block" : "none" }}>
              <ListenMode
                detectedNote={detectedNote}
                detectedOctave={detectedOctave}
                gestureEvent={gestureEvent}
                active={mode === "listen"}
              />
            </div>

            <div style={{ display: mode === "composition" ? "block" : "none" }}>
              <CompositionMode activeNotes={activeNotes} active={mode === "composition"} />
            </div>
          </section>
        </main>
      )}

      {/* POST-TEST POP-UP (shown when leaving Learn & Practice) */}
      {postPrompt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="post-test-title"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
            background: "rgba(2, 6, 23, 0.7)",
            backdropFilter: "blur(6px)",
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 440,
              padding: 28,
              borderRadius: 18,
              color: "#e2e8f0",
              textAlign: "center",
              background: "linear-gradient(160deg, rgba(30,41,59,0.95), rgba(15,23,42,0.95))",
              border: "1px solid rgba(56, 189, 248, 0.45)",
              boxShadow: "0 20px 60px rgba(0,0,0,0.5)",
            }}
          >
            <h2 id="post-test-title" style={{ margin: "0 0 10px", color: "#fff", fontSize: 22 }}>
              Finished practicing?
            </h2>
            <p style={{ margin: "0 0 22px", lineHeight: 1.5, color: "#cbd5e1" }}>
              Take the post-test now to see how much you learned. When you finish it, you
              will continue to {postPrompt === "composition" ? "Composition mode" : "the page you chose"}.
            </p>
            <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => {
                  setAfterPostTest(postPrompt);
                  setPostPrompt(null);
                  setAutoTest("post");
                  setMode("test");
                }}
                style={{
                  padding: "10px 20px",
                  borderRadius: 10,
                  border: "none",
                  background: "#2563eb",
                  color: "#fff",
                  fontWeight: 700,
                  fontSize: 15,
                  cursor: "pointer",
                }}
              >
                Take Post-Test
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = postPrompt;
                  setPostPrompt(null);
                  setMode(next);
                }}
                style={{
                  padding: "10px 20px",
                  borderRadius: 10,
                  border: "1px solid rgba(148, 163, 184, 0.5)",
                  background: "transparent",
                  color: "#e2e8f0",
                  fontWeight: 600,
                  fontSize: 15,
                  cursor: "pointer",
                }}
              >
                Skip for Now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}