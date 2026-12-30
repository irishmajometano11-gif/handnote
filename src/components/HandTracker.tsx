import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  FilesetResolver,
  HandLandmarker,
  DrawingUtils,
  type HandLandmarkerOptions,
} from "@mediapipe/tasks-vision";

import {
  recognizeGesture,
  recognizePitchGesture,
  recognizeControlGesture,
  type PitchGesture,
} from "../lib/gestures";
import { type NoteId } from "../lib/notes";
import {
  playNote,
  startSustainedNote,
  noteKey,
  noteLabel,
  type Octave,
  type PlayedNote,
  type SustainedNote,
} from "../lib/audio";
import { trackerSound } from "../lib/songs";

type HandTrackerProps = {
  // Learn / Practice: one note at a time
  onGestureDetected?: (note: NoteId | null) => void;
  // Learn / Practice: the pitch (octave) currently shown by the pitch hand
  onOctaveChange?: (octave: Octave) => void;
  // Composition: one hand plays notes, the other hand sets the pitch
  multiHand?: boolean;
  onActiveNotesChange?: (notes: PlayedNote[]) => void;
};

type WantedNotes = Map<string, { note: PlayedNote; count: number }>;

type Point = { x: number; y: number };

// "GPU" is much faster. If you see errors or no hand tracking, use "CPU".
const PREFERRED_DELEGATE: "GPU" | "CPU" = "GPU";

// false = steadier palm tracking (recommended)
// true  = looks for both hands from scratch on every frame (a second hand
//         brought in mid-gesture is found faster, but it is less steady)
const USE_IMAGE_MODE = false;

const CONTROL_HOLD_MS = 600;
const CONTROL_COOLDOWN_MS = 1500;
const MAX_SUSTAIN_SECONDS = 15;

// Composition: time between two of the same note ("Do, Do")
const REPEAT_GAP_MS = 350;

// Warning shown when a gesture is tried while recognition is OFF
const OFF_WARNING_HOLD_MS = 400; // gesture must be held this long
const OFF_WARNING_SHOW_MS = 2500; // how long the pop-up stays

// Hand distance. The distance in meters is estimated from the size of the hand
// in the picture (an approximation, not a measurement). Beyond MAX_DISTANCE_M
// the system shows "Too far". The maximum is not final: change it after testing.
const MAX_DISTANCE_M = 3;
const HAND_LENGTH_M = 0.1; // wrist to middle knuckle, about 10 cm
const CAMERA_VIEW_HEIGHT_PER_M = 0.73; // picture height covered at 1 m (about 40 degree view)

// distance in meters = K / hand size
const DEFAULT_K = HAND_LENGTH_M / CAMERA_VIEW_HEIGHT_PER_M;
const TOO_FAR_HAND_SIZE = DEFAULT_K / MAX_DISTANCE_M;

function estimateMeters(size: number, k: number): number {
  return k / size;
}

const NO_HAND_WARNING_MS = 2000; // no hand at all for this long

// Each hand is already smoothed (see below), so these can be small.
const START_FRAMES = 2; // Composition: frames before a note sounds
const STOP_FRAMES = 1; // Composition: frames before a note stops
const SINGLE_NOTE_FRAMES = 2; // Learn / Practice: frames before a note sounds
const RELEASE_FRAMES = 2; // Learn / Practice: frames before a note is released

// Per-hand smoothing: a hand changes its gesture only when the new gesture
// appears in at least HAND_VOTES of its last HAND_WINDOW frames.
// This stops a flickering thumb from turning the pitch hand into a note hand.
// More steady = raise HAND_VOTES (max = HAND_WINDOW).  Faster = lower it.
const HAND_WINDOW = 7;
const HAND_VOTES = 5;
const HAND_MISSING_FRAMES = 6; // a hand that vanishes is remembered this long
// A held note ends after this many frames without its gesture (about 0.1 s).
// Raise it if a held note breaks apart, lower it to stop even faster.
const NOTE_OFF_FRAMES = 3;
const HAND_MATCH_DISTANCE = 0.3; // how far a hand may move between frames

// ---------- Fair distances ----------

// Landmarks are measured against the picture width (x) and height (y).
// On a wide picture a sideways distance looks shorter than an up-down one,
// which made the thumb look too short. This puts both directions in the
// same unit so the finger and thumb checks are fair.
function toSquare(hand: Point[], aspect: number): Point[] {
  return hand.map((p) => ({ x: p.x * aspect, y: p.y }));
}

// ---------- Repeated notes ----------

// Makes sure a note is only stopped once
function stopOnce(voice: SustainedNote): SustainedNote {
  let done = false;

  return {
    ...voice,
    stop: () => {
      if (done) return;
      done = true;
      voice.stop();
    },
  };
}

// Waits, ends the previous note, then plays the same note again
function startAfter(
  previous: SustainedNote,
  note: PlayedNote,
  delay: number
): SustainedNote {
  let voice: SustainedNote | null = null;

  const timer = window.setTimeout(() => {
    previous.stop();
    voice = stopOnce(
      startSustainedNote(note.id, note.octave, MAX_SUSTAIN_SECONDS)
    );
  }, delay);

  return {
    ...previous,
    stop: () => {
      window.clearTimeout(timer);
      voice?.stop();
    },
  };
}

// ---------- Per-hand tracking ----------

type Track = {
  wrist: Point;
  history: string[]; // recent raw gestures of this hand
  stable: string; // "none" | "note:<id>" | "pitch:<higher|lower>"
  missing: number;
  off: number; // frames in a row without the steady note
};

function rawLabel(hand: Point[]): string {
  const pitch = recognizePitchGesture(hand);
  if (pitch) return `pitch:${pitch}`;

  const note = recognizeGesture(hand);
  return note ? `note:${note}` : "none";
}

// Matches hands to the previous frame by wrist position, so it does not
// depend on the left/right label (which can flip).
function updateTracks(previous: Track[], hands: Point[][]): Track[] {
  const matched = new Set<Track>();
  const next: Track[] = [];

  for (const hand of hands) {
    const wrist = hand[0];
    const raw = rawLabel(hand);

    let best: Track | null = null;
    let bestDistance = HAND_MATCH_DISTANCE;

    for (const track of previous) {
      if (matched.has(track)) continue;

      const d = Math.hypot(track.wrist.x - wrist.x, track.wrist.y - wrist.y);

      if (d < bestDistance) {
        best = track;
        bestDistance = d;
      }
    }

    const track: Track = best ?? {
      wrist: { x: wrist.x, y: wrist.y },
      history: [],
      stable: "none",
      missing: 0,
      off: 0,
    };

    if (best) matched.add(best);

    track.wrist = { x: wrist.x, y: wrist.y };
    track.missing = 0;

    // Quick release: don't wait for the voting when a note gesture stops
    const lostNote = track.stable.startsWith("note:") && raw !== track.stable;
    track.off = lostNote ? track.off + 1 : 0;

    if (track.off >= NOTE_OFF_FRAMES) {
      track.stable = "none";
      track.history = []; // old votes must not bring the note back
      track.off = 0;
    }

    track.history.push(raw);
    if (track.history.length > HAND_WINDOW) track.history.shift();

    const counts = new Map<string, number>();

    for (const label of track.history) {
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }

    for (const [label, count] of counts) {
      if (count >= HAND_VOTES) track.stable = label;
    }

    next.push(track);
  }

  // A hand that is briefly not detected keeps its last steady gesture
  for (const track of previous) {
    if (matched.has(track)) continue;

    track.missing++;

    // A hand that was lowered or moved away also ends its note quickly
    if (track.missing >= NOTE_OFF_FRAMES && track.stable.startsWith("note:")) {
      track.stable = "none";
      track.history = [];
    }
    if (track.missing <= HAND_MISSING_FRAMES) next.push(track);
  }

  return next;
}

function octaveFrom(votes: PitchGesture[]): Octave {
  // Different pitch gestures on both hands cancel out
  if (votes.length === 0 || !votes.every((vote) => vote === votes[0])) {
    return 0;
  }

  return votes[0] === "higher" ? 1 : -1;
}

// Reads the steady gestures: which notes, and what pitch
function readTracks(tracks: Track[]): { octave: Octave; notes: NoteId[] } {
  const pitchVotes: PitchGesture[] = [];
  const notes: NoteId[] = [];

  for (const track of tracks) {
    if (track.stable.startsWith("pitch:")) {
      pitchVotes.push(track.stable.slice(6) as PitchGesture);
    } else if (track.stable.startsWith("note:")) {
      notes.push(track.stable.slice(5) as NoteId);
    }
  }

  return { octave: octaveFrom(pitchVotes), notes };
}

function landmarkerOptions(delegate: "GPU" | "CPU"): HandLandmarkerOptions {
  return {
    baseOptions: {
      modelAssetPath: "/mediapipe/hand_landmarker.task",
      delegate,
    },
    runningMode: USE_IMAGE_MODE ? "IMAGE" : "VIDEO",
    numHands: 2,
    // Palm detection confidence: higher = fewer false palms,
    // lower = hands are picked up faster (try 0.3 - 0.6)
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  };
}

async function createLandmarker(
  vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>
) {
  if (PREFERRED_DELEGATE === "GPU") {
    try {
      return await HandLandmarker.createFromOptions(vision, landmarkerOptions("GPU"));
    } catch (error) {
      console.warn("GPU hand tracking unavailable, using CPU:", error);
    }
  }

  return HandLandmarker.createFromOptions(vision, landmarkerOptions("CPU"));
}

export default function HandTracker({
  onGestureDetected,
  onOctaveChange,
  multiHand = false,
  onActiveNotesChange,
}: HandTrackerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Width / height of the real camera picture (the box follows it)
  const [videoAspect, setVideoAspect] = useState(4 / 3);

  const [status, setStatus] = useState("Camera not started");
  const [errorMessage, setErrorMessage] = useState("");
  const [handCount, setHandCount] = useState(0);
  const [detectedNote, setDetectedNote] = useState("None");
  const [pitchLabel, setPitchLabel] = useState("Normal");

  // Recognition starts OFF until the user shows thumbs up
  const [recognitionOn, setRecognitionOn] = useState(false);
  const recognitionOnRef = useRef(false);

  // Red warning when a gesture is tried while recognition is OFF
  const [showOffWarning, setShowOffWarning] = useState(false);
  const offAttemptSinceRef = useRef<number | null>(null);
  const warningUntilRef = useRef(0);

  // Range sign: "far" = a hand is seen but is too small, "none" = no hand found
  const [rangeSign, setRangeSign] = useState<"far" | "none" | null>(null);
  const rangeSignRef = useRef<"far" | "none" | null>(null);
  const lastHandSeenRef = useRef(performance.now());

  // Distance meter: size of the biggest hand in the picture (null = no hand)
  const [handSize, setHandSize] = useState<number | null>(null);
  const handSizeRef = useRef<number | null>(null);

  // Notice shown when recognition is turned on or off
  const [notice, setNotice] = useState<"on" | "off" | null>(null);
  const noticeTimerRef = useRef<number | undefined>(undefined);

  // Steady per-hand gestures
  const tracksRef = useRef<Track[]>([]);

  // Learn / Practice state
  const lastGestureRef = useRef<NoteId | null>(null);
  const stableCountRef = useRef(0);
  const playedGestureRef = useRef<NoteId | null>(null);
  const playedOctaveRef = useRef<Octave>(0);
  const releaseFramesRef = useRef(0);
  const sentOctaveRef = useRef<Octave>(0);

  const controlHoldRef = useRef<{ gesture: string; since: number } | null>(null);
  const lastToggleRef = useRef(0);

  // Composition (two hands + sustain) state
  const multiHandRef = useRef(multiHand);
  const voicesRef = useRef(new Map<string, { note: PlayedNote; list: SustainedNote[] }>());
  const candidateRef = useRef(new Map<string, { want: number; frames: number }>());

  const onGestureDetectedRef = useRef(onGestureDetected);
  const onOctaveChangeRef = useRef(onOctaveChange);
  const onActiveNotesChangeRef = useRef(onActiveNotesChange);

  useEffect(() => {
    onGestureDetectedRef.current = onGestureDetected;
  }, [onGestureDetected]);

  useEffect(() => {
    onOctaveChangeRef.current = onOctaveChange;
  }, [onOctaveChange]);

  useEffect(() => {
    onActiveNotesChangeRef.current = onActiveNotesChange;
  }, [onActiveNotesChange]);

  function notifyOctave(octave: Octave) {
    if (sentOctaveRef.current === octave) return;

    sentOctaveRef.current = octave;
    onOctaveChangeRef.current?.(octave);
  }

  function resetPitch() {
    tracksRef.current = [];
    playedOctaveRef.current = 0;
    notifyOctave(0);
  }

  function activeNoteList(): PlayedNote[] {
    const list: PlayedNote[] = [];

    voicesRef.current.forEach(({ note, list: voices }) => {
      for (let i = 0; i < voices.length; i++) list.push(note);
    });

    return list;
  }

  function publishActive() {
    const list = activeNoteList();

    setDetectedNote(list.length > 0 ? list.map(noteLabel).join(" + ") : "None");
    onActiveNotesChangeRef.current?.(list);
  }

  function releaseAllVoices() {
    voicesRef.current.forEach(({ list }) => list.forEach((voice) => voice.stop()));
    voicesRef.current.clear();
    candidateRef.current.clear();

    setPitchLabel("Normal");
    publishActive();
  }

  // wanted = the notes the hands are showing right now (with octave)
  function updateVoices(wanted: WantedNotes) {
    const keys = new Set<string>([...voicesRef.current.keys(), ...wanted.keys()]);
    let changed = false;

    for (const key of keys) {
      const entry = voicesRef.current.get(key);
      const target = wanted.get(key);

      const want = target?.count ?? 0;
      const have = entry?.list.length ?? 0;

      if (want === have) {
        candidateRef.current.delete(key);
        continue;
      }

      const previous = candidateRef.current.get(key);
      const candidate =
        previous && previous.want === want
          ? { want, frames: previous.frames + 1 }
          : { want, frames: 1 };

      candidateRef.current.set(key, candidate);

      const needed = want > have ? START_FRAMES : STOP_FRAMES;
      if (candidate.frames < needed) continue;

      const note = target?.note ?? entry!.note;
      const list = entry?.list ?? [];

      while (list.length < want) {
        const previousVoice = list[list.length - 1];

        list.push(
          previousVoice
            ? startAfter(previousVoice, note, REPEAT_GAP_MS)
            : stopOnce(
                startSustainedNote(note.id, note.octave, MAX_SUSTAIN_SECONDS)
              )
        );
      }

      while (list.length > want) {
        list.pop()?.stop();
      }

      if (list.length === 0) voicesRef.current.delete(key);
      else voicesRef.current.set(key, { note, list });

      candidateRef.current.delete(key);
      changed = true;
    }

    if (changed) publishActive();
  }

  // Reset everything when switching between single-note and Composition
  useEffect(() => {
    multiHandRef.current = multiHand;

    lastGestureRef.current = null;
    stableCountRef.current = 0;
    playedGestureRef.current = null;
    resetPitch();

    releaseAllVoices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiHand]);

  // Stop any sounding notes when the tracker unmounts
  useEffect(() => {
    const voices = voicesRef.current;

    return () => {
      voices.forEach(({ list }) => list.forEach((voice) => voice.stop()));
    };
  }, []);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let landmarker: HandLandmarker | null = null;
    let animationId = 0;
    let stopped = false;

    function setRecognition(on: boolean) {
      if (recognitionOnRef.current === on) return;

      recognitionOnRef.current = on;
      setRecognitionOn(on);

      window.clearTimeout(noticeTimerRef.current);
      setNotice(on ? "on" : "off");
      setShowOffWarning(false);
      warningUntilRef.current = 0;
      noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2000);

      if (!on) {
        lastGestureRef.current = null;
        stableCountRef.current = 0;
        resetPitch();
        setDetectedNote("None");

        // Stop all sustained notes
        releaseAllVoices();

        if (playedGestureRef.current !== null) {
          playedGestureRef.current = null;
          onGestureDetectedRef.current?.(null);
        }
      }
    }

    function handleControlGesture(control: "start" | "stop" | null) {
      const now = performance.now();

      if (!control) {
        controlHoldRef.current = null;
        return;
      }

      if (controlHoldRef.current?.gesture !== control) {
        controlHoldRef.current = { gesture: control, since: now };
        return;
      }

      if (
        now - controlHoldRef.current.since >= CONTROL_HOLD_MS &&
        now - lastToggleRef.current >= CONTROL_COOLDOWN_MS
      ) {
        lastToggleRef.current = now;
        controlHoldRef.current = null;
        setRecognition(control === "start");
      }
    }

    function checkOffAttempt(hands: Point[][], control: "start" | "stop" | null) {
      const now = performance.now();

      // Thumbs up/down is not an "attempt", and wait a bit after turning off
      const attempting =
        control === null &&
        now - lastToggleRef.current >= CONTROL_COOLDOWN_MS &&
        hands.some((hand) => rawLabel(hand) !== "none");

      if (attempting) {
        offAttemptSinceRef.current ??= now;

        if (now - offAttemptSinceRef.current >= OFF_WARNING_HOLD_MS) {
          warningUntilRef.current = now + OFF_WARNING_SHOW_MS;
        }
      } else {
        offAttemptSinceRef.current = null;
      }

      setShowOffWarning(now < warningUntilRef.current);
    }

    async function startCamera() {
      try {
        setErrorMessage("");
        setStatus("Loading hand tracking model...");

        const vision = await FilesetResolver.forVisionTasks("/mediapipe/wasm");
        if (stopped) return;

        landmarker = await createLandmarker(vision);

        if (stopped) {
          landmarker.close();
          return;
        }

        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            // 4:3 matches the picture box on screen and gives the palm
            // detector a bigger hand than a wide 16:9 picture does.
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        });

        const video = videoRef.current;

        if (stopped || !video) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        video.srcObject = stream;
        await video.play();

        if (stopped) return;

        setStatus("Camera active");

        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d") ?? null;
        const drawingUtils = ctx ? new DrawingUtils(ctx) : null;

        let lastVideoTime = -1;
        let lastHandCount = -1;

        function detect() {
          if (stopped || !video || !landmarker) return;

          // Only analyze real new camera frames (no wasted work)
          if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
            lastVideoTime = video.currentTime;

            const results = USE_IMAGE_MODE
              ? landmarker.detect(video)
              : landmarker.detectForVideo(video, performance.now());

            if (results.landmarks.length !== lastHandCount) {
              lastHandCount = results.landmarks.length;
              setHandCount(lastHandCount);
            }

            if (canvas && ctx && drawingUtils) {
              // Keep the drawing layer the same size as the camera picture,
              // even if the resolution changes while the camera is running
              // Draw at most 960 px wide: big camera pictures are too heavy
              // to redraw on every frame
              const fit = Math.min(1, 960 / video.videoWidth);
              const width = Math.round(video.videoWidth * fit);
              const height = Math.round(video.videoHeight * fit);

              if (width > 0 && (canvas.width !== width || canvas.height !== height)) {
                canvas.width = width;
                canvas.height = height;
                setVideoAspect(width / height);
              }

              // The picture and the landmarks are drawn on the SAME canvas and
              // mirrored together, so they cannot drift apart
              const scale = canvas.width / 640; // thicker lines on big pictures

              ctx.save();
              ctx.translate(canvas.width, 0);
              ctx.scale(-1, 1);
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

              for (const landmarks of results.landmarks) {
                drawingUtils.drawConnectors(landmarks, HandLandmarker.HAND_CONNECTIONS, {
                  color: "#2EE6A6",
                  lineWidth: 2 * scale,
                });

                drawingUtils.drawLandmarks(landmarks, {
                  color: "#0B1B4D",
                  fillColor: "#FF6B5B",
                  lineWidth: scale,
                  radius: 3 * scale,
                });
              }

              ctx.restore();
            }

            // Hands in fair (same-unit) coordinates for all gesture checks
            const aspect = video.videoWidth / (video.videoHeight || 1);
            const hands = results.landmarks.map((hand) => toSquare(hand, aspect));

            // Thumbs up / thumbs down control (runs even while stopped,
            // and works with one hand)
            let control: "start" | "stop" | null = null;

            for (const hand of hands) {
              const result = recognizeControlGesture(hand);

              if (result) {
                control = result;
                break;
              }
            }

            handleControlGesture(control);

            // Range sign: tell the user when the hand is too far to be captured
            {
              const nowMs = performance.now();
              let sign: "far" | "none" | null = null;

              if (hands.length > 0) {
                lastHandSeenRef.current = nowMs;

                const biggest = Math.max(
                  ...hands.map((hand: { x: number; y: number }[]) => Math.hypot(hand[0].x - hand[9].x, hand[0].y - hand[9].y))
                );

                if (biggest < TOO_FAR_HAND_SIZE) sign = "far";
              } else if (nowMs - lastHandSeenRef.current >= NO_HAND_WARNING_MS) {
                sign = "none";
              }

              if (sign !== rangeSignRef.current) {
                rangeSignRef.current = sign;
                setRangeSign(sign);
              }

              // Update the meter only when the size changed noticeably
              const size =
                hands.length > 0
                  ? Math.max(
                      ...hands.map((hand: { x: number; y: number }[]) =>
                        Math.hypot(hand[0].x - hand[9].x, hand[0].y - hand[9].y)
                      )
                    )
                  : null;
              const oldSize = handSizeRef.current;

              if (
                (size === null) !== (oldSize === null) ||
                (size !== null && oldSize !== null && Math.abs(size - oldSize) > 0.01)
              ) {
                handSizeRef.current = size;
                setHandSize(size);
              }
            }

            // Recognition OFF: no notes, no sound, nothing captured
            if (!recognitionOnRef.current) {
              checkOffAttempt(hands, control);
              animationId = requestAnimationFrame(detect);
              return;
            }

            // Recognition ON: remove the warning
            offAttemptSinceRef.current = null;
            warningUntilRef.current = 0;
            setShowOffWarning(false);

            // Steady gesture of each hand
            tracksRef.current = updateTracks(tracksRef.current, hands);

            const { octave, notes } = readTracks(tracksRef.current);

            setPitchLabel(octave > 0 ? "Higher ↑" : octave < 0 ? "Lower ↓" : "Normal");

            if (multiHandRef.current) {
              // COMPOSITION: one hand shows a note, the other the pitch
              const wanted: WantedNotes = new Map();

              for (const id of notes) {
                const note: PlayedNote = { id, octave };
                const key = noteKey(note);
                const existing = wanted.get(key);

                if (existing) existing.count++;
                else wanted.set(key, { note, count: 1 });
              }

              updateVoices(wanted);
            } else {
              // LEARN / PRACTICE: one hand shows the note, the other the pitch.
              // Either hand (left or right) can do either job.
              notifyOctave(octave);

              const gesture: NoteId | null = notes[0] ?? null;

              if (gesture !== null && gesture === lastGestureRef.current) {
                stableCountRef.current++;
              } else {
                lastGestureRef.current = gesture;
                stableCountRef.current = gesture ? 1 : 0;
              }

              if (gesture) releaseFramesRef.current = 0;

              if (gesture === null && ++releaseFramesRef.current >= RELEASE_FRAMES) {
                setDetectedNote("None");

                if (playedGestureRef.current !== null) {
                  playedGestureRef.current = null;
                  onGestureDetectedRef.current?.(null);
                }
              } else if (gesture && stableCountRef.current >= SINGLE_NOTE_FRAMES) {
                setDetectedNote(noteLabel({ id: gesture, octave }));

                const newNote = playedGestureRef.current !== gesture;

                if (newNote || playedOctaveRef.current !== octave) {
                  playedGestureRef.current = gesture;
                  playedOctaveRef.current = octave;

                  if (!trackerSound.muted) playNote(gesture, octave);

                  // A pitch change alone is not a new answer in Practice
                  if (newNote) onGestureDetectedRef.current?.(gesture);
                }
              }
            }
          }

          animationId = requestAnimationFrame(detect);
        }

        detect();
      } catch (error) {
        if (!stopped) {
          console.error("HandNote initialization error:", error);
          setStatus("Camera unavailable");

          if (error instanceof DOMException && error.name === "NotAllowedError") {
            setErrorMessage(
              "Allow camera access in your browser settings, then refresh the page."
            );
          } else {
            setErrorMessage(
              "Unable to start hand tracking. Check your webcam and refresh the page."
            );
          }
        }
      }
    }

    startCamera();

    return () => {
      stopped = true;
      window.clearTimeout(noticeTimerRef.current);
      cancelAnimationFrame(animationId);
      stream?.getTracks().forEach((track) => track.stop());
      landmarker?.close();
    };
  }, []);

  const videoStyle: CSSProperties = {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
    maxWidth: "none",
    margin: 0,
    padding: 0,
    border: 0,
    objectFit: "fill", // the box already has the camera's shape
  };

  const warningStyle: CSSProperties = {
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    width: "80%",
    maxWidth: 340,
    padding: "16px 20px",
    background: "#dc2626",
    color: "#fff",
    border: "2px solid #fecaca",
    borderRadius: 12,
    textAlign: "center",
    boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
    pointerEvents: "none",
    zIndex: 10,
  };

  return (
    <section className="camera-panel">
      <div className="panel-heading">
        <h2>Live Hand Tracking</h2>

        <span
          className="camera-status"
          style={{ color: status === "Camera active" ? "#86efac" : "#fbbf24" }}
        >
          {status === "Camera active" ? "● Camera Active" : status}
        </span>
      </div>

      {errorMessage && (
        <p role="alert" style={{ color: "#f87171", marginBottom: 12 }}>
          {errorMessage}
        </p>
      )}

      <div
        style={{
          position: "relative",
          width: "100%",
          aspectRatio: videoAspect,
          overflow: "hidden",
          background: "#000",
          borderRadius: "12px",
        }}
      >
        {/* Hidden: only feeds the camera frames. The canvas shows the picture. */}
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          style={{ ...videoStyle, opacity: 0 }}
        />
        <canvas ref={canvasRef} style={{ ...videoStyle, pointerEvents: "none" }} />

        {notice && (
          <div
            role="status"
            style={
              notice === "on"
                ? { ...warningStyle, background: "#16a34a", border: "2px solid #bbf7d0" }
                : warningStyle
            }
          >
            <strong style={{ display: "block", fontSize: 18 }}>
              {notice === "on"
                ? "Gesture Recognition Activated"
                : "Gesture Recognition Deactivated"}
            </strong>
            <span>
              {notice === "on"
                ? "You can now perform a note. Do thumbs down to stop."
                : "Do thumbs up to start again."}
            </span>
          </div>
        )}

        {/* Hand distance: only the number in meters and a sign when too far */}
        {(() => {
          let label = "";
          let labelColor = "#22c55e";

          if (handSize === null) {
            label = rangeSign === "none" ? "Cannot detect hand" : "No hand";
            labelColor = rangeSign === "none" ? "#ef4444" : "#94a3b8";
          } else if (handSize < TOO_FAR_HAND_SIZE) {
            label = "Too far, move closer";
            labelColor = "#f59e0b";
          }

          return (
            <div
              aria-live="polite"
              style={{
                position: "absolute",
                left: 12,
                right: 12,
                bottom: 8,
                display: "flex",
                justifyContent: "space-between",
                color: "#fff",
                fontSize: 12,
                textShadow: "0 1px 3px rgba(0,0,0,0.9)",
                pointerEvents: "none",
                zIndex: 8,
              }}
            >
              <span>
                {handSize !== null
                  ? `Distance: ${estimateMeters(handSize, DEFAULT_K).toFixed(1)} m`
                  : ""}
              </span>
              <strong style={{ color: labelColor }}>{label}</strong>
            </div>
          );
        })()}

        {showOffWarning && (
          <div role="alert" style={warningStyle}>
            <strong style={{ display: "block", fontSize: 18 }}>
              Recognition is OFF
            </strong>
            <span>Do a thumbs up to start</span>
          </div>
        )}
      </div>

      <div className="camera-information">
        <span>
          Hands Detected: <strong>{handCount}</strong>
        </span>

        <span>
          Recognized Note: <strong>{detectedNote}</strong>
        </span>

        <span>
          Pitch Hand: <strong>{pitchLabel}</strong>
        </span>

        <span>
          Recognition:{" "}
          <strong style={{ color: recognitionOn ? "#86efac" : "#f87171" }}>
            {recognitionOn ? "ON · thumbs down to stop" : "OFF · thumbs up to start"}
          </strong>
        </span>
      </div>
    </section>
  );
}