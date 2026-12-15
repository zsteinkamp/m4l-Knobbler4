"use strict";
// Device CONTROLS that aren't parameters: what Push's device decorators add
// (ableton/v2/control_surface/*_decoration and Push2/<device>.py in Live's MIDI
// Remote Scripts). Push's banks (src/pushBanks.yaml) name these alongside real
// parameters, both as slots and in slot conditions, so the bank code asks this
// table first. Three kinds:
//
//   prop      a property of the device or its sample ("Start" is the sample's
//             start_marker). A Bluhand slot binds to it like a parameter, and
//             a Knobbler slot can map it.
//   alias     Push's own name for a parameter ("Loop" = Simpler's "S Loop On").
//   selector  Push-only UI state that picks which parameters a bank shows
//             ("Env. Type" = Volume/Filter/Pitch). Nothing in Live to read, so
//             k4-bluhand keeps the value per device for the session, as Push
//             does. Shown as buttons on Bluhand; never mapped to Knobbler.
//
// Push-only controls with no Live equivalent (Zoom, Nudge) aren't listed: they
// resolve to an empty slot. A control listed here wins over a parameter of the
// same name, as on Push.
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatProp = exports.propRange = exports.enumRaw = exports.enumIndex = exports.usesSample = exports.hasControls = exports.paramNameFor = exports.controlFor = void 0;
var k4_bankTables_1 = require("./k4-bankTables");
var ON_OFF = ['Off', 'On'];
var SIMPLER = {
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
    // Push's option buttons (Options pages)
    Retrigger: { kind: 'prop', on: 'device', prop: 'retrigger', items: ON_OFF },
    Loop: { kind: 'alias', param: 'S Loop On' },
    LFO: { kind: 'alias', param: 'L On' },
    'LFO Retrig': { kind: 'alias', param: 'L Retrig' },
    'LFO Sync Type': { kind: 'alias', param: 'L Sync' },
};
// Wavetable (ableton/v2/control_surface/wavetable_decoration). Its banks are
// steered by six selectors; the rest are InstrumentVector properties.
// Category and Table (wavetable browsing) read lists Push gets from Live
// (oscillator_*_wavetables), not listed yet: they resolve to empty slots.
var EFFECT_MODES = ['None', 'Fm', 'Classic', 'Modern'];
var WAVETABLE = {
    Oscillator: { kind: 'selector', items: ['1', '2', 'S', 'Mix'] },
    Filter: { kind: 'selector', items: ['1', '2'] },
    // Main's filter knobs follow this; Push has no button for it (only Filter's).
    'Internal Filter': { kind: 'selector', items: ['1', '2'] },
    Envelopes: { kind: 'selector', items: ['Amp', 'Env2', 'Env3'] },
    LFO: { kind: 'selector', items: ['LFO1', 'LFO2'] },
    'Amp Env View': { kind: 'selector', items: ['Time', 'Slope'] },
    'Mod Env View': { kind: 'selector', items: ['Time', 'Slope', 'Value'] },
    // Push's Pitch knob combines Transp and Detune; Transp is the coarse half.
    'Osc 1 Pitch': { kind: 'alias', param: 'Osc 1 Transp' },
    'Osc 2 Pitch': { kind: 'alias', param: 'Osc 2 Transp' },
    'Osc 1 Effect Type': {
        kind: 'prop',
        on: 'device',
        prop: 'oscillator_1_effect_mode',
        items: EFFECT_MODES,
    },
    'Osc 2 Effect Type': {
        kind: 'prop',
        on: 'device',
        prop: 'oscillator_2_effect_mode',
        items: EFFECT_MODES,
    },
    'Unison Mode': {
        kind: 'prop',
        on: 'device',
        prop: 'unison_mode',
        items: [
            'None',
            'Classic',
            'Shimmer',
            'Noise',
            'Phase Sync',
            'Position Spread',
            'Random Note',
        ],
    },
    'Unison Voices': {
        kind: 'prop',
        on: 'device',
        prop: 'unison_voice_count',
        min: 2,
        max: 8,
        int: true,
    },
    // mono_poly is 0 for mono, so On is 0 (Push: int(not mono_poly)).
    'Mono On': {
        kind: 'prop',
        on: 'device',
        prop: 'mono_poly',
        items: ON_OFF,
        values: [1, 0],
    },
    'Poly Voices': {
        kind: 'prop',
        on: 'device',
        prop: 'poly_voices',
        items: ['2', '3', '4', '5', '6', '7', '8', '16'],
    },
    'Filter Routing': {
        kind: 'prop',
        on: 'device',
        prop: 'filter_routing',
        items: ['Serial', 'Parallel', 'Split'],
    },
};
// Delay (ableton/v2/control_surface/delay_decoration): Main shows the
// channel this selector picks. Push also flips Link when it changes; Bluhand
// leaves Link to its own slot.
var DELAY = {
    Channel: { kind: 'selector', items: ['L+R', 'Left', 'Right'] },
    'L Sync Enum': { kind: 'alias', param: 'L Sync' },
    'R Sync Enum': { kind: 'alias', param: 'R Sync' },
};
// Operator: Push picks the shown oscillator, and whether envelope knobs show
// times, slopes or levels.
var OPERATOR = {
    Oscillator: { kind: 'selector', items: ['A', 'B', 'C', 'D'] },
    'Envelope Feature Time/Level': { kind: 'selector', items: ['Time', 'Level'] },
    'Envelope Feature Time/Slope/Level': {
        kind: 'selector',
        items: ['Time', 'Slope', 'Level'],
    },
};
// Meld: the shown engine is Live's own (MeldDevice.selected_engine), so it
// follows Live's device view; the rest are Push's view switches.
var MELD = {
    'Selected Engine': {
        kind: 'prop',
        on: 'device',
        prop: 'selected_engine',
        items: ['A', 'B'],
    },
    'Selected Env': { kind: 'selector', items: ['Amp', 'Mod'] },
    'Envelope View': { kind: 'selector', items: ['Time', 'Slope'] },
    'LFO1 Effect': { kind: 'selector', items: ['Effect 1', 'Effect 2'] },
    'Selected Modulation Page': {
        kind: 'selector',
        items: ['Matrix', 'MIDI', 'Cross'],
    },
    // "Stack" in Meld's UI.
    UnisonVoices: {
        kind: 'prop',
        on: 'device',
        prop: 'unison_voices',
        items: ['Off', '2', '3'],
    },
    PolyVoices: {
        kind: 'prop',
        on: 'device',
        prop: 'poly_voices',
        items: ['2', '3', '4', '5', '6', '8', '12'],
    },
    // mono_poly is 0 for mono, as on Wavetable.
    MonoPoly: {
        kind: 'prop',
        on: 'device',
        prop: 'mono_poly',
        items: ['Mono', 'Poly'],
    },
};
// EQ Eight: Push picks the shown band; the rest are Eq8Device properties.
// Edit Mode picks the B channel (Right / Side) in Left/Right and Mid/Side.
var EQ8 = {
    Band: { kind: 'selector', items: ['1', '2', '3', '4', '5', '6', '7', '8'] },
    'Eq Mode': {
        kind: 'prop',
        on: 'device',
        prop: 'global_mode',
        items: ['Stereo', 'Left/Right', 'Mid/Side'],
    },
    'Edit Mode': { kind: 'prop', on: 'device', prop: 'edit_mode', items: ON_OFF },
    Oversampling: {
        kind: 'prop',
        on: 'device',
        prop: 'oversample',
        items: ON_OFF,
    },
};
var DEVICE_CONTROLS = {
    Delay: DELAY,
    Eq8: EQ8,
    InstrumentMeld: MELD,
    Operator: OPERATOR,
    OriginalSimpler: SIMPLER,
    InstrumentVector: WAVETABLE,
};
// Controls that changed with a Live version: each section applies from that
// version on (the bank table's version, k4-bankTables), over the tables above.
var VERSION_CONTROLS = {
    '13.0': {
        // Live 13's Push picks Left or Right (linking is its own Link Channels
        // button); Live 12's had a third, L+R, which 13's banks have no knobs for.
        Delay: { Channel: { kind: 'selector', items: ['Left', 'Right'] } },
    },
};
var merged = {};
function tableFor(deviceType) {
    var key = (0, k4_bankTables_1.tableVersion)() + ' ' + deviceType;
    if (key in merged)
        return merged[key];
    var table = DEVICE_CONTROLS[deviceType] || null;
    for (var v in VERSION_CONTROLS) {
        var extra = VERSION_CONTROLS[v][deviceType];
        if (extra && (0, k4_bankTables_1.tableAtLeast)(v))
            table = Object.assign({}, table, extra);
    }
    merged[key] = table;
    return table;
}
// A control (prop or selector) of that name, or null. An alias isn't one: it
// names a parameter, see paramNameFor.
function controlFor(deviceType, name) {
    var table = tableFor(deviceType);
    var c = table && table[name];
    return c && c.kind !== 'alias' ? c : null;
}
exports.controlFor = controlFor;
// The parameter name Push's name stands for ("Loop" is Simpler's "S Loop On",
// "Filter" is Delay's "Filter On"): this table's aliases, then the ones read
// from Push's decorators for this Live version (scripts/push-banks/options.py).
function paramNameFor(deviceType, name) {
    var table = tableFor(deviceType);
    var c = table && table[name];
    if (c && c.kind === 'alias')
        return c.param;
    var pushed = (0, k4_bankTables_1.bankTable)().aliases[deviceType];
    return (pushed && pushed[name]) || name;
}
exports.paramNameFor = paramNameFor;
function hasControls(deviceType) {
    return !!tableFor(deviceType);
}
exports.hasControls = hasControls;
// Does any control of this device live on its sample (so the sample must be
// watched for a replacement)?
function usesSample(deviceType) {
    var table = tableFor(deviceType);
    if (!table)
        return false;
    for (var k in table) {
        var c = table[k];
        if (c.kind === 'prop' && c.on === 'sample')
            return true;
    }
    return false;
}
exports.usesSample = usesSample;
// --- value conversion (pure) -------------------------------------------------
// The enum index a raw property value stands for, or -1.
function enumIndex(c, raw) {
    if (c.values)
        return c.values.indexOf(Math.round(raw));
    var k = Math.round(raw);
    return k >= 0 && k < c.items.length ? k : -1;
}
exports.enumIndex = enumIndex;
function enumRaw(c, k) {
    return c.values ? c.values[k] : k;
}
exports.enumRaw = enumRaw;
// The property's range, given the sample length for a marker.
function propRange(c, sampleLength) {
    if (c.display === 'marker')
        return [0, Math.max(1, sampleLength)];
    return [c.min || 0, c.max === undefined ? 1 : c.max];
}
exports.propRange = propRange;
// Display text for a continuous/integer value. 'gain' is asked of the sample
// by the caller.
function formatProp(c, raw, sampleLength) {
    if (c.display === 'percent')
        return Math.round(raw * 100) + ' %';
    if (c.display === 'marker') {
        return ((raw / Math.max(1, sampleLength)) * 100).toFixed(1) + ' %';
    }
    var range = propRange(c, sampleLength);
    var text = c.int || range[1] - range[0] >= 20
        ? String(Math.round(raw))
        : raw.toFixed(2);
    return c.unit ? text + ' ' + c.unit : text;
}
exports.formatProp = formatProp;
