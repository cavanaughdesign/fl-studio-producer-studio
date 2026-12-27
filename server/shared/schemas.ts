import * as z from 'zod/v4';

export const RgbSchema = {
  red: z.number().int().min(0).max(255).describe('Red component (0-255)'),
  green: z.number().int().min(0).max(255).describe('Green component (0-255)'),
  blue: z.number().int().min(0).max(255).describe('Blue component (0-255)'),
};

export const PianoRollNoteInputSchema = z.object({
  midi: z.number().int().min(0).max(127).describe('MIDI note number (60 = C4/Middle C)'),
  duration: z.number().positive().max(256).describe('Length in quarter notes (1.0 = quarter note)'),
  time: z.number().min(0).max(4096).optional().default(0).describe('Start position in quarter notes'),
  velocity: z.number().min(0).max(1).optional().default(0.8).describe('Velocity (0.0-1.0)'),
  pan: z.number().min(-1).max(1).optional(),
  color: z.number().int().min(0).max(15).optional(),
  slide: z.boolean().optional(),
  porta: z.boolean().optional(),
  muted: z.boolean().optional(),
  selected: z.boolean().optional(),
});

export const DeleteNoteInputSchema = z.object({
  midi: z.number().int().min(0).max(127).describe('MIDI note number'),
  time: z.number().min(0).max(4096).describe('Start position in quarter notes'),
});

export const LockTargetTypeSchema = z.enum([
  'channel',
  'mixer_track',
  'pattern',
  'step_region',
  'note_region',
]);

export const ChangeOperationSchema = z.object({
  id: z.string().min(1).max(120).optional(),
  kind: z.enum([
    'set_step_sequence',
    'set_grid_bit',
    'set_step_param',
    'replace_piano_roll',
    'add_piano_roll_notes',
    'set_mixer_volume',
    'set_mixer_pan',
    'set_mixer_mute',
    'set_mixer_stereo_sep',
    'set_mixer_routing',
    'set_plugin_param',
    'clone_pattern',
    'select_pattern',
    'set_pattern_meta',
    'set_channel_volume',
    'set_channel_pan',
    'set_channel_mute',
    'route_channel',
  ]),
  target_label: z.string().min(1).max(200),
  target_ref: z.object({
    type: LockTargetTypeSchema,
    id: z.string().min(1).max(100),
    start: z.number().optional(),
    end: z.number().optional(),
  }),
  params: z.record(z.string(), z.unknown()),
  before_summary: z.string().optional(),
  after_summary: z.string().optional(),
});

export const WorkspaceNameSchema = z.enum([
  'dashboard',
  'pattern-lab',
  'piano-roll',
  'mixer',
  'sound-design',
  'arrangement',
  'samples',
  'spatial-renderer',
]);

export const ScaleNameSchema = z.enum([
  'major',
  'minor',
  'harmonic_minor',
  'melodic_minor',
  'dorian',
  'phrygian',
  'lydian',
  'mixolydian',
  'locrian',
  'pentatonic_major',
  'pentatonic_minor',
  'blues',
  'whole_tone',
  'diminished',
]);

export const StepParamNameSchema = z.enum([
  'pitch',
  'velocity',
  'release',
  'fine_pitch',
  'pan',
  'mod_x',
  'mod_y',
  'shift',
]);
