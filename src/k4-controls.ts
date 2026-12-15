// Device CONTROLS that aren't parameters: what Push's device decorators add
// (ableton/v2/control_surface/*_decoration and Push2/<device>.py in Live's MIDI
// Remote Scripts). Push's banks (src/pushBanks.yaml) name these alongside real
// parameters, both as slots and in slot conditions, so the bank code asks this
// table first. Two kinds:
//
//   prop      a property of the device or its sample ("Start" is the sample's
//             start_marker). A Bluhand slot binds to it like a parameter, and
//             a Knobbler slot can map it.
//   selector  Push-only UI state that picks which parameters a bank shows
//             ("Env. Type" = Volume/Filter/Pitch). Nothing in Live to read, so
//             k4-bluhand keeps the value per device for the session, as Push
//             does. Shown as buttons on Bluhand; never mapped to Knobbler.
//
// Push-only controls with no Live equivalent (Zoom, Nudge) aren't listed: they
// resolve to an empty slot. A control listed here wins over a parameter of the
// same name, as on Push.

export type PropControl = {
  kind: 'prop'
  on: 'device' | 'sample'
  prop: string
  // An enum: the labels, and (when they aren't 0..n-1) the property value of
  // each. A boolean is items ['Off', 'On'].
  items?: string[]
  values?: number[]
  // A continuous or integer range of the property itself.
  min?: number
  max?: number
  int?: boolean
  unit?: string
  // Display: 'percent' shows 0..1 as a percentage; 'gain' asks the sample;
  // 'marker' is a sample position (min..max is 0..sample length).
  display?: 'percent' | 'gain' | 'marker'
  // Read-only in Live: usable in conditions, never written.
  readOnly?: boolean
  default?: number
}
export type SelectorControl = { kind: 'selector'; items: string[] }
export type ControlDef = PropControl | SelectorControl

const ON_OFF = ['Off', 'On']

const SIMPLER: Record<string, ControlDef> = {
  Mode: {
    kind: 'prop',
    on: 'device',
    prop: 'playback_mode',
    items: ['Classic', 'One-Shot', 'Slicing'],
  },
  'Multi Sample': {
    kind: 'prop',
    on: 'device',
    prop: 'multi_sample_mode',
    items: ON_OFF,
    readOnly: true,
  },
  Playback: {
    kind: 'prop',
    on: 'device',
    prop: 'slicing_playback_mode',
    items: ['Mono', 'Poly', 'Thru'],
  },
  'Pad Slicing': {
    kind: 'prop',
    on: 'device',
    prop: 'pad_slicing',
    items: ON_OFF,
  },
  Voices: {
    kind: 'prop',
    on: 'device',
    prop: 'voices',
    // Push reads these from Live.SimplerDevice.get_available_voice_numbers,
    // which M4L can't call. Simpler's own Voices chooser.
    items: [
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '10',
      '12',
      '14',
      '16',
      '20',
      '24',
      '32',
    ],
    values: [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 20, 24, 32],
  },
  'PB Range': {
    kind: 'prop',
    on: 'device',
    prop: 'pitch_bend_range',
    min: 0,
    max: 24,
    int: true,
    unit: 'st',
    default: 5,
  },
  Start: {
    kind: 'prop',
    on: 'sample',
    prop: 'start_marker',
    display: 'marker',
    int: true,
    default: 0,
  },
  End: {
    kind: 'prop',
    on: 'sample',
    prop: 'end_marker',
    display: 'marker',
    int: true,
    default: 1,
  },
  Gain: {
    kind: 'prop',
    on: 'sample',
    prop: 'gain',
    min: 0,
    max: 1,
    display: 'gain',
  },
  Warp: { kind: 'prop', on: 'sample', prop: 'warping', items: ON_OFF },
  'Warp Mode': {
    kind: 'prop',
    on: 'sample',
    prop: 'warp_mode',
    // Live.Clip.WarpMode numbering; Simpler offers no REX (5).
    items: ['Beats', 'Tones', 'Texture', 'Re-Pitch', 'Complex', 'Pro'],
    values: [0, 1, 2, 3, 4, 6],
  },
  Preserve: {
    kind: 'prop',
    on: 'sample',
    prop: 'beats_granulation_resolution',
    items: ['1 Bar', '1/2', '1/4', '1/8', '1/16', '1/32', 'Transients'],
  },
  'Loop Mode': {
    kind: 'prop',
    on: 'sample',
    prop: 'beats_transient_loop_mode',
    items: ['Off', 'Forward', 'Alternate'],
  },
  Envelope: {
    kind: 'prop',
    on: 'sample',
    prop: 'beats_transient_envelope',
    min: 0,
    max: 100,
  },
  'Grain Size Tones': {
    kind: 'prop',
    on: 'sample',
    prop: 'tones_grain_size',
    min: 12,
    max: 100,
  },
  'Grain Size Texture': {
    kind: 'prop',
    on: 'sample',
    prop: 'texture_grain_size',
    min: 2,
    max: 263,
  },
  Flux: { kind: 'prop', on: 'sample', prop: 'texture_flux', min: 0, max: 100 },
  Formants: {
    kind: 'prop',
    on: 'sample',
    prop: 'complex_pro_formants',
    min: 0,
    max: 100,
  },
  'Envelope Complex Pro': {
    kind: 'prop',
    on: 'sample',
    prop: 'complex_pro_envelope',
    min: 8,
    max: 256,
  },
  'Slice by': {
    kind: 'prop',
    on: 'sample',
    prop: 'slicing_style',
    items: ['Transient', 'Beat', 'Region', 'Manual'],
  },
  Sensitivity: {
    kind: 'prop',
    on: 'sample',
    prop: 'slicing_sensitivity',
    min: 0,
    max: 1,
    display: 'percent',
  },
  Division: {
    kind: 'prop',
    on: 'sample',
    prop: 'slicing_beat_division',
    items: [
      '1/16',
      '1/16T',
      '1/8',
      '1/8T',
      '1/4',
      '1/4T',
      '1/2',
      '1/2T',
      '1 Bar',
      '2 Bars',
      '4 Bars',
    ],
  },
  Regions: {
    kind: 'prop',
    on: 'sample',
    prop: 'slicing_region_count',
    min: 2,
    max: 64,
    int: true,
  },
  'Env. Type': { kind: 'selector', items: ['Volume', 'Filter', 'Pitch'] },
}

const DEVICE_CONTROLS: Record<string, Record<string, ControlDef>> = {
  OriginalSimpler: SIMPLER,
}

export function controlFor(deviceType: string, name: string): ControlDef {
  const table = DEVICE_CONTROLS[deviceType]
  return (table && table[name]) || null
}

export function hasControls(deviceType: string): boolean {
  return !!DEVICE_CONTROLS[deviceType]
}

// Does any control of this device live on its sample (so the sample must be
// watched for a replacement)?
export function usesSample(deviceType: string): boolean {
  const table = DEVICE_CONTROLS[deviceType]
  if (!table) return false
  for (const k in table) {
    const c = table[k]
    if (c.kind === 'prop' && c.on === 'sample') return true
  }
  return false
}

// --- value conversion (pure) -------------------------------------------------

// The enum index a raw property value stands for, or -1.
export function enumIndex(c: PropControl, raw: number): number {
  if (c.values) return c.values.indexOf(Math.round(raw))
  const k = Math.round(raw)
  return k >= 0 && k < c.items.length ? k : -1
}

export function enumRaw(c: PropControl, k: number): number {
  return c.values ? c.values[k] : k
}

// The property's range, given the sample length for a marker.
export function propRange(c: PropControl, sampleLength: number): number[] {
  if (c.display === 'marker') return [0, Math.max(1, sampleLength)]
  return [c.min || 0, c.max === undefined ? 1 : c.max]
}

// Display text for a continuous/integer value. 'gain' is asked of the sample
// by the caller.
export function formatProp(
  c: PropControl,
  raw: number,
  sampleLength: number
): string {
  if (c.display === 'percent') return Math.round(raw * 100) + ' %'
  if (c.display === 'marker') {
    return ((raw / Math.max(1, sampleLength)) * 100).toFixed(1) + ' %'
  }
  const range = propRange(c, sampleLength)
  const text =
    c.int || range[1] - range[0] >= 20
      ? String(Math.round(raw))
      : raw.toFixed(2)
  return c.unit ? text + ' ' + c.unit : text
}
