/** The recorded parts of a call: who speaks, and when each word lands, in
 *  seconds from the start of the file in public/youre-on/. The host's words
 *  come in parts, shown one at a time. Made with the recordings, so change a
 *  recording and its times together.
 *
 *  Sam and Priya are invented, and every voice here is made by a computer.
 *  public/licenses/youre-on-voices.txt says how. */
export type Word = readonly [at: number, word: string];
export type Line = {
  who: "Sam" | "Priya" | "host";
  at: number;
  to: number;
  parts: ReadonlyArray<ReadonlyArray<Word>>;
};
export type ClipName = "open" | "countdown" | "priya" | "result" | "your-side" | "both-sides";

export const CLIPS: Record<ClipName, { seconds: number; lines: readonly Line[] }> = {
  open: {
    seconds: 15.24,
    lines: [
      {
        who: "Sam",
        at: 1.25,
        to: 6.68,
        parts: [
          [
            [1.38, "Two"],
            [1.64, "nil!"],
            [1.89, "A"],
            [1.93, "clean"],
            [2.11, "sheet!"],
            [2.71, "An"],
            [2.81, "actual"],
            [3.03, "clean"],
            [3.29, "sheet!"],
            [4.21, "I’ve"],
            [4.35, "rung"],
            [4.61, "my"],
            [4.61, "dad."],
            [5.13, "I’ve"],
            [5.23, "rung"],
            [5.41, "my"],
            [5.51, "ex."],
            [5.99, "We’re"],
            [6.29, "staying"],
            [6.29, "up!"],
          ],
        ],
      },
      {
        who: "host",
        at: 7.03,
        to: 14.89,
        parts: [
          [
            [7.03, "That’s"],
            [7.35, "Sam,"],
            [7.83, "in"],
            [7.89, "Stockport."],
          ],
          [
            [8.87, "There’s"],
            [9.03, "one"],
            [9.19, "thing"],
            [9.39, "in"],
            [9.53, "there"],
            [9.69, "I"],
            [9.87, "can"],
            [10.01, "check,"],
            [10.47, "and"],
            [10.53, "I"],
            [10.71, "have."],
          ],
          [
            [11.63, "Neither"],
            [11.63, "of"],
            [11.89, "you"],
            [12.05, "knows"],
            [12.21, "what"],
            [12.47, "I"],
            [12.61, "found."],
          ],
          [
            [13.25, "You’ll"],
            [13.41, "both"],
            [13.59, "hear"],
            [13.85, "it"],
            [14.01, "when"],
            [14.17, "you"],
            [14.29, "answer"],
            [14.49, "him."],
          ],
        ],
      },
    ],
  },
  countdown: {
    seconds: 3.54,
    lines: [
      {
        who: "host",
        at: 0.15,
        to: 3.44,
        parts: [
          [
            [0.21, "Three."],
            [1.06, "Two."],
            [1.91, "One."],
            [2.86, "You’re"],
            [3.02, "on."],
          ],
        ],
      },
    ],
  },
  priya: {
    seconds: 8.41,
    lines: [
      {
        who: "Priya",
        at: 0.15,
        to: 8.06,
        parts: [
          [
            [0.15, "Sam."],
            [0.53, "It"],
            [1.53, "was"],
            [1.65, "Forest."],
            [2.09, "At"],
            [2.87, "home."],
            [3.31, "It"],
            [3.91, "took"],
            [4.07, "you"],
            [4.34, "seventeen"],
            [4.61, "games"],
            [5.09, "to"],
            [5.31, "keep"],
            [5.45, "one"],
            [5.73, "clean"],
            [6.01, "sheet,"],
            [6.37, "and"],
            [6.87, "you’re"],
            [7.03, "planning"],
            [7.29, "a"],
            [7.45, "parade."],
          ],
        ],
      },
    ],
  },
  result: {
    seconds: 14.42,
    lines: [
      {
        who: "host",
        at: 0.75,
        to: 11.39,
        parts: [
          [
            [0.75, "Right."],
            [1.4, "Here’s"],
            [1.58, "what"],
            [1.66, "I"],
            [1.78, "checked."],
          ],
          [
            [2.44, "It’s"],
            [2.62, "their"],
            [2.78, "first"],
            [3.06, "clean"],
            [3.38, "sheet"],
            [3.68, "in"],
            [4.0, "seventeen"],
            [4.32, "league"],
            [4.58, "games."],
          ],
          [
            [5.0, "And"],
            [5.5, "they’re"],
            [5.66, "out"],
            [5.8, "of"],
            [5.96, "the"],
            [6.04, "bottom"],
            [6.26, "three."],
            [7.14, "By"],
            [7.26, "one"],
            [7.5, "point."],
          ],
          [
            [7.96, "So"],
            [8.08, "he’s"],
            [8.28, "right."],
            [8.94, "Tonight."],
          ],
          [
            [9.54, "Will"],
            [9.62, "they"],
            [9.74, "stay"],
            [9.94, "up?"],
            [10.56, "That’s"],
            [10.72, "for"],
            [10.84, "you"],
            [11.03, "two."],
          ],
        ],
      },
      {
        who: "Sam",
        at: 11.74,
        to: 13.82,
        parts: [
          [
            [11.74, "One"],
            [11.98, "point!"],
            [12.74, "So"],
            [12.82, "the"],
            [12.92, "parade’s"],
            [13.28, "back"],
            [13.42, "on."],
          ],
        ],
      },
    ],
  },
  "your-side": {
    seconds: 5.96,
    lines: [
      {
        who: "host",
        at: 0.25,
        to: 5.76,
        parts: [
          [
            [0.25, "That’s"],
            [0.47, "one"],
            [0.67, "side"],
            [0.97, "of"],
            [1.11, "it."],
            [1.69, "I’ve"],
            [1.83, "got"],
            [1.95, "something"],
            [2.17, "to"],
            [2.41, "say"],
            [2.59, "about"],
            [2.79, "that."],
          ],
          [
            [3.49, "You’ll"],
            [3.69, "both"],
            [3.87, "hear"],
            [4.09, "it"],
            [4.25, "when"],
            [4.39, "you"],
            [4.53, "answer."],
          ],
          [
            [5.21, "You’re"],
            [5.39, "on."],
          ],
        ],
      },
    ],
  },
  "both-sides": {
    seconds: 3.82,
    lines: [
      {
        who: "host",
        at: 0.75,
        to: 3.62,
        parts: [
          [
            [0.75, "Right."],
            [1.03, "You’ve"],
            [1.52, "both"],
            [1.7, "had"],
            [1.86, "your"],
            [2.02, "say."],
          ],
          [
            [2.7, "Here’s"],
            [2.96, "what"],
            [3.02, "I"],
            [3.16, "checked."],
          ],
        ],
      },
    ],
  },
};
