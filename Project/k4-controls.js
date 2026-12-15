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
exports.controlNamesFor = exports.formatProp = exports.propRange = exports.enumRaw = exports.enumIndex = exports.withItems = exports.usesSample = exports.hasControls = exports.paramNameFor = exports.controlFor = void 0;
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
// steered by six selectors; the rest are InstrumentVector properties. A
// category's tables (and the User category's files) are only known at run
// time, so Table reads its list from Live (itemsFrom).
var EFFECT_MODES = ['None', 'Fm', 'Classic', 'Modern'];
var WAVETABLE_CATEGORIES = [
    'Basics',
    'Collection',
    'Complex',
    'Distortion',
    'Filter',
    'Formant',
    'Harmonics',
    'Instrument',
    'Noise',
    'Retro',
    'Vintage',
    'User',
];
var WAVETABLE = {
    'Osc 1 Category': {
        kind: 'prop',
        on: 'device',
        prop: 'oscillator_1_wavetable_category',
        items: WAVETABLE_CATEGORIES,
    },
    'Osc 1 Table': {
        kind: 'prop',
        on: 'device',
        prop: 'oscillator_1_wavetable_index',
        itemsFrom: 'oscillator_1_wavetables',
    },
    'Osc 2 Category': {
        kind: 'prop',
        on: 'device',
        prop: 'oscillator_2_wavetable_category',
        items: WAVETABLE_CATEGORIES,
    },
    'Osc 2 Table': {
        kind: 'prop',
        on: 'device',
        prop: 'oscillator_2_wavetable_index',
        itemsFrom: 'oscillator_2_wavetables',
    },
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
// Roar's routing (which stages run, and how) and its envelope's Input
// Listen. Values read from the Live 13 audit (/debug/audit).
var ROAR = {
    Routing: {
        kind: 'prop',
        on: 'device',
        prop: 'routing_mode_index',
        items: [
            'Single',
            'Serial',
            'Parallel',
            'Multi Band',
            'Mid Side',
            'Feedback',
            'Delay',
        ],
    },
    'Input Listen': {
        kind: 'prop',
        on: 'device',
        prop: 'env_listen',
        items: ON_OFF,
    },
};
// Hybrid Reverb's convolution half: the IR browser and its shaping. A
// category's files (and the User category's) are only known at run time.
// Ranges are Push's (hybrid_reverb.py); Push maps them on a curve, Bluhand
// linearly.
var HYBRID = {
    'IR Category': {
        kind: 'prop',
        on: 'device',
        prop: 'ir_category_index',
        items: [
            'Early Reflections',
            'Real Places',
            'Chambers and Large Rooms',
            'Made for Drums',
            'Halls',
            'Plates',
            'Springs',
            'Bigger Spaces',
            'Textures',
            'User',
        ],
    },
    'IR File': {
        kind: 'prop',
        on: 'device',
        prop: 'ir_file_index',
        itemsFrom: 'ir_file_list',
    },
    'IR Shape': {
        kind: 'prop',
        on: 'device',
        prop: 'ir_time_shaping_on',
        items: ON_OFF,
    },
    'IR Attack': {
        kind: 'prop',
        on: 'device',
        prop: 'ir_attack_time',
        min: 0,
        max: 3,
        unit: 's',
    },
    'IR Decay': {
        kind: 'prop',
        on: 'device',
        prop: 'ir_decay_time',
        min: 0.02,
        max: 20,
        unit: 's',
    },
    'IR Size': {
        kind: 'prop',
        on: 'device',
        prop: 'ir_size_factor',
        min: 0.2,
        max: 5,
    },
};
// Looper's record length (a bar count to record before it loops).
var LOOPER = {
    'Record Length': {
        kind: 'prop',
        on: 'device',
        prop: 'record_length_index',
        items: [
            '1 bar',
            '2 bars',
            '3 bars',
            '4 bars',
            '5 bars',
            '6 bars',
            '7 bars',
            '8 bars',
            '12 bars',
            '16 bars',
            'Variable',
        ],
    },
};
// Shifter's bend range (Push: 0-24). Its pitch mode's labels aren't reported
// by Live; Internal/MIDI is Shifter's own switch.
var SHIFTER = {
    'PB Range': {
        kind: 'prop',
        on: 'device',
        prop: 'pitch_bend_range',
        min: 0,
        max: 24,
        int: true,
        unit: 'st',
    },
    'Pitch Mode': {
        kind: 'prop',
        on: 'device',
        prop: 'pitch_mode_index',
        items: ['Internal', 'MIDI'],
    },
};
// Transmute's device settings (Push: transmute.py).
var TRANSMUTE = {
    'PB Range': {
        kind: 'prop',
        on: 'device',
        prop: 'pitch_bend_range',
        min: 0,
        max: 24,
        int: true,
        unit: 'st',
    },
    'Freq Display': {
        kind: 'prop',
        on: 'device',
        prop: 'frequency_dial_mode',
        items: ['Hz', 'Note'],
    },
    'Pitch Mode': {
        kind: 'prop',
        on: 'device',
        prop: 'pitch_mode',
        items: ['Internal', 'MIDI'],
    },
    'MIDI Gate': { kind: 'prop', on: 'device', prop: 'midi_gate', items: ON_OFF },
    'Mono Poly': {
        kind: 'prop',
        on: 'device',
        prop: 'mono_poly',
        items: ['Mono', 'Poly'],
    },
    Polyphony: {
        kind: 'prop',
        on: 'device',
        prop: 'polyphony',
        items: ['2', '4', '8', '16'],
    },
};
// Drum Sampler's output gain (Push 13's Voice_Gain), linear 0..1.
var DRUMCELL = {
    Gain: { kind: 'prop', on: 'device', prop: 'gain', display: 'percent' },
};
// Drift on Live 13 moved these out of its parameters and into properties.
// Named as Live 12's parameters were, so one layout serves both: on 12 the
// parameter answers (these apply from 13.0, VERSION_CONTROLS).
var DRIFT_SOURCES = [
    'Env 1',
    'Env 2',
    'LFO',
    'Key',
    'Vel',
    'Mod',
    'Press',
    'Slide',
];
var driftSource = function (prop) { return ({
    kind: 'prop',
    on: 'device',
    prop: prop,
    items: DRIFT_SOURCES,
}); };
var driftTarget = function (prop) { return ({
    kind: 'prop',
    on: 'device',
    prop: prop,
    items: [
        'None',
        'Osc 1 Gain',
        'Osc 1 Shape',
        'Osc 2 Gain',
        'Osc 2 Detune',
        'Noise Gain',
        'LP Frequency',
        'LP Resonance',
        'HP Frequency',
        'LFO Rate',
        'Cyc Env Rate',
        'Main Volume',
    ],
}); };
var DRIFT_13 = {
    'Voice Mode': {
        kind: 'prop',
        on: 'device',
        prop: 'voice_mode_index',
        items: ['Poly', 'Mono', 'Stereo', 'Unison'],
    },
    'Voice Count': {
        kind: 'prop',
        on: 'device',
        prop: 'voice_count_index',
        items: ['4', '8', '16', '24', '32'],
    },
    'PB Range': {
        kind: 'prop',
        on: 'device',
        prop: 'pitch_bend_range',
        min: 0,
        max: 12,
        int: true,
        unit: 'st',
    },
    'Shape Mod Src': driftSource('mod_matrix_shape_source_index'),
    'Pitch Mod Src 1': driftSource('mod_matrix_pitch_source_1_index'),
    'Pitch Mod Src 2': driftSource('mod_matrix_pitch_source_2_index'),
    'LP Mod Src 1': driftSource('mod_matrix_filter_source_1_index'),
    'LP Mod Src 2': driftSource('mod_matrix_filter_source_2_index'),
    'LFO Mod Src': driftSource('mod_matrix_lfo_source_index'),
    'Mod Source 1': driftSource('mod_matrix_source_1_index'),
    'Mod Source 2': driftSource('mod_matrix_source_2_index'),
    'Mod Source 3': driftSource('mod_matrix_source_3_index'),
    'Mod Dest 1': driftTarget('mod_matrix_target_1_index'),
    'Mod Dest 2': driftTarget('mod_matrix_target_2_index'),
    'Mod Dest 3': driftTarget('mod_matrix_target_3_index'),
};
var DEVICE_CONTROLS = {
    DrumCell: DRUMCELL,
    Hybrid: HYBRID,
    Looper: LOOPER,
    Roar: ROAR,
    Shifter: SHIFTER,
    Transmute: TRANSMUTE,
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
        Drift: DRIFT_13,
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
// A control with its labels read from Live (itemsFrom), ready to bind; any
// other control unchanged. Hybrid Reverb's IR categories use underscores.
function withItems(c, api) {
    if (!c || c.kind !== 'prop' || !c.itemsFrom)
        return c;
    var raw = api.get(c.itemsFrom);
    var arr = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
    var items = arr
        .map(function (x) { return String(x).trim().replace(/_/g, ' '); })
        .filter(function (x) { return x !== ''; });
    var out = {};
    for (var k in c)
        out[k] = c[k];
    out.items = items.length ? items : ['-'];
    return out;
}
exports.withItems = withItems;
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
// Every control name a device has in any Live version (for the layout
// coverage test).
function controlNamesFor(deviceType) {
    var names = {};
    for (var n in DEVICE_CONTROLS[deviceType] || {})
        names[n] = true;
    for (var v in VERSION_CONTROLS) {
        for (var n in VERSION_CONTROLS[v][deviceType] || {})
            names[n] = true;
    }
    return Object.keys(names);
}
exports.controlNamesFor = controlNamesFor;
