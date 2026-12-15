"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatProp = exports.propRange = exports.enumRaw = exports.enumIndex = exports.usesSample = exports.hasControls = exports.controlFor = void 0;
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
};
var DEVICE_CONTROLS = {
    OriginalSimpler: SIMPLER,
};
function controlFor(deviceType, name) {
    var table = DEVICE_CONTROLS[deviceType];
    return (table && table[name]) || null;
}
exports.controlFor = controlFor;
function hasControls(deviceType) {
    return !!DEVICE_CONTROLS[deviceType];
}
exports.hasControls = hasControls;
// Does any control of this device live on its sample (so the sample must be
// watched for a replacement)?
function usesSample(deviceType) {
    var table = DEVICE_CONTROLS[deviceType];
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
