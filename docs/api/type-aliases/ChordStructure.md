# Type Alias: ChordStructure

```ts
type ChordStructure = 
  | {
  bass: number;
  bassFifths?: number;
  intervals: number[];
  kind: "chord";
  name: string;
  root: number;
  rootFifths?: number;
}
  | {
  kind: "no_chord";
  name: string;
}
  | {
  kind: "label";
  name: string;
};
```

The chord LUNA read from a Chord ruler name (fact 263), as [Chord.structure](../classes/Chord.md#structure) gives it.
`kind` says what LUNA made of the name:

- `'chord'`: a chord symbol. `root` and `bass` are pitch classes (0 = C ... 11 = B); `bass`
  equals `root` except for a slash chord. `intervals` are ascending semitones from the root,
  starting at 0, and may pass the octave (14 is a 9th). The slash bass is not in them.
  `rootFifths` and `bassFifths` keep the written spelling as a position on the circle of
  fifths (C = 0, G = 1, F = -1, Bb = -2, F# = 6); absent when LUNA has no spelling.
- `'no_chord'`: the `N.C.` marker.
- `'label'`: text that is no chord symbol, such as `Verse riff` or `Chorus`.
