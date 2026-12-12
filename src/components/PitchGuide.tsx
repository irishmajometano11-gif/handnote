import HandGestureGuide from "./HandGestureGuide";

// Hand 2 (pitch) is the RIGHT hand: same drawing as Hand 1, mirrored.
// higher = Thumb, Index
// lower  = Thumb, Index, Middle
const pitchFingers = {
  higher: [0, 1],
  lower: [0, 1, 2],
};

export default function PitchGuide({ pitch }: { pitch: "higher" | "lower" }) {
  return <HandGestureGuide raised={pitchFingers[pitch]} mirror />;
}