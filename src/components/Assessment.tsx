import { useRef, useState, type CSSProperties } from "react";
import { enableAudio, playNote } from "../lib/audio";
import { type NoteId } from "../lib/notes";

type TestType = "pre" | "post";

type Question = {
  id: number;
  section: string;
  text: string;
  choices: string[];
  answer: number; // position of the correct choice (0 = a)
  sound?: NoteId[];
};

type Result = { name: string; age: string; pre?: number; post?: number };

const KEY = "handnote-test-results";
const CURRENT = "handnote-current-participant"; // kept until the tab is closed

function currentName(): string {
  try {
    return sessionStorage.getItem(CURRENT) ?? "";
  } catch {
    return "";
  }
}

function findRecord(name: string): Result | undefined {
  const key = name.trim().toLowerCase();
  return readResults().find((r) => r.name.trim().toLowerCase() === key);
}

// Used by App to decide when a test should open by itself
export function testStatus() {
  const record = findRecord(currentName());
  return { pre: record?.pre !== undefined, post: record?.post !== undefined };
}

type AssessmentProps = {
  autoType?: TestType | null; // set when App opens a test automatically
  onContinue?: () => void; // goes back to the system afterwards
};

function q(
  id: number,
  section: string,
  text: string,
  choices: string,
  answer: number,
  sound?: NoteId[]
): Question {
  return { id, section, text, choices: choices.split("|"), answer, sound };
}

const ID = "Note identification";
const NS = "Note and sound";
const NG = "Note and hand gesture";
const SQ = "Note sequence";
const HEAR = "Which note did you hear?";
const HEAR_SEQ = "Which sequence did you hear?";

const QUESTIONS: Question[] = [
  q(1, ID, "Which note comes after Do?", "Mi|Re|Fa|Sol", 1),
  q(2, ID, "Which note comes after Mi?", "Fa|Re|La|Ti", 0),
  q(3, ID, "Which note comes before La?", "Ti|Fa|Sol|Mi", 2),
  q(4, ID, "Which is the seventh note?", "La|High Do|Sol|Ti", 3),
  q(5, ID, "Which note comes after Ti?", "Do|High Do|La|Re", 1),
  q(6, NS, HEAR, "Do|Sol|Ti|La", 1, ["sol"]),
  q(7, NS, HEAR, "Re|High Do|Mi|La", 2, ["mi"]),
  q(8, NS, HEAR, "Do|Fa|Sol|Ti", 0, ["do"]),
  q(9, NS, HEAR, "Re|Fa|High Do|Do", 2, ["highDo"]),
  q(10, NS, HEAR, "High Do|Mi|Re|Fa", 3, ["fa"]),
  q(11, NG, "Only the index finger is raised.", "Re|Do|High Do|Mi", 1),
  q(12, NG, "Index, middle and ring fingers are raised.", "Fa|Re|Mi|Ti", 2),
  q(13, NG, "Thumb and pinky are extended.", "La|Sol|Do|High Do", 1),
  q(14, NG, "Middle, ring and pinky fingers are raised.", "Ti|Mi|La|Fa", 0),
  q(15, NG, "Only the pinky is raised.", "Do|Sol|High Do|Re", 2),
  q(16, SQ, HEAR_SEQ, "Do, Re, Mi|Mi, Re, Do|Do, Mi, Sol|Re, Mi, Fa", 0, ["do", "re", "mi"]),
  q(17, SQ, HEAR_SEQ, "Sol, Fa, Mi|Fa, Sol, La|Mi, Fa, Sol|Do, Re, Mi", 2, ["mi", "fa", "sol"]),
  q(18, SQ, HEAR_SEQ, "La, Ti, High Do|High Do, Ti, La|Sol, La, Ti|Fa, Sol, La", 1, ["highDo", "ti", "la"]),
  q(19, SQ, HEAR_SEQ, "Sol, Mi, Do|Do, Re, Mi|Mi, Sol, High Do|Do, Mi, Sol", 3, ["do", "mi", "sol"]),
  q(20, SQ, HEAR_SEQ, "Mi, Re, Do|Do, Re, Mi|Sol, Fa, Mi|Fa, Mi, Re", 0, ["mi", "re", "do"]),
];

function shuffle<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function readResults(): Result[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(data) ? (data as Result[]) : [];
  } catch {
    return [];
  }
}

const button: CSSProperties = {
  padding: "10px 18px",
  borderRadius: 10,
  border: "1px solid #38bdf8",
  background: "#2563eb",
  color: "#fff",
  fontWeight: 600,
  cursor: "pointer",
};

const card: CSSProperties = {
  background: "rgba(30, 64, 140, 0.45)",
  border: "1px solid rgba(96, 165, 250, 0.35)",
  borderRadius: 14,
  padding: 18,
  marginBottom: 14,
};

export default function Assessment({ autoType = null, onContinue }: AssessmentProps) {
  // The post-test opens straight away for the participant who took the pre-test
  const startNow = autoType === "post" && findRecord(currentName()) !== undefined;
  const [results, setResults] = useState<Result[]>(readResults);
  const [name, setName] = useState(currentName);
  const [age, setAge] = useState(() => findRecord(currentName())?.age ?? "");
  const [test, setTest] = useState<TestType | null>(startNow ? "post" : null);
  const [done, setDone] = useState(false);
  const [hasPre, setHasPre] = useState(false); // name already took the pre-test
  const [questions, setQuestions] = useState<Question[]>(() => (startNow ? shuffle(QUESTIONS) : QUESTIONS));
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [message, setMessage] = useState("");
  const busy = useRef(false);

  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const record = results.find((r) => same(r.name, name));

  function start(type: TestType) {
    if (!name.trim() || !age.trim()) return setMessage("Enter your name and age first.");
    if (type === "pre" && record?.pre !== undefined && autoType === "pre") {
      // This name already has a pre-test: tell the user instead of skipping silently
      remember(name);
      setHasPre(true);
      return setMessage(
        `"${record.name}" already took the pre-test (score ${record.pre}/20). Press Continue to start learning, or enter a different name.`
      );
    }
    if (type === "pre" && record?.pre !== undefined)
      return setMessage("This participant already took the pre-test.");
    if (type === "post" && record?.pre === undefined)
      return setMessage("Take the pre-test first.");
    if (type === "post" && record?.post !== undefined)
      return setMessage("This participant already took the post-test.");

    // The post-test uses the same questions in a different order
    setQuestions(type === "post" ? shuffle(QUESTIONS) : QUESTIONS);
    setAnswers({});
    setMessage("");
    setTest(type);
  }

  function remember(participant: string) {
    try {
      sessionStorage.setItem(CURRENT, participant.trim());
    } catch {
      // the post-test will ask for the name again
    }
  }

  async function play(question: Question) {
    if (busy.current || !question.sound) return;

    busy.current = true;
    await enableAudio();

    for (const note of question.sound) {
      playNote(note, 0);
      await new Promise((done) => setTimeout(done, 800));
    }
    busy.current = false;
  }

  function submit() {
    if (Object.keys(answers).length < QUESTIONS.length)
      return setMessage("Please answer all 20 questions.");

    const score = QUESTIONS.filter((item) => answers[item.id] === item.answer).length;
    const updated: Result = { ...(record ?? { name: name.trim(), age: age.trim() }) };
    if (test === "pre") updated.pre = score;
    else updated.post = score;

    const next = [...results.filter((r) => !same(r.name, name)), updated];

    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      return setMessage("Saving failed. Check your browser storage.");
    }

    setResults(next);
    remember(name);

    // After the automatic post-test, go straight to the chosen page (Composition)
    if (autoType === "post") {
      setTest(null);
      onContinue?.();
      return;
    }

    setDone(true);
    setTest(null);
    setMessage(
      test === "pre"
        ? `Pre-test saved. Score: ${score}/20. You may now use HandNote.`
        : `Post-test saved. Score: ${score}/20. Improvement: ${score - (updated.pre ?? 0)} points.`
    );
  }

  function downloadCsv() {
    const rows = results.map((r) => {
      const gain = r.pre !== undefined && r.post !== undefined ? r.post - r.pre : "";
      return [`"${r.name.replace(/"/g, '""')}"`, `"${r.age.replace(/"/g, '""')}"`, r.pre ?? "", r.post ?? "", gain].join(",");
    });
    const blob = new Blob([["Name,Age,Pre-test,Post-test,Improvement", ...rows].join("\n")], {
      type: "text/csv",
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "HandNote-test-results.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const inputStyle: CSSProperties = {
    padding: 10,
    borderRadius: 10,
    border: "1px solid #38bdf8",
    background: "#0b1736",
    color: "#fff",
  };

  return (
    <main style={{ maxWidth: 760, margin: "24px auto", padding: "0 16px", color: "#fff" }}>
      {test === null ? (
        <>
          {autoType && done && (
            <section style={card}>
              <p role="status">{message}</p>
              <button type="button" style={button} onClick={onContinue}>
                Continue
              </button>
            </section>
          )}

          <section style={{ ...card, display: autoType && done ? "none" : "block" }}>
            <h2>Pre-test and Post-test</h2>
            <p>Take the pre-test before using HandNote and the post-test after.</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <input style={inputStyle} placeholder="Full name" value={name} onChange={(e) => { setName(e.target.value); setHasPre(false); setMessage(""); }} />
              <input style={inputStyle} placeholder="Age" type="number" value={age} onChange={(e) => setAge(e.target.value)} />
              {autoType !== "post" && (
                <button type="button" style={button} onClick={() => start("pre")}>Start Pre-test</button>
              )}
              {autoType !== "pre" && (
                <button type="button" style={button} onClick={() => start("post")}>Start Post-test</button>
              )}
            </div>
            {message && <p role="status">{message}</p>}
            {autoType === "pre" && hasPre && (
              <button type="button" style={button} onClick={onContinue}>
                Continue to Learn Mode
              </button>
            )}
          </section>

          {!autoType && results.length > 0 && (
            <section style={{ ...card, overflowX: "auto" }}>
              <h3>Results (for researchers)</h3>
              <table style={{ width: "100%", textAlign: "left" }}>
                <thead>
                  <tr><th>Name</th><th>Age</th><th>Pre</th><th>Post</th><th>Improvement</th></tr>
                </thead>
                <tbody>
                  {results.map((r) => (
                    <tr key={r.name}>
                      <td>{r.name}</td>
                      <td>{r.age}</td>
                      <td>{r.pre ?? "-"}</td>
                      <td>{r.post ?? "-"}</td>
                      <td>{r.pre !== undefined && r.post !== undefined ? r.post - r.pre : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" style={{ ...button, marginTop: 12 }} onClick={downloadCsv}>
                Download Results (CSV)
              </button>{" "}
              <button
                type="button"
                style={{ ...button, marginTop: 12, background: "#b91c1c", borderColor: "#fca5a5" }}
                onClick={() => {
                  if (!window.confirm("Delete ALL saved test results on this computer? Download the CSV first.")) return;
                  localStorage.removeItem(KEY);
                  try { sessionStorage.removeItem(CURRENT); } catch { /* ignore */ }
                  setResults([]);
                  setMessage("All test results were deleted.");
                }}
              >
                Delete All Results
              </button>
            </section>
          )}
        </>
      ) : (
        <>
          <h2>{test === "pre" ? "Pre-test" : "Post-test"}</h2>

          {questions.map((item, number) => (
            <section key={item.id} style={card}>
              <small>{item.section}</small>
              <p><strong>{number + 1}. {item.text}</strong></p>

              {item.sound && (
                <button
                  type="button"
                  style={{ ...button, padding: "7px 16px", fontSize: 14, marginBottom: 10 }}
                  onClick={() => play(item)}
                >
                  Play Sound
                </button>
              )}

              {[...item.choices, "I don't know"].map((choice, position) => {
                const i = position === item.choices.length ? -1 : position; // -1 = I don't know
                return (
                <label key={choice} style={{ display: "block", padding: "4px 0", cursor: "pointer" }}>
                  <input
                    type="radio"
                    name={`q${item.id}`}
                    checked={answers[item.id] === i}
                    onChange={() => setAnswers((a) => ({ ...a, [item.id]: i }))}
                  />{" "}
                  {choice}
                </label>
                );
              })}
            </section>
          ))}

          {message && <p role="alert" style={{ color: "#f87171" }}>{message}</p>}
          <button type="button" style={button} onClick={submit}>Submit Test</button>{" "}
          <button type="button" style={button} onClick={() => { setTest(null); setMessage(""); if (autoType) onContinue?.(); }}>
            Cancel
          </button>
        </>
      )}
    </main>
  );
}