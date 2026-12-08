/**
 * Shared Chord Diagram Utility for Web & Mobile
 * Calculates Piano keyboard highlights and Guitar fretboard fingerings for worship chords.
 */

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const NOTE_TO_SEMITONE = {
  'C': 0, 'B#': 0,
  'C#': 1, 'Db': 1,
  'D': 2,
  'D#': 3, 'Eb': 3,
  'E': 4, 'Fb': 4,
  'F': 5, 'E#': 5,
  'F#': 6, 'Gb': 6,
  'G': 7,
  'G#': 8, 'Ab': 8,
  'A': 9,
  'A#': 10, 'Bb': 10,
  'B': 11, 'Cb': 11,
};

// Chord intervals relative to root
const CHORD_FORMULAS = {
  '': [0, 4, 7],               // Major
  'm': [0, 3, 7],              // Minor
  'min': [0, 3, 7],
  '7': [0, 4, 7, 10],          // Dominant 7
  'maj7': [0, 4, 7, 11],       // Major 7
  'M7': [0, 4, 7, 11],
  'm7': [0, 3, 7, 10],         // Minor 7
  'min7': [0, 3, 7, 10],
  'sus4': [0, 5, 7],           // Suspended 4
  'sus': [0, 5, 7],
  'sus2': [0, 2, 7],           // Suspended 2
  'add9': [0, 4, 7, 14],       // Add 9
  '2': [0, 2, 4, 7],
  'dim': [0, 3, 6],            // Diminished
  'dim7': [0, 3, 6, 9],
  '°': [0, 3, 6],
  'aug': [0, 4, 8],            // Augmented
  '+': [0, 4, 8],
  '6': [0, 4, 7, 9],           // Major 6
  'm6': [0, 3, 7, 9],
  '9': [0, 4, 7, 10, 14],      // Dominant 9
  'maj9': [0, 4, 7, 11, 14],
  'm9': [0, 3, 7, 10, 14],
  '5': [0, 7],                 // Power chord
  'm7b5': [0, 3, 6, 10],       // Half-diminished
};

// Curated Guitar Chord Library (Frets: low E to high e, -1 = muted 'x', 0 = open 'o')
const GUITAR_LIBRARY = {
  // C family
  'C': [
    { frets: [-1, 3, 2, 0, 1, 0], fingers: [0, 3, 2, 0, 1, 0], baseFret: 1, barres: [], name: 'Standard Open' },
    { frets: [-1, -1, 5, 5, 5, 3], fingers: [0, 0, 3, 3, 3, 1], baseFret: 3, barres: [3], name: 'Barre (3rd Fret)' },
    { frets: [8, 10, 10, 9, 8, 8], fingers: [1, 3, 4, 2, 1, 1], baseFret: 8, barres: [8], name: 'Barre (8th Fret)' },
  ],
  'Cm': [
    { frets: [-1, 3, 5, 5, 4, 3], fingers: [0, 1, 3, 4, 2, 1], baseFret: 3, barres: [3], name: 'Barre (3rd Fret)' },
    { frets: [8, 10, 10, 8, 8, 8], fingers: [1, 3, 4, 1, 1, 1], baseFret: 8, barres: [8], name: 'Barre (8th Fret)' },
  ],
  'C7': [
    { frets: [-1, 3, 2, 3, 1, 0], fingers: [0, 3, 2, 4, 1, 0], baseFret: 1, barres: [], name: 'Open C7' },
  ],
  'Cmaj7': [
    { frets: [-1, 3, 2, 0, 0, 0], fingers: [0, 3, 2, 0, 0, 0], baseFret: 1, barres: [], name: 'Open Cmaj7' },
    { frets: [-1, 3, 5, 4, 5, 3], fingers: [0, 1, 3, 2, 4, 1], baseFret: 3, barres: [3], name: 'Barre Cmaj7' },
  ],
  'Csus4': [
    { frets: [-1, 3, 3, 0, 1, 0], fingers: [0, 3, 4, 0, 1, 0], baseFret: 1, barres: [], name: 'Open Csus4' },
  ],
  'Csus2': [
    { frets: [-1, 3, 0, 0, 1, 0], fingers: [0, 3, 0, 0, 1, 0], baseFret: 1, barres: [], name: 'Open Csus2' },
  ],
  'Cadd9': [
    { frets: [-1, 3, 2, 0, 3, 0], fingers: [0, 2, 1, 0, 3, 0], baseFret: 1, barres: [], name: 'Open Cadd9' },
    { frets: [-1, 3, 2, 0, 3, 3], fingers: [0, 2, 1, 0, 3, 4], baseFret: 1, barres: [], name: 'Worship Cadd9' },
  ],

  // D family
  'D': [
    { frets: [-1, -1, 0, 2, 3, 2], fingers: [0, 0, 0, 1, 3, 2], baseFret: 1, barres: [], name: 'Standard Open' },
    { frets: [-1, 5, 7, 7, 7, 5], fingers: [0, 1, 3, 3, 3, 1], baseFret: 5, barres: [5], name: 'Barre (5th Fret)' },
  ],
  'Dm': [
    { frets: [-1, -1, 0, 2, 3, 1], fingers: [0, 0, 0, 2, 3, 1], baseFret: 1, barres: [], name: 'Standard Open' },
    { frets: [-1, 5, 7, 7, 6, 5], fingers: [0, 1, 3, 4, 2, 1], baseFret: 5, barres: [5], name: 'Barre (5th Fret)' },
  ],
  'D7': [
    { frets: [-1, -1, 0, 2, 1, 2], fingers: [0, 0, 0, 2, 1, 3], baseFret: 1, barres: [], name: 'Open D7' },
  ],
  'Dmaj7': [
    { frets: [-1, -1, 0, 2, 2, 2], fingers: [0, 0, 0, 1, 2, 3], baseFret: 1, barres: [], name: 'Open Dmaj7' },
  ],
  'Dsus4': [
    { frets: [-1, -1, 0, 2, 3, 3], fingers: [0, 0, 0, 1, 2, 4], baseFret: 1, barres: [], name: 'Open Dsus4' },
  ],
  'Dsus2': [
    { frets: [-1, -1, 0, 2, 3, 0], fingers: [0, 0, 0, 1, 3, 0], baseFret: 1, barres: [], name: 'Open Dsus2' },
  ],
  'D/F#': [
    { frets: [2, 0, 0, 2, 3, 2], fingers: [1, 0, 0, 2, 4, 3], baseFret: 1, barres: [], name: 'Worship D/F# (Thumb or 1)' },
    { frets: [2, -1, 0, 2, 3, 2], fingers: [1, 0, 0, 2, 4, 3], baseFret: 1, barres: [], name: 'Muted 5th D/F#' },
  ],

  // E family
  'E': [
    { frets: [0, 2, 2, 1, 0, 0], fingers: [0, 2, 3, 1, 0, 0], baseFret: 1, barres: [], name: 'Standard Open' },
    { frets: [7, 7, 9, 9, 9, 7], fingers: [1, 1, 3, 3, 3, 1], baseFret: 7, barres: [7], name: 'Barre (7th Fret)' },
  ],
  'Em': [
    { frets: [0, 2, 2, 0, 0, 0], fingers: [0, 2, 3, 0, 0, 0], baseFret: 1, barres: [], name: 'Standard Open' },
    { frets: [0, 2, 2, 0, 3, 3], fingers: [0, 1, 2, 0, 3, 4], baseFret: 1, barres: [], name: 'Worship Em7 Open' },
  ],
  'E7': [
    { frets: [0, 2, 0, 1, 0, 0], fingers: [0, 2, 0, 1, 0, 0], baseFret: 1, barres: [], name: 'Open E7' },
  ],
  'Esus4': [
    { frets: [0, 2, 2, 2, 0, 0], fingers: [0, 2, 3, 4, 0, 0], baseFret: 1, barres: [], name: 'Open Esus4' },
  ],
  'Em7': [
    { frets: [0, 2, 2, 0, 3, 0], fingers: [0, 2, 3, 0, 4, 0], baseFret: 1, barres: [], name: 'Open Em7' },
    { frets: [0, 2, 2, 0, 3, 3], fingers: [0, 1, 2, 0, 3, 4], baseFret: 1, barres: [], name: 'Modern Worship Em7' },
  ],

  // F family
  'F': [
    { frets: [1, 3, 3, 2, 1, 1], fingers: [1, 3, 4, 2, 1, 1], baseFret: 1, barres: [1], name: 'Full Barre F' },
    { frets: [-1, -1, 3, 2, 1, 1], fingers: [0, 0, 3, 2, 1, 1], baseFret: 1, barres: [1], name: 'Easy 4-String F' },
    { frets: [-1, 3, 3, 2, 1, 0], fingers: [0, 3, 4, 2, 1, 0], baseFret: 1, barres: [], name: 'Fmaj7 (No Barre)' },
  ],
  'Fm': [
    { frets: [1, 3, 3, 1, 1, 1], fingers: [1, 3, 4, 1, 1, 1], baseFret: 1, barres: [1], name: 'Full Barre Fm' },
  ],
  'F#m': [
    { frets: [2, 4, 4, 2, 2, 2], fingers: [1, 3, 4, 1, 1, 1], baseFret: 2, barres: [2], name: 'Barre (2nd Fret)' },
    { frets: [-1, 4, 4, 2, 0, 0], fingers: [0, 3, 4, 2, 0, 0], baseFret: 2, barres: [], name: 'Acoustic Open F#m11' },
  ],

  // G family
  'G': [
    { frets: [3, 2, 0, 0, 3, 3], fingers: [2, 1, 0, 0, 3, 4], baseFret: 1, barres: [], name: 'Modern Worship G' },
    { frets: [3, 2, 0, 0, 0, 3], fingers: [3, 2, 0, 0, 0, 4], baseFret: 1, barres: [], name: 'Traditional Open G' },
    { frets: [3, 5, 5, 4, 3, 3], fingers: [1, 3, 4, 2, 1, 1], baseFret: 3, barres: [3], name: 'Barre (3rd Fret)' },
  ],
  'Gm': [
    { frets: [3, 5, 5, 3, 3, 3], fingers: [1, 3, 4, 1, 1, 1], baseFret: 3, barres: [3], name: 'Barre (3rd Fret)' },
  ],
  'G7': [
    { frets: [3, 2, 0, 0, 0, 1], fingers: [3, 2, 0, 0, 0, 1], baseFret: 1, barres: [], name: 'Open G7' },
  ],
  'Gsus4': [
    { frets: [3, 2, 0, 0, 1, 3], fingers: [3, 2, 0, 0, 1, 4], baseFret: 1, barres: [], name: 'Open Gsus4' },
  ],
  'G/B': [
    { frets: [-1, 2, 0, 0, 3, 3], fingers: [0, 1, 0, 0, 3, 4], baseFret: 1, barres: [], name: 'Worship G/B' },
  ],

  // A family
  'A': [
    { frets: [-1, 0, 2, 2, 2, 0], fingers: [0, 0, 1, 2, 3, 0], baseFret: 1, barres: [], name: 'Standard Open' },
    { frets: [5, 7, 7, 6, 5, 5], fingers: [1, 3, 4, 2, 1, 1], baseFret: 5, barres: [5], name: 'Barre (5th Fret)' },
  ],
  'Am': [
    { frets: [-1, 0, 2, 2, 1, 0], fingers: [0, 0, 2, 3, 1, 0], baseFret: 1, barres: [], name: 'Standard Open' },
    { frets: [5, 7, 7, 5, 5, 5], fingers: [1, 3, 4, 1, 1, 1], baseFret: 5, barres: [5], name: 'Barre (5th Fret)' },
  ],
  'A7': [
    { frets: [-1, 0, 2, 0, 2, 0], fingers: [0, 0, 2, 0, 3, 0], baseFret: 1, barres: [], name: 'Open A7' },
  ],
  'Asus4': [
    { frets: [-1, 0, 2, 2, 3, 0], fingers: [0, 0, 1, 2, 4, 0], baseFret: 1, barres: [], name: 'Open Asus4' },
  ],
  'Asus2': [
    { frets: [-1, 0, 2, 2, 0, 0], fingers: [0, 0, 2, 3, 0, 0], baseFret: 1, barres: [], name: 'Open Asus2' },
  ],
  'Am7': [
    { frets: [-1, 0, 2, 0, 1, 0], fingers: [0, 0, 2, 0, 1, 0], baseFret: 1, barres: [], name: 'Open Am7' },
  ],

  // B family
  'B': [
    { frets: [-1, 2, 4, 4, 4, 2], fingers: [0, 1, 2, 3, 4, 1], baseFret: 2, barres: [2], name: 'Barre (2nd Fret)' },
    { frets: [7, 9, 9, 8, 7, 7], fingers: [1, 3, 4, 2, 1, 1], baseFret: 7, barres: [7], name: 'Barre (7th Fret)' },
  ],
  'Bm': [
    { frets: [-1, 2, 4, 4, 3, 2], fingers: [0, 1, 3, 4, 2, 1], baseFret: 2, barres: [2], name: 'Barre (2nd Fret)' },
    { frets: [-1, -1, 4, 4, 3, 2], fingers: [0, 0, 3, 4, 2, 1], baseFret: 2, barres: [], name: 'Easy Bm (4-String)' },
  ],
  'Bm7': [
    { frets: [-1, 2, 0, 2, 0, 2], fingers: [0, 1, 0, 2, 0, 3], baseFret: 1, barres: [], name: 'Open Bm7' },
    { frets: [-1, 2, 4, 2, 3, 2], fingers: [0, 1, 3, 1, 2, 1], baseFret: 2, barres: [2], name: 'Barre Bm7' },
  ],
  'B7': [
    { frets: [-1, 2, 1, 2, 0, 2], fingers: [0, 2, 1, 3, 0, 4], baseFret: 1, barres: [], name: 'Open B7' },
  ],
  'Bb': [
    { frets: [-1, 1, 3, 3, 3, 1], fingers: [0, 1, 2, 3, 4, 1], baseFret: 1, barres: [1], name: 'Barre Bb' },
    { frets: [6, 8, 8, 7, 6, 6], fingers: [1, 3, 4, 2, 1, 1], baseFret: 6, barres: [6], name: 'Barre (6th Fret)' },
  ],
};

/**
 * Parse a raw chord string into root, quality, and bass note.
 * e.g. "Em7/B" -> { root: "E", quality: "m7", bass: "B", symbol: "Em7/B" }
 */
function parseChordSymbol(rawChord) {
  if (!rawChord || typeof rawChord !== 'string') {
    return { root: 'C', quality: '', bass: null, symbol: 'C' };
  }

  const clean = rawChord.trim().replace(/^[\[\]*]+|[\[\]|]+$/g, '').replace(/\s*\(.*?\)\s*$/g, '').trim().split(/\s+/)[0] || 'C';
  const slashIdx = clean.indexOf('/');
  let chordPart = clean;
  let bass = null;

  if (slashIdx !== -1) {
    chordPart = clean.slice(0, slashIdx);
    bass = clean.slice(slashIdx + 1).trim();
  }

  // Match root: A-G plus optional # or b
  const match = chordPart.match(/^([A-Ga-g][#b]?)(.*)$/);
  if (!match) {
    return { root: 'C', quality: '', bass: null, symbol: clean };
  }

  let root = match[1];
  root = root.charAt(0).toUpperCase() + (root.slice(1) || '');
  const quality = match[2] || '';

  return {
    root,
    quality,
    bass: bass ? (bass.charAt(0).toUpperCase() + (bass.slice(1) || '')) : null,
    symbol: clean,
  };
}

/**
 * Returns human-friendly quality title
 */
function getQualityTitle(quality) {
  const map = {
    '': 'Major',
    'm': 'Minor',
    'min': 'Minor',
    '7': 'Dominant 7th',
    'maj7': 'Major 7th',
    'M7': 'Major 7th',
    'm7': 'Minor 7th',
    'sus4': 'Suspended 4th',
    'sus2': 'Suspended 2nd',
    'add9': 'Add 9th',
    'dim': 'Diminished',
    'dim7': 'Diminished 7th',
    'aug': 'Augmented',
    '6': 'Major 6th',
    'm6': 'Minor 6th',
    '9': 'Dominant 9th',
    'maj9': 'Major 9th',
    'm9': 'Minor 9th',
    '5': '5th (Power Chord)',
  };
  return map[quality] || (quality ? `${quality} Chord` : 'Major');
}

/**
 * Generates piano key data for a 2-octave keyboard (C3 to B4 or C4 to B5)
 */
function getPianoKeys(chordSymbol) {
  const parsed = parseChordSymbol(chordSymbol);
  const rootSemitone = NOTE_TO_SEMITONE[parsed.root] ?? 0;
  const bassSemitone = parsed.bass ? (NOTE_TO_SEMITONE[parsed.bass] ?? rootSemitone) : null;
  const formula = CHORD_FORMULAS[parsed.quality] || CHORD_FORMULAS[''];

  // Chord tones in semitones mod 12
  const chordSemitones = new Set(formula.map(interval => (rootSemitone + interval) % 12));

  // Build 24 keys: Octave 3 and Octave 4
  const keys = [];
  const octaves = [3, 4];
  const blackNotes = new Set(['C#', 'D#', 'F#', 'G#', 'A#']);

  for (const oct of octaves) {
    for (let i = 0; i < 12; i++) {
      const noteName = NOTE_NAMES[i];
      const isBlack = blackNotes.has(noteName);
      const isRoot = i === rootSemitone;
      const isBass = bassSemitone !== null && i === bassSemitone;
      const isHighlighted = chordSemitones.has(i) || isBass;

      keys.push({
        id: `${noteName}${oct}`,
        name: noteName,
        octave: oct,
        isBlack,
        isHighlighted,
        isRoot,
        isBass,
        semitone: i,
      });
    }
  }

  return {
    parsed,
    keys,
    rootNote: parsed.root,
    bassNote: parsed.bass,
    qualityName: getQualityTitle(parsed.quality),
  };
}

/**
 * Generates guitar fretboard voicings for a chord
 */
const OPEN_STRINGS = [4, 9, 2, 7, 11, 4]; // E A D G B e

function chordPitchClasses(parsed) {
  let formula = CHORD_FORMULAS[parsed.quality];
  if (!formula) {
    const q = parsed.quality || '';
    const minor = q.startsWith('m') && !q.startsWith('maj');
    const third = q.includes('sus4') ? 5 : q.includes('sus2') ? 2 : (minor ? 3 : 4);
    const fifth = q.includes('b5') || q.includes('dim') ? 6 : (q.includes('#5') || q.includes('aug') ? 8 : 7);
    formula = [0, third, fifth];
    if (q.includes('maj7') || q.includes('M7')) formula.push(11);
    else if (/7/.test(q) && !q.includes('dim7')) formula.push(10);
    else if (q.includes('dim7')) formula.push(9);
    if (/(add9|9)/.test(q)) formula.push(14);
    if (/6/.test(q)) formula.push(9);
    if (/add11|11/.test(q)) formula.push(17);
  }
  const rootSemi = NOTE_TO_SEMITONE[parsed.root] ?? 0;
  const tones = [...new Set(formula.map((i) => (rootSemi + i) % 12))];
  const optional = formula.length >= 4 ? [(rootSemi + 7) % 12] : [];
  return { tones, rootSemi, optional };
}

function computeVoicings(parsed) {
  const { tones, rootSemi, optional } = chordPitchClasses(parsed);
  const bassSemi = parsed.bass ? (NOTE_TO_SEMITONE[parsed.bass] ?? rootSemi) : rootSemi;
  const required = tones.filter((t) => !optional.includes(t));
  if (parsed.bass && !tones.includes(bassSemi)) required.push(bassSemi);
  const found = [];

  for (let base = 0; base <= 9; base++) {
    const lo = base === 0 ? 1 : base;
    const hi = lo + 3;
    const options = OPEN_STRINGS.map((open) => {
      const opts = [-1];
      if (base <= 3 && (tones.includes(open % 12) || required.includes(open % 12))) opts.push(0);
      for (let f = lo; f <= hi; f++) {
        if (tones.includes((open + f) % 12) || (parsed.bass && (open + f) % 12 === bassSemi)) opts.push(f);
      }
      return [...new Set(opts)];
    });

    const frets = [];
    (function rec(i) {
      if (i === 6) {
        const sounding = frets.map((f, s) => (f >= 0 ? s : -1)).filter((s) => s >= 0);
        if (sounding.length < (tones.length <= 2 ? 2 : 4)) return;
        const first = sounding[0];
        const last = sounding[sounding.length - 1];
        for (let s = first; s <= last; s++) if (frets[s] < 0) return;
        const pcs = new Set(sounding.map((s) => (OPEN_STRINGS[s] + frets[s]) % 12));
        if (!required.every((t) => pcs.has(t))) return;
        if ((OPEN_STRINGS[first] + frets[first]) % 12 !== bassSemi) return;
        const fretted = frets.filter((f) => f > 0);
        const maxF = fretted.length ? Math.max(...fretted) : 0;
        const minF = fretted.length ? Math.min(...fretted) : 0;
        const opens = frets.filter((f) => f === 0).length;
        if (opens > 0 && maxF > 4) return;
        const score = (maxF - minF) * 3 + minF * 0.6 + (6 - sounding.length) * 1.5
          + fretted.length * 0.7 - opens * 1.2;
        found.push({ frets: [...frets], score, minF, maxF });
        return;
      }
      for (const o of options[i]) {
        frets[i] = o;
        rec(i + 1);
      }
    })(0);
  }

  found.sort((a, b) => a.score - b.score);
  const seen = new Set();
  const out = [];
  for (const v of found) {
    const key = v.frets.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const fretted = v.frets.map((f, s) => ({ f, s })).filter((x) => x.f > 0);
    const minF = v.minF;
    const atMin = fretted.filter((x) => x.f === minF);
    const barre = atMin.length >= 2 && minF > 0 && Math.min(...atMin.map((x) => x.s)) < Math.max(...atMin.map((x) => x.s)) && (v.frets.indexOf(0) === -1 || true) && atMin.length >= 3;
    const fingers = [0, 0, 0, 0, 0, 0];
    let next = barre ? 2 : 1;
    const ordered = [...fretted].sort((a, b) => a.f - b.f || a.s - b.s);
    for (const x of ordered) {
      if (barre && x.f === minF) fingers[x.s] = 1;
      else fingers[x.s] = Math.min(next++, 4);
    }
    out.push({
      frets: v.frets,
      fingers,
      baseFret: v.maxF <= 4 ? 1 : v.minF,
      barres: barre ? [minF] : [],
      name: out.length === 0 ? 'Voicing 1' : `Voicing ${out.length + 1}`,
    });
    if (out.length >= 3) break;
  }
  return out;
}

function getGuitarVoicings(chordSymbol) {
  const parsed = parseChordSymbol(chordSymbol);
  const cleanSym = `${parsed.root}${parsed.quality}`;

  // 1. Slash chords: curated slash voicing only (never reuse the root-position shape)
  if (parsed.bass) {
    if (GUITAR_LIBRARY[parsed.symbol]) return GUITAR_LIBRARY[parsed.symbol];
  } else if (GUITAR_LIBRARY[cleanSym]) {
    // 2. Curated root-position library
    return GUITAR_LIBRARY[cleanSym];
  }

  // 3. Computed playable voicings (standard tuning search)
  const computed = computeVoicings(parsed);
  if (computed.length > 0) return computed;

  return [{ frets: [-1, 0, 0, 0, 0, 0], fingers: [0,0,0,0,0,0], baseFret: 1, barres: [], name: 'Open' }];
}

export {
  NOTE_NAMES,
  NOTE_TO_SEMITONE,
  CHORD_FORMULAS,
  parseChordSymbol,
  getQualityTitle,
  getPianoKeys,
  getGuitarVoicings,
};
