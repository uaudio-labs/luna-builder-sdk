/**
 * LUNA's Chord ruler as `session.musical.chords` (fact 100): a name at a tick, one per tick,
 * written with `set_chord` and removed with `delete_chord`. From LUNA 3.1.3 each entry also
 * stores the chord LUNA read from its name, as `chord.structure` (fact 263).
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';
import { readChordStructure } from '../../src/model/chords';

const BAR = Luna.WHOLE_NOTE;

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { name: 'Demo' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  return { engine, luna, session };
}

const posted = (engine: Luna.MockEngine, command: string) => engine.requests.filter((r) => r.verb === 'post' && r.path.endsWith(`/${command}`));
const names = (session: Luna.Session) => session.musical.chords.sorted.map((c) => [c.location.value, c.name.value]);

describe('parseChord', () => {
  it('splits root, type and slash bass the way LUNA spells chords', () => {
    expect(Luna.parseChord('C')).toEqual({ root: 'C', type: '', bass: null });
    expect(Luna.parseChord('Am7/G')).toEqual({ root: 'A', type: 'm7', bass: 'G' });
    expect(Luna.parseChord('F#m7b5')).toEqual({ root: 'F#', type: 'm7b5', bass: null });
    expect(Luna.parseChord('B♭maj7/D')).toEqual({ root: 'Bb', type: 'maj7', bass: 'D' });
    expect(Luna.parseChord('N.C.')).toBeUndefined();
  });

  it('reads a lowercase root or bass as the note, upper-cased', () => {
    expect(Luna.parseChord('am7')).toEqual({ root: 'A', type: 'm7', bass: null });
    expect(Luna.parseChord('bb')).toEqual({ root: 'Bb', type: '', bass: null });
    expect(Luna.parseChord('f#m/c#')).toEqual({ root: 'F#', type: 'm', bass: 'C#' });
    expect(Luna.parseChord('e')).toEqual({ root: 'E', type: '', bass: null });
    expect(Luna.parseChord('cmaj7')).toEqual({ root: 'C', type: 'maj7', bass: null });
  });

  it('leaves ordinary words starting with a note letter as text', () => {
    for (const word of ['bridge', 'chorus', 'end', 'fill', 'drop', 'break', 'add', 'fade']) expect(Luna.parseChord(word)).toBeUndefined();
  });

  it('ignores spaces around the slash', () => {
    expect(Luna.parseChord('C / E')).toEqual({ root: 'C', type: '', bass: 'E' });
    expect(Luna.parseChord('Am7/ G')).toEqual({ root: 'A', type: 'm7', bass: 'G' });
    expect(Luna.parseChord('Dsus4 /A')).toEqual({ root: 'D', type: 'sus4', bass: 'A' });
  });
});

describe('session.musical.chords', () => {
  it('writes a progression in one undo entry and lists it in order', async () => {
    const { engine, session } = await connected();
    await session.musical.setChords(
      ['C', 'Am', 'F', 'G'].map((name, i) => ({ tick: i * BAR, name })),
      { replaceRange: [0, 4 * BAR] },
    );
    expect(names(session)).toEqual([[0, 'C'], [BAR, 'Am'], [2 * BAR, 'F'], [3 * BAR, 'G']]);
    expect(engine.transactions).toEqual(['begin', 'commit']);
    expect(posted(engine, 'set_chord')).toHaveLength(4);
  });

  it('replaces only the span it is given, and rewrites nothing already right', async () => {
    const { engine, session } = await connected();
    engine.addChord('abc', 0, 'C');
    engine.addChord('abc', BAR, 'Dm');
    engine.addChord('abc', 2 * BAR, 'E');
    engine.addChord('abc', 8 * BAR, 'G');
    await engine.settled();
    await session.musical.chords.reload();
    const kept = session.musical.chords.at(0)!;

    await session.musical.setChords([{ tick: 0, name: 'C' }, { tick: BAR, name: 'Am' }], { replaceRange: [0, 4 * BAR] });
    expect(names(session)).toEqual([[0, 'C'], [BAR, 'Am'], [8 * BAR, 'G']]);
    expect(session.musical.chords.at(0)).toBe(kept);
    expect(posted(engine, 'set_chord').map((r) => (r.data as { name: string }).name)).toEqual(['Am']);
    expect(posted(engine, 'delete_chord')).toHaveLength(1);
  });

  it('makes no undo entry when the ruler already holds the progression', async () => {
    const { engine, session } = await connected();
    await session.musical.setChords([{ tick: 0, name: 'C' }]);
    engine.transactions.length = 0;
    await session.musical.setChords([{ tick: 0, name: 'C' }]);
    expect(engine.transactions).toEqual([]);
  });

  it('follows a chord the user adds in LUNA', async () => {
    const { engine, luna, session } = await connected();
    let notified = 0;
    session.musical.chords.onChange(() => notified++);
    engine.addChord('abc', 2 * BAR, 'C/E');
    await engine.settled();
    await luna.settled();
    const chord = session.musical.chords.at(2 * BAR)!;
    expect(notified).toBeGreaterThan(0);
    expect([chord.location.value, chord.name.value]).toEqual([2 * BAR, 'C/E']);
    expect(chord.parsed).toEqual({ root: 'C', type: '', bass: 'E' });
  });

  it('adds, renames, moves and deletes a chord, each resolving with the change visible', async () => {
    const { engine, session } = await connected();
    const chord = await session.musical.addChord(0, 'C');
    await chord.rename('C/E');
    expect(chord.name.value).toBe('C/E');
    expect(chord.parsed?.bass).toBe('E');
    await chord.moveTo(BAR);
    expect(chord.location.value).toBe(BAR);
    await chord.moveTo(BAR);
    expect(posted(engine, 'set_chord')).toHaveLength(3);
    await chord.delete();
    expect(session.musical.chords.items).toEqual([]);
    expect(posted(engine, 'delete_chord')).toHaveLength(1);
  });

  it('replaces the chord already at a tick, as LUNA does', async () => {
    const { session } = await connected();
    await session.musical.addChord(0, 'C');
    await session.musical.addChord(0, 'Cmaj7');
    expect(names(session)).toEqual([[0, 'Cmaj7']]);
  });

  it('matches names LUNA stores with ASCII accidentals', async () => {
    const { session } = await connected();
    const chord = await session.musical.addChord(0, 'B♭');
    expect(chord.name.value).toBe('Bb');
    await session.musical.setChords([{ tick: BAR, name: 'F♯' }]);
    expect(names(session)).toEqual([[0, 'Bb'], [BAR, 'F#']]);
  });

  it('clears the ruler', async () => {
    const { session } = await connected();
    await session.musical.setChords([{ tick: 0, name: 'C' }, { tick: BAR, name: 'G' }]);
    await session.musical.clearChords();
    expect(session.musical.chords.items).toEqual([]);
  });

  it('refuses bad input before the wire', async () => {
    const { engine, session } = await connected();
    await expect(session.musical.addChord(1.5, 'C')).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(session.musical.addChord(0, ' ')).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(session.musical.setChords([{ tick: 0, name: 'C' }, { tick: 0, name: 'G' }])).rejects.toMatchObject({ code: 'out_of_range' });
    expect(posted(engine, 'set_chord')).toHaveLength(0);
  });
});

// What LUNA 3.1.3 stored for these names, copied from a live read (fact 263).
const STORED = {
  'C/E': '{"name":"C/E","root":0,"bass":4,"intervals":[0,4,7],"root_fifths":0,"bass_fifths":4}',
  Bbm7: '{"name":"Bbm7","root":10,"bass":10,"intervals":[0,3,7,10],"root_fifths":-2}',
  'N.C.': '{"name":"N.C.","no_chord":true}',
  'Verse riff': '{"name":"Verse riff"}',
};

describe('readChordStructure (fact 263)', () => {
  it('reads a chord, a slash chord, N.C. and a label as LUNA stores them', () => {
    expect(readChordStructure(STORED['C/E'], 'C/E')).toEqual({ kind: 'chord', name: 'C/E', root: 0, bass: 4, intervals: [0, 4, 7], rootFifths: 0, bassFifths: 4 });
    expect(readChordStructure(STORED.Bbm7, 'Bbm7')).toEqual({ kind: 'chord', name: 'Bbm7', root: 10, bass: 10, intervals: [0, 3, 7, 10], rootFifths: -2 });
    expect(readChordStructure(STORED['N.C.'], 'N.C.')).toEqual({ kind: 'no_chord', name: 'N.C.' });
    expect(readChordStructure(STORED['Verse riff'], 'Verse riff')).toEqual({ kind: 'label', name: 'Verse riff' });
  });

  it('has nothing when LUNA stored nothing: a LUNA before 3.1.3', () => {
    expect(readChordStructure(undefined, 'C')).toBeUndefined();
    expect(readChordStructure(null, 'C')).toBeUndefined();
    expect(readChordStructure('', 'C')).toBeUndefined();
    expect(readChordStructure(STORED['C/E'], undefined)).toBeUndefined();
  });

  it('has nothing for a stored chord made from another name, as an older LUNA renaming it leaves', () => {
    expect(readChordStructure(STORED['C/E'], 'Am')).toBeUndefined();
  });

  it('has nothing for JSON it cannot read, or a chord missing some of its members', () => {
    expect(readChordStructure('{not json', 'C')).toBeUndefined();
    expect(readChordStructure('[1]', 'C')).toBeUndefined();
    expect(readChordStructure('{"root":0,"bass":0,"intervals":[0,4,7]}', 'C')).toBeUndefined();
    expect(readChordStructure('{"name":"C","root":0,"intervals":[0,4,7]}', 'C')).toBeUndefined();
    expect(readChordStructure('{"name":"C","root":0,"bass":0}', 'C')).toBeUndefined();
    expect(readChordStructure('{"name":"C","root":12,"bass":0,"intervals":[0,4,7]}', 'C')).toBeUndefined();
    expect(readChordStructure('{"name":"C","root":0,"bass":0,"intervals":[0,"4",7]}', 'C')).toBeUndefined();
  });

  it('ignores members it does not know, so the format can grow', () => {
    expect(readChordStructure('{"name":"C","root":0,"bass":0,"intervals":[0,4,7],"quality":"major","root_fifths":0}', 'C')).toEqual({ kind: 'chord', name: 'C', root: 0, bass: 0, intervals: [0, 4, 7], rootFifths: 0 });
  });
});

describe('chord.structure', () => {
  it("gives LUNA's reading of each chord on the ruler", async () => {
    const { session } = await connected();
    await session.musical.setChords([{ tick: 0, name: 'C/E' }, { tick: BAR, name: 'B♭m7' }, { tick: 2 * BAR, name: 'N.C.' }, { tick: 3 * BAR, name: 'Chorus' }]);
    expect(session.musical.chords.sorted.map((c) => c.structure.value)).toEqual([
      { kind: 'chord', name: 'C/E', root: 0, bass: 4, intervals: [0, 4, 7], rootFifths: 0, bassFifths: 4 },
      { kind: 'chord', name: 'Bbm7', root: 10, bass: 10, intervals: [0, 3, 7, 10], rootFifths: -2 },
      { kind: 'no_chord', name: 'N.C.' },
      { kind: 'label', name: 'Chorus' },
    ]);
  });

  it('follows a rename, from the SDK or the user, and notifies', async () => {
    const { engine, luna, session } = await connected();
    const chord = await session.musical.addChord(0, 'C');
    let notified = 0;
    chord.structure.onChange(() => notified++);
    await chord.rename('Am7/G');
    // Current as soon as rename() resolves, as measured on LUNA (fact 263).
    expect(chord.structure.value).toMatchObject({ kind: 'chord', root: 9, bass: 7, intervals: [0, 3, 7, 10] });
    engine.renameChord(chord.path, 'G7');
    await engine.settled();
    await luna.settled();
    expect(chord.structure.value).toMatchObject({ kind: 'chord', name: 'G7', root: 7, bass: 7 });
    expect(notified).toBeGreaterThanOrEqual(2);
  });

  it("stores the same JSON as LUNA 3.1.3 for the chords the mock knows", async () => {
    // Read from LUNA's own `chord` column (fact 263); LUNA's parser reads far more than the mock.
    const live: Record<string, string> = {
      ...STORED,
      C: '{"name":"C","root":0,"bass":0,"intervals":[0,4,7],"root_fifths":0}',
      'Am7/G': '{"name":"Am7/G","root":9,"bass":7,"intervals":[0,3,7,10],"root_fifths":3,"bass_fifths":1}',
      'F#m7b5/C': '{"name":"F#m7b5/C","root":6,"bass":0,"intervals":[0,3,6,10],"root_fifths":6,"bass_fifths":0}',
      'Am7 / G': '{"name":"Am7 / G","root":9,"bass":7,"intervals":[0,3,7,10],"root_fifths":3,"bass_fifths":1}',
      Gsus: '{"name":"Gsus","root":7,"bass":7,"intervals":[0,5,7],"root_fifths":1}',
      am7: '{"name":"am7","root":9,"bass":9,"intervals":[0,3,7,10],"root_fifths":3}',
      bb: '{"name":"bb","root":10,"bass":10,"intervals":[0,4,7],"root_fifths":-2}',
      'f#m': '{"name":"f#m","root":6,"bass":6,"intervals":[0,3,7],"root_fifths":6}',
      Chorus: '{"name":"Chorus"}',
      bridge: '{"name":"bridge"}',
      X7: '{"name":"X7"}',
      'Cmin': '{"name":"Cmin","root":0,"bass":0,"intervals":[0,3,7],"root_fifths":0}',
      'Cdim': '{"name":"Cdim","root":0,"bass":0,"intervals":[0,3,6],"root_fifths":0}',
      'Cdim7': '{"name":"Cdim7","root":0,"bass":0,"intervals":[0,3,6,9],"root_fifths":0}',
      'Caug': '{"name":"Caug","root":0,"bass":0,"intervals":[0,4,8],"root_fifths":0}',
      'C+': '{"name":"C+","root":0,"bass":0,"intervals":[0,4,8],"root_fifths":0}',
      'Csus2': '{"name":"Csus2","root":0,"bass":0,"intervals":[0,2,7],"root_fifths":0}',
      'Csus4': '{"name":"Csus4","root":0,"bass":0,"intervals":[0,5,7],"root_fifths":0}',
      'C7sus4': '{"name":"C7sus4","root":0,"bass":0,"intervals":[0,5,7,10],"root_fifths":0}',
      'C6': '{"name":"C6","root":0,"bass":0,"intervals":[0,4,7,9],"root_fifths":0}',
      'Cm6': '{"name":"Cm6","root":0,"bass":0,"intervals":[0,3,7,9],"root_fifths":0}',
      'Cadd9': '{"name":"Cadd9","root":0,"bass":0,"intervals":[0,4,7,14],"root_fifths":0}',
      'C9': '{"name":"C9","root":0,"bass":0,"intervals":[0,4,7,10,14],"root_fifths":0}',
      'Cmaj9': '{"name":"Cmaj9","root":0,"bass":0,"intervals":[0,4,7,11,14],"root_fifths":0}',
      'Cm9': '{"name":"Cm9","root":0,"bass":0,"intervals":[0,3,7,10,14],"root_fifths":0}',
      NC: '{"name":"NC","no_chord":true}',
      'n/c': '{"name":"n/c","no_chord":true}',
      Tacet: '{"name":"Tacet","no_chord":true}',
    };
    const { luna, session } = await connected();
    const ticks = Object.keys(live).map((name, i) => ({ tick: i * BAR, name }));
    await session.musical.setChords(ticks);
    for (const { tick, name } of ticks) {
      const chord = session.musical.chords.at(tick)!;
      expect([name, await luna.raw.get(`${chord.path}/chord`, { flatvalue: true })]).toEqual([name, live[name]]);
    }
  });

  it('is read-only, as in LUNA', async () => {
    const { luna, session } = await connected();
    const chord = await session.musical.addChord(0, 'C');
    await expect(luna.raw.set(`${chord.path}/chord`, '{"name":"C"}')).rejects.toMatchObject({ code: 'uasrv.read_only' });
  });

  it('is undefined on a LUNA from before 3.1.3, where parsed still reads the name', async () => {
    const engine = new Luna.MockEngine({ chordStructure: false });
    engine.addSession('abc', { name: 'Demo' });
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port() });
    const session = await luna.session();
    await session.ready();
    const chord = await session.musical.addChord(0, 'C/E');
    expect(chord.structure.value).toBeUndefined();
    expect(chord.parsed).toEqual({ root: 'C', type: '', bass: 'E' });
    await chord.rename('Am');
    expect(chord.structure.value).toBeUndefined();
    expect(chord.name.value).toBe('Am');
  });
});
