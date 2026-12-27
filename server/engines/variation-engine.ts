import type { PatternChannelSequence, PianoRollNote } from '../shared/types.js';
import { midiToNoteName, transposeScaleAware } from './music-theory.js';

/** Deterministic Mulberry32 PRNG for reproducible musical variations. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PatternVariationRequest {
  grid: PatternChannelSequence[];
  lockedChannels?: number[];
  lockedSteps?: number[];
  energy?: number; // 0..1 (0.5 neutral, >0.5 busier, <0.5 sparser)
  complexity?: number; // 0..1
  swing?: number; // 0..1
  humanize?: number; // 0..1
  count?: number;
  seed?: number;
}

export interface PatternVariation {
  id: string;
  label: string;
  description: string;
  grid: PatternChannelSequence[];
  diffs: Array<{
    channel: number;
    name: string;
    added: number[];
    removed: number[];
    locked: boolean;
  }>;
}

export function generatePatternVariations(req: PatternVariationRequest): PatternVariation[] {
  const lockedChSet = new Set(req.lockedChannels ?? []);
  const lockedStepSet = new Set(req.lockedSteps ?? []);
  const energy = Math.max(0, Math.min(1, req.energy ?? 0.65));
  const complexity = Math.max(0, Math.min(1, req.complexity ?? 0.5));
  const humanize = Math.max(0, Math.min(1, req.humanize ?? 0.2));
  const swing = Math.max(0, Math.min(1, req.swing ?? 0.15));
  const count = Math.max(1, Math.min(6, req.count ?? 3));
  const baseSeed = req.seed ?? 4201;

  const labels = [
    'Groove Lift',
    'Syncopated Drive',
    'Ghost-Note Pocket',
    'Peak Energy Fill',
    'Sparse Tension',
    'Broken Beat',
  ];

  return Array.from({ length: count }, (_, vIdx) => {
    const rng = createRng(baseSeed + vIdx * 997);
    const energyBias = vIdx === 0 ? energy : vIdx === 1 ? Math.min(1, energy + 0.15) : Math.max(0.2, energy - 0.1 + rng() * 0.3);
    const nextGrid: PatternChannelSequence[] = [];
    const diffs: PatternVariation['diffs'] = [];

    for (const row of req.grid) {
      const isChannelLocked = lockedChSet.has(row.channel);
      const steps = [...row.steps];
      const velocities = [...row.velocities];
      const shifts = row.shifts ? [...row.shifts] : new Array<number>(steps.length).fill(0);
      const added: number[] = [];
      const removed: number[] = [];

      if (!isChannelLocked) {
        const lower = row.name.toLowerCase();
        const isHat = lower.includes('hat') || lower.includes('shaker') || lower.includes('perc');
        const isKick = lower.includes('kick');
        const isSnareOrClap = lower.includes('snare') || lower.includes('clap');
        const len = steps.length;

        for (let s = 0; s < len; s++) {
          if (lockedStepSet.has(s)) continue;
          const cur = Boolean(steps[s]);
          const isDownbeat = s % 4 === 0;
          const isOffbeat = s % 2 === 1;

          // Apply swing shift to odd 16th steps
          if (swing > 0 && isOffbeat) {
            shifts[s] = Math.round(swing * 18);
          }

          if (isHat) {
            const addProb = isOffbeat ? energyBias * 0.55 + complexity * 0.25 : energyBias * 0.3;
            const remProb = isDownbeat ? 0.05 : (1 - energyBias) * 0.35;
            if (!cur && rng() < addProb) {
              steps[s] = true;
              velocities[s] = Math.round(62 + rng() * 44);
              added.push(s);
            } else if (cur && rng() < remProb) {
              steps[s] = false;
              velocities[s] = 0;
              removed.push(s);
            }
          } else if (isKick) {
            if (!cur && (s === 10 || s === 14 || s === 7) && rng() < energyBias * 0.55) {
              steps[s] = true;
              velocities[s] = Math.round(92 + rng() * 28);
              added.push(s);
            } else if (cur && !isDownbeat && rng() < 0.25) {
              steps[s] = false;
              velocities[s] = 0;
              removed.push(s);
            }
          } else if (isSnareOrClap) {
            // Add ghost notes on 16th pickups
            if (!cur && (s === 7 || s === 9 || s === 15) && rng() < complexity * 0.6) {
              steps[s] = true;
              velocities[s] = Math.round(45 + rng() * 34);
              added.push(s);
            }
          } else {
            // Melodic / bass / synth hits
            if (!cur && (s % 2 === 0 || rng() < complexity * 0.5) && rng() < energyBias * 0.42) {
              steps[s] = true;
              velocities[s] = Math.round(78 + rng() * 38);
              added.push(s);
            } else if (cur && !isDownbeat && rng() < (1 - energyBias) * 0.4) {
              steps[s] = false;
              velocities[s] = 0;
              removed.push(s);
            }
          }

          // Humanize active velocities
          if (steps[s] && humanize > 0) {
            const jitter = Math.round((rng() * 2 - 1) * humanize * 22);
            velocities[s] = Math.max(24, Math.min(127, (velocities[s] || 96) + jitter));
          }
        }
      }

      nextGrid.push({
        channel: row.channel,
        name: row.name,
        steps,
        velocities,
        shifts,
      });
      diffs.push({
        channel: row.channel,
        name: row.name,
        added,
        removed,
        locked: isChannelLocked,
      });
    }

    const totalChanges = diffs.reduce((sum, d) => sum + d.added.length + d.removed.length, 0);
    return {
      id: `var_${vIdx + 1}`,
      label: labels[vIdx % labels.length] ?? `Variation ${vIdx + 1}`,
      description: `${totalChanges} step edits (${lockedChSet.size} locked channel(s) untouched, energy ${Math.round(energyBias * 100)}%, swing ${Math.round(swing * 100)}%).`,
      grid: nextGrid,
      diffs,
    };
  });
}

// ---- Piano Roll / Melody Transformations ----

export function quantizeNotes(notes: PianoRollNote[], gridBeats = 0.25, strength = 1.0): PianoRollNote[] {
  const s = Math.max(0, Math.min(1, strength));
  return notes.map((n) => {
    const snapped = Math.round(n.time / gridBeats) * gridBeats;
    return { ...n, time: Number((n.time + (snapped - n.time) * s).toFixed(4)) };
  });
}

export function humanizeNotes(
  notes: PianoRollNote[],
  timingAmount = 0.03,
  velocityAmount = 0.1,
  seed = 1337
): PianoRollNote[] {
  const rng = createRng(seed);
  return notes.map((n) => ({
    ...n,
    time: Number(Math.max(0, n.time + (rng() * 2 - 1) * timingAmount).toFixed(4)),
    velocity: Number(Math.max(0.1, Math.min(1, n.velocity + (rng() * 2 - 1) * velocityAmount)).toFixed(3)),
  }));
}

export function displaceRhythm(notes: PianoRollNote[], shiftBeats: number): PianoRollNote[] {
  return notes.map((n) => ({
    ...n,
    time: Number(Math.max(0, n.time + shiftBeats).toFixed(4)),
  }));
}

export function shapeVelocity(
  notes: PianoRollNote[],
  curve: 'crescendo' | 'decrescendo' | 'accent_downbeats' | 'flat'
): PianoRollNote[] {
  if (notes.length === 0) return [];
  const maxT = Math.max(...notes.map((n) => n.time), 1);
  return notes.map((n) => {
    const pos = n.time / maxT;
    let v = n.velocity;
    if (curve === 'crescendo') v = 0.35 + pos * 0.6;
    else if (curve === 'decrescendo') v = 0.95 - pos * 0.6;
    else if (curve === 'accent_downbeats') v = Math.abs(n.time % 1) < 0.05 ? 0.96 : 0.64;
    else v = 0.8;
    return { ...n, velocity: Number(Math.max(0.1, Math.min(1, v)).toFixed(3)) };
  });
}

export function developMotif(
  notes: PianoRollNote[],
  technique: 'inversion' | 'retrograde' | 'augmentation' | 'diminution' | 'call_and_response',
  root = 'A',
  scale = 'minor'
): PianoRollNote[] {
  if (notes.length === 0) return [];
  const sorted = [...notes].sort((a, b) => a.time - b.time);
  const firstNote = sorted[0];
  if (!firstNote) return [];
  const minT = firstNote.time;
  const maxEnd = Math.max(...sorted.map((n) => n.time + n.duration));
  const span = Math.max(1, maxEnd - minT);

  if (technique === 'retrograde') {
    return sorted.map((n) => ({
      ...n,
      time: Number((minT + span - (n.time - minT + n.duration)).toFixed(4)),
    }));
  }
  if (technique === 'inversion') {
    const pivot = firstNote.midi;
    return sorted.map((n) => {
      const midi = Math.max(0, Math.min(127, pivot - (n.midi - pivot)));
      return { ...n, midi, number: midi, note_name: midiToNoteName(midi) };
    });
  }
  if (technique === 'augmentation') {
    return sorted.map((n) => ({
      ...n,
      time: Number((minT + (n.time - minT) * 2).toFixed(4)),
      duration: Number((n.duration * 2).toFixed(4)),
    }));
  }
  if (technique === 'diminution') {
    return sorted.map((n) => ({
      ...n,
      time: Number((minT + (n.time - minT) * 0.5).toFixed(4)),
      duration: Number(Math.max(0.125, n.duration * 0.5).toFixed(4)),
    }));
  }
  // call_and_response
  const response = transposeScaleAware(
    sorted.map((n) => ({
      ...n,
      time: Number((n.time + span).toFixed(4)),
      velocity: Number(Math.max(0.3, n.velocity * 0.85).toFixed(3)),
    })),
    -2,
    root,
    scale,
    'diatonic'
  );
  return [...sorted, ...response];
}

export function generatePolyrhythm(
  pulses: number,
  steps: number,
  rotation = 0
): boolean[] {
  const out = new Array<boolean>(steps).fill(false);
  if (steps <= 0 || pulses <= 0) return out;
  for (let i = 0; i < pulses; i++) {
    const idx = (Math.floor((i * steps) / pulses) + rotation) % steps;
    out[(idx + steps) % steps] = true;
  }
  return out;
}

export function extractGroove(notes: PianoRollNote[], gridBeats = 0.25): Array<{ offset: number; velocity: number }> {
  return notes
    .slice(0, 64)
    .map((n) => {
      const snapped = Math.round(n.time / gridBeats) * gridBeats;
      return {
        offset: Number((n.time - snapped).toFixed(4)),
        velocity: n.velocity,
      };
    });
}

export function applyGroove(
  notes: PianoRollNote[],
  groove: Array<{ offset: number; velocity: number }>,
  strength = 0.8
): PianoRollNote[] {
  if (groove.length === 0) return notes;
  return notes.map((n, i) => {
    const g = groove[i % groove.length];
    if (!g) return n;
    return {
      ...n,
      time: Number(Math.max(0, n.time + g.offset * strength).toFixed(4)),
      velocity: Number(Math.max(0.1, Math.min(1, n.velocity * (1 - strength * 0.5) + g.velocity * (strength * 0.5))).toFixed(3)),
    };
  });
}
