import type { Octave } from "./audio";
import type { NoteId } from "./notes";

export type SongNote = { id: NoteId; octave: Octave; beats: number };
export type Song = { title: string; tempo: number; lines: SongNote[][] };

// Accuracy needed to pass a level
export const PASS_ACCURACY = 80;

// HandTracker stays quiet while this is true (the level plays the sound)
export const trackerSound = { muted: false };

// "re+:2" = higher Re for 2 beats, "sol-" = lower Sol. Default is 1 beat.
function song(title: string, tempo: number, ...lines: string[]): Song {
  return {
    title,
    tempo,
    lines: lines.map((line) =>
      line.split(" ").map((token) => {
        const [name, beats = "1"] = token.split(":");
        const octave: Octave = name.endsWith("+") ? 1 : name.endsWith("-") ? -1 : 0;

        return { id: name.replace(/[+-]$/, "") as NoteId, octave, beats: Number(beats) };
      })
    ),
  };
}

export const MEDIUM_LEVELS: Song[] = [
  song("First Steps", 90, "do re mi:2", "mi re do:2"),
  song("Middle Notes", 90, "mi fa sol:2", "sol fa mi:2"),
  song("Upper Notes", 90, "sol la ti highDo:2", "highDo ti la sol:2"),
  song("Note Jumps", 90, "do mi sol highDo:2", "highDo sol mi do:2"),
  song("Full Scale", 90, "do re mi fa sol la ti highDo:2", "highDo ti la sol fa mi re do:2"),
];

export const HARD_LEVELS: Song[] = [
  song("Hot Cross Buns", 100,
    "mi re do:2", "mi re do:2",
    "do:.5 do:.5 do:.5 do:.5 re:.5 re:.5 re:.5 re:.5", "mi re do:2"),
  song("Mary Had a Little Lamb", 110,
    "mi re do re mi mi mi:2", "re re re:2 mi sol sol:2",
    "mi re do re mi mi mi mi", "re re mi re do:4"),
  song("Au Clair de la Lune", 100,
    "do do do re mi:2 re:2", "do mi re re do:4"),
  song("Twinkle Twinkle Little Star", 100,
    "do do sol sol la la sol:2", "fa fa mi mi re re do:2",
    "sol sol fa fa mi mi re:2", "sol sol fa fa mi mi re:2",
    "do do sol sol la la sol:2", "fa fa mi mi re re do:2"),
  song("Ode to Joy", 110,
    "mi mi fa sol sol fa mi re", "do do re mi mi:1.5 re:.5 re:2",
    "mi mi fa sol sol fa mi re", "do do re mi re:1.5 do:.5 do:2"),
  song("Frère Jacques", 110,
    "do re mi do do re mi do", "mi fa sol:2 mi fa sol:2",
    "sol:.5 la:.5 sol:.5 fa:.5 mi do", "sol:.5 la:.5 sol:.5 fa:.5 mi do",
    "do sol- do:2 do sol- do:2"),
  song("London Bridge", 110,
    "sol:1.5 la:.5 sol fa mi fa sol:2", "re mi fa:2 mi fa sol:2",
    "sol:1.5 la:.5 sol fa mi fa sol:2", "re:2 sol:2 mi do:3"),
  song("Jingle Bells", 120,
    "mi mi mi:2 mi mi mi:2", "mi sol do:1.5 re:.5 mi:4",
    "fa fa fa:1.5 fa:.5 fa mi mi mi:.5 mi:.5", "mi re re mi re:2 sol:2"),
  song("Row, Row, Row Your Boat", 90,
    "do do do:.75 re:.25 mi", "mi:.75 re:.25 mi:.75 fa:.25 sol:2",
    "highDo:.33 highDo:.33 highDo:.34 sol:.33 sol:.33 sol:.34 mi:.33 mi:.33 mi:.34 do:.33 do:.33 do:.34",
    "sol:.75 fa:.25 mi:.75 re:.25 do:2"),
  song("Happy Birthday", 100,
    "sol:.75 sol:.25 la sol highDo ti:2",
    "sol:.75 sol:.25 la sol re+ highDo:2",
    "sol:.75 sol:.25 sol+ mi+ highDo ti la:2",
    "fa+:.75 fa+:.25 mi+ highDo re+ highDo:2"),
];