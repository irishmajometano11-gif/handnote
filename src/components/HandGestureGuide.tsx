import type { NoteId } from "../lib/notes";

type HandGestureGuideProps = {
  note?: NoteId;
  /** Override which fingers are raised (0 = Thumb ... 4 = Pinky). */
  raised?: number[];
  /** Mirror the drawing: off = thumb on the right, on = thumb on the left. */
  mirror?: boolean;
};

const raisedFingers: Record<NoteId, number[]> = {
  do: [1],
  re: [1, 2],
  mi: [1, 2, 3],
  fa: [1, 2, 3, 4],
  sol: [0, 4],
  la: [0, 1, 4],
  ti: [2, 3, 4],
  highDo: [4],
};

const fingerNames = ["Thumb", "Index", "Middle", "Ring", "Pinky"];

// Palm facing the camera, thumb on the right (unmirrored).
// Each digit grows from a base point hidden under the palm.
// angle = tilt from vertical in degrees (positive leans right).
const DIGITS = [
  { bx: 172, by: 202, angle: 55, raisedLen: 74, foldedLen: 30, w: 28 }, // thumb
  { bx: 166, by: 156, angle: 4, raisedLen: 100, foldedLen: 24, w: 26 }, // index
  { bx: 138, by: 154, angle: 0, raisedLen: 112, foldedLen: 24, w: 26 }, // middle
  { bx: 110, by: 156, angle: -5, raisedLen: 100, foldedLen: 24, w: 26 }, // ring
  { bx: 82, by: 164, angle: -12, raisedLen: 78, foldedLen: 22, w: 26 }, // pinky
];

// Thumb first (behind), then pinky to index so the outlines overlap neatly.
const DRAW_ORDER = [0, 4, 3, 2, 1];

export default function HandGestureGuide({
  note,
  raised: raisedOverride,
  mirror = false,
}: HandGestureGuideProps) {
  const raised = raisedOverride ?? (note ? raisedFingers[note] : []) ?? [];
  const caption = raised.map((index) => fingerNames[index]).join(", ");

  return (
    <div className="hand-gesture-guide">
      <div className="hand-gesture-visual">
        <svg
          viewBox="0 0 250 280"
          role="img"
          aria-label={`Hand gesture. Raise: ${caption}`}
          className="hand-gesture-svg"
        >
          <g
            transform={
              mirror
                ? "translate(250 0) scale(-1 1) translate(-20 0)"
                : "translate(-20 0)"
            }
          >
            {/* Thumb and fingers (behind the palm) */}
            {DRAW_ORDER.map((index) => {
              const d = DIGITS[index];
              const isRaised = raised.includes(index);
              const len = isRaised ? d.raisedLen : d.foldedLen;
              const rad = (d.angle * Math.PI) / 180;
              const x2 = d.bx + len * Math.sin(rad);
              const y2 = d.by - len * Math.cos(rad);

              return (
                <g key={fingerNames[index]}>
                  {/* outline */}
                  <line
                    x1={d.bx}
                    y1={d.by}
                    x2={x2}
                    y2={y2}
                    stroke={isRaised ? "#7dd3fc" : "#64748b"}
                    strokeWidth={d.w + 4}
                    strokeLinecap="round"
                  />
                  {/* fill */}
                  <line
                    x1={d.bx}
                    y1={d.by}
                    x2={x2}
                    y2={y2}
                    stroke={isRaised ? "#38bdf8" : "#475569"}
                    strokeWidth={d.w}
                    strokeLinecap="round"
                  />
                </g>
              );
            })}

            {/* Palm: wide at the knuckles, narrowing toward the wrist */}
            <path
              d="M 62 156 Q 62 132 88 132 L 162 132 Q 188 132 188 156
                 L 184 196 Q 180 222 160 232 L 92 232 Q 72 222 68 196 Z"
              fill="#334155"
              stroke="#64748b"
              strokeWidth="3"
              strokeLinejoin="round"
            />

            {/* Wrist */}
            <rect
              x="96"
              y="226"
              width="62"
              height="30"
              rx="8"
              fill="#334155"
              stroke="#64748b"
              strokeWidth="3"
            />

            {/* Cuff */}
            <rect
              x="86"
              y="252"
              width="82"
              height="24"
              rx="6"
              fill="#334155"
              stroke="#64748b"
              strokeWidth="3"
            />
          </g>
        </svg>
      </div>

      <div className="hand-gesture-legend">
        <span className="gesture-legend-raised">
          <span className="gesture-legend-dot raised" />
          Raised finger
        </span>

        <span>
          <span className="gesture-legend-dot folded" />
          Folded finger
        </span>
      </div>

      <p className="hand-gesture-caption">Raise: {caption}</p>
    </div>
  );
}