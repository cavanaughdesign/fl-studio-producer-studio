import type { PianoRollNote } from '../shared/types.js';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  melodic_minor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  pentatonic_major: [0, 2, 4, 7, 9],
  pentatonic_minor: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  whole_tone: [0, 2, 4, 6, 8, 10],
  diminished: [0, 2, 3, 5, 6, 8, 9, 11],
};

export const CHORD_FORMULAS: Record<string, number[]> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  '7': [0, 4, 7, 10],
  m7b5: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
  add9: [0, 4, 7, 14],
  min9: [0, 3, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
};

export function noteNameToPc(name: string): number {
  const clean = name.trim().toUpperCase().replace('♭', 'B').replace('♯', '#');
  const map: Record<string, number> = {
    C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4, FB: 4, F: 5,
    'F#': 6, GB: 6, G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11, CB: 11,
  };
  return map[clean] ?? 0;
}

export function midiToNoteName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[pc]}${octave}`;
}

export function getScalePitchClasses(root: string, scale: string): number[] {
  const r = noteNameToPc(root);
  const intervals = SCALES[scale] ?? SCALES.minor ?? [0, 2, 3, 5, 7, 8, 10];
  return intervals.map((i) => (r + i) % 12);
}

export function buildChord(root: string | number, quality: string, octave = 4, inversion = 0): number[] {
  const pc = typeof root === 'number' ? ((root % 12) + 12) % 12 : noteNameToPc(root);
  const formula = CHORD_FORMULAS[quality] ?? CHORD_FORMULAS.min ?? [0, 3, 7];
  const notes = formula.map((interval) => (octave + 1) * 12 + pc + interval);
  for (let i = 0; i < inversion; i++) {
    const first = notes.shift();
    if (first !== undefined) notes.push(first + 12);
  }
  return notes;
}

export function snapToScale(midi: number, root: string, scale: string): number {
  const pcs = getScalePitchClasses(root, scale);
  const pc = ((midi % 12) + 12) % 12;
  if (pcs.includes(pc)) return midi;
  for (let delta = 1; delta <= 6; delta++) {
    if (pcs.includes((pc + delta) % 12)) return Math.min(127, midi + delta);
    if (pcs.includes((pc - delta + 12) % 12)) return Math.max(0, midi - delta);
  }
  return midi;
}

export interface OverlapWarning {
  noteAIndex: number;
  noteBIndex: number;
  midi: number;
  note_name: string;
  timeA: number;
  timeB: number;
  overlap_beats: number;
  kind: 'duplicate' | 'same_pitch_overlap';
}

export function detectOverlaps(notes: PianoRollNote[]): OverlapWarning[] {
  const warnings: OverlapWarning[] = [];
  const indexed = notes.map((n, idx) => ({ n, idx })).sort((a, b) => a.n.time - b.n.time || a.n.midi - b.n.midi);
  for (let i = 0; i < indexed.length; i++) {
    const a = indexed[i];
    if (!a) continue;
    const aEnd = a.n.time + a.n.duration;
    for (let j = i + 1; j < indexed.length; j++) {
      const b = indexed[j];
      if (!b) continue;
      if (b.n.time >= aEnd - 1e-4) break;
      if (a.n.midi === b.n.midi) {
        const overlap = Math.min(aEnd, b.n.time + b.n.duration) - b.n.time;
        warnings.push({
          noteAIndex: a.idx,
          noteBIndex: b.idx,
          midi: a.n.midi,
          note_name: midiToNoteName(a.n.midi),
          timeA: a.n.time,
          timeB: b.n.time,
          overlap_beats: Number(overlap.toFixed(4)),
          kind: Math.abs(a.n.time - b.n.time) < 0.02 ? 'duplicate' : 'same_pitch_overlap',
        });
      }
    }
  }
  return warnings;
}

export interface PianoRollAnalysis {
  note_count: number;
  min_midi: number | null;
  max_midi: number | null;
  range_label: string;
  duration_beats: number;
  rhythmic_density: number;
  key_candidates: Array<{ root: string; scale: string; score: number }>;
  detected_key: string;
  detected_scale: string;
  chords_by_bar: Array<{ bar: number; chord: string; notes: string[] }>;
  overlaps: OverlapWarning[];
  out_of_scale_notes: Array<{ index: number; midi: number; note_name: string; time: number }>;
}

export function analyzeNotes(notes: PianoRollNote[]): PianoRollAnalysis {
  if (notes.length === 0) {
    return {
      note_count: 0,
      min_midi: null,
      max_midi: null,
      range_label: 'empty',
      duration_beats: 0,
      rhythmic_density: 0,
      key_candidates: [{ root: 'A', scale: 'minor', score: 0 }],
      detected_key: 'A',
      detected_scale: 'minor',
      chords_by_bar: [],
      overlaps: [],
      out_of_scale_notes: [],
    };
  }

  const midis = notes.map((n) => n.midi);
  const minMidi = Math.min(...midis);
  const maxMidi = Math.max(...midis);
  const durationBeats = Math.max(...notes.map((n) => n.time + n.duration));

  // Score key candidates by weighted pitch-class presence
  const pcWeights = new Array<number>(12).fill(0);
  for (const n of notes) {
    const pc = ((n.midi % 12) + 12) % 12;
    pcWeights[pc] = (pcWeights[pc] ?? 0) + n.duration * (0.5 + n.velocity);
  }
  const totalWeight = pcWeights.reduce((a, b) => a + b, 0) || 1;

  const candidates: Array<{ root: string; scale: string; score: number }> = [];
  for (const scale of ['major', 'minor', 'dorian', 'harmonic_minor']) {
    const scaleIntervals = SCALES[scale] ?? [0, 2, 3, 5, 7, 8, 10];
    for (let r = 0; r < 12; r++) {
      const pcs = scaleIntervals.map((i) => (r + i) % 12);
      const inScale = pcs.reduce((sum, pc) => sum + (pcWeights[pc] ?? 0), 0);
      const rootBonus = ((pcWeights[r] ?? 0) / totalWeight) * 0.12;
      const fifthBonus = ((pcWeights[(r + 7) % 12] ?? 0) / totalWeight) * 0.06;
      const score = Number(Math.min(1, inScale / totalWeight + rootBonus + fifthBonus).toFixed(3));
      candidates.push({ root: NOTE_NAMES[r] ?? 'C', scale, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0] ?? { root: 'A', scale: 'minor', score: 0 };
  const topPcs = getScalePitchClasses(top.root, top.scale);

  // Detect chords per bar (4 beats)
  const totalBars = Math.max(1, Math.ceil(durationBeats / 4));
  const chordsByBar: Array<{ bar: number; chord: string; notes: string[] }> = [];
  for (let bar = 0; bar < totalBars; bar++) {
    const barStart = bar * 4;
    const barEnd = barStart + 4;
    const barNotes = notes.filter((n) => n.time < barEnd && n.time + n.duration > barStart);
    if (barNotes.length === 0) continue;
    const barPcs = Array.from(new Set(barNotes.map((n) => ((n.midi % 12) + 12) % 12)));
    let bestChord: string = NOTE_NAMES[barPcs[0] ?? 0] ?? 'C';
    let bestScore = -1;
    for (let r = 0; r < 12; r++) {
      for (const [quality, formula] of Object.entries(CHORD_FORMULAS)) {
        const cPcs = new Set(formula.map((i) => (r + i) % 12));
        const matches = barPcs.filter((pc) => cPcs.has(pc)).length;
        const extras = cPcs.size - matches;
        const score = matches * 2 - extras * 0.7 + (barPcs.includes(r) ? 0.5 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestChord = `${NOTE_NAMES[r]}${quality === 'maj' ? '' : quality === 'min' ? 'm' : quality}`;
        }
      }
    }
    chordsByBar.push({
      bar: bar + 1,
      chord: bestChord,
      notes: Array.from(new Set(barNotes.map((n) => midiToNoteName(n.midi)))),
    });
  }

  const outOfScale = notes
    .map((n, index) => ({ n, index }))
    .filter(({ n }) => !topPcs.includes(((n.midi % 12) + 12) % 12))
    .map(({ n, index }) => ({
      index,
      midi: n.midi,
      note_name: midiToNoteName(n.midi),
      time: n.time,
    }));

  return {
    note_count: notes.length,
    min_midi: minMidi,
    max_midi: maxMidi,
    range_label: `${midiToNoteName(minMidi)}–${midiToNoteName(maxMidi)}`,
    duration_beats: Number(durationBeats.toFixed(2)),
    rhythmic_density: Number((notes.length / Math.max(1, durationBeats / 4)).toFixed(2)),
    key_candidates: candidates.slice(0, 5),
    detected_key: top.root,
    detected_scale: top.scale,
    chords_by_bar: chordsByBar,
    overlaps: detectOverlaps(notes),
    out_of_scale_notes: outOfScale,
  };
}

export function transposeScaleAware(
  notes: PianoRollNote[],
  steps: number,
  root: string,
  scale: string,
  mode: 'diatonic' | 'chromatic' = 'diatonic'
): PianoRollNote[] {
  if (mode === 'chromatic') {
    return notes.map((n) => {
      const midi = Math.max(0, Math.min(127, n.midi + steps));
      return { ...n, midi, number: midi, note_name: midiToNoteName(midi) };
    });
  }
  const r = noteNameToPc(root);
  const intervals = SCALES[scale] ?? SCALES.minor ?? [0, 2, 3, 5, 7, 8, 10];
  const len = intervals.length;
  return notes.map((n) => {
    const snapped = snapToScale(n.midi, root, scale);
    const pc = ((snapped % 12) + 12) % 12;
    const rel = (pc - r + 12) % 12;
    let deg = intervals.indexOf(rel);
    if (deg < 0) deg = 0;
    const octaveBase = snapped - rel;
    const newDeg = deg + steps;
    const octShift = Math.floor(newDeg / len);
    const modDeg = ((newDeg % len) + len) % len;
    const midi = Math.max(0, Math.min(127, octaveBase + octShift * 12 + (intervals[modDeg] ?? 0)));
    return { ...n, midi, number: midi, note_name: midiToNoteName(midi) };
  });
}

export function generateHarmony(
  notes: PianoRollNote[],
  root: string,
  scale: string,
  style: 'thirds' | 'fifths' | 'octaves' | 'triads' = 'thirds'
): PianoRollNote[] {
  const result: PianoRollNote[] = [];
  const addVoice = (degreeShift: number, velScale: number) => {
    const shifted = transposeScaleAware(notes, degreeShift, root, scale, 'diatonic');
    for (const n of shifted) {
      result.push({
        ...n,
        velocity: Number(Math.max(0.15, Math.min(1, n.velocity * velScale)).toFixed(3)),
        color: 2,
      });
    }
  };
  if (style === 'thirds') addVoice(2, 0.78);
  else if (style === 'fifths') addVoice(4, 0.75);
  else if (style === 'octaves') {
    for (const n of notes) {
      const midi = Math.max(0, n.midi - 12);
      result.push({ ...n, midi, number: midi, note_name: midiToNoteName(midi), velocity: Number((n.velocity * 0.72).toFixed(3)), color: 2 });
    }
  } else {
    addVoice(2, 0.76);
    addVoice(4, 0.68);
  }
  return result;
}

export function generateCounterMelody(
  notes: PianoRollNote[],
  root: string,
  scale: string
): PianoRollNote[] {
  if (notes.length === 0) return [];
  const sorted = [...notes].sort((a, b) => a.time - b.time);
  const out: PianoRollNote[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    if (!n) continue;
    // Place complementary motion in gaps or off-beats
    const shifted = transposeScaleAware([{ ...n, midi: Math.min(88, n.midi + 7) }], i % 2 === 0 ? -1 : 1, root, scale, 'diatonic')[0] ?? n;
    const start = Number((n.time + Math.min(0.5, n.duration * 0.5)).toFixed(4));
    out.push({
      ...shifted,
      time: start,
      duration: Number(Math.max(0.25, n.duration * 0.75).toFixed(4)),
      velocity: Number(Math.max(0.35, n.velocity * 0.72).toFixed(3)),
      color: 3,
    });
  }
  return out;
}

export interface ReharmonizationAlternative {
  id: string;
  label: string;
  description: string;
  target_scale: string;
  notes: PianoRollNote[];
}

/** Keeps exact rhythm/timing/duration while shifting harmony into 3+ alternatives. */
export function reharmonizeKeepingRhythm(
  notes: PianoRollNote[],
  root: string,
  scale: string,
  count = 3
): ReharmonizationAlternative[] {
  const isMajor = scale === 'major';
  const presets: Array<{ label: string; description: string; targetScale: string; degShift: number; octaveShift: number }> = [
    {
      label: isMajor ? 'Lydian Lift' : 'Dorian Lift',
      description: isMajor
        ? 'Shifts notes into Lydian mode (raised 4th) for brighter lift while locking rhythm.'
        : 'Shifts notes into Dorian mode (raised 6th) for brighter tension while locking rhythm.',
      targetScale: isMajor ? 'lydian' : 'dorian',
      degShift: 1,
      octaveShift: 0,
    },
    {
      label: isMajor ? 'Mixolydian Darker' : 'Harmonic Minor Darker',
      description: isMajor
        ? 'Re-voices harmony using Mixolydian color (flat 7th) while keeping every onset intact.'
        : 'Re-voices harmony using harmonic minor color with tense leading tones.',
      targetScale: isMajor ? 'mixolydian' : 'harmonic_minor',
      degShift: -2,
      octaveShift: 0,
    },
    {
      label: 'Relative Parallel Shift',
      description: 'Moves harmony by a third relative to the original contour, keeping every onset intact.',
      targetScale: scale === 'minor' ? 'major' : 'minor',
      degShift: 2,
      octaveShift: 0,
    },
    {
      label: 'Suspended Open Voicing',
      description: 'Shifts upper tones a fourth/fifth for wider atmospheric harmony.',
      targetScale: 'pentatonic_minor',
      degShift: 3,
      octaveShift: 0,
    },
  ];

  return presets.slice(0, Math.max(1, Math.min(count, presets.length))).map((preset, idx) => {
    const transformed = notes.map((n) => {
      const shifted = transposeScaleAware([n], preset.degShift, root, scale, 'diatonic')[0] ?? n;
      const snapped = snapToScale(shifted.midi + preset.octaveShift * 12, root, preset.targetScale);
      return {
        ...n, // exact time, duration, velocity preserved!
        midi: snapped,
        number: snapped,
        note_name: midiToNoteName(snapped),
        color: idx + 1,
      };
    });
    return {
      id: `reharm_${idx + 1}`,
      label: preset.label,
      description: preset.description,
      target_scale: `${root} ${preset.targetScale}`,
      notes: transformed,
    };
  });
}
