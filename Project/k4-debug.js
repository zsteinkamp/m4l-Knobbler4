"use strict";
// Debug / instrumentation routes for the integration-test harness.
//
// These let the app emulator poll runtime diagnostics OVER OSC, turning the
// manual k4-symbolTest investigation into an automated gate. Two routes:
//
//   /debug/symbolCount  -> replies /debug/symbolCount <n>   (absolute count)
//   /debug/bench        -> replies /debug/bench <medianMs>  (relative leak signal)
//
// --- /debug/symbolCount: why the file round-trip -----------------------------
// Max's global symbol-table count is NOT reachable programmatically: the
// `; max size` report only PRINTS to the Max Console; the [console] object has
// no outlets; and no `max` message replies to a [receive]. (Confirmed against
// the Cycling '74 "Messages to Max" + [console] reference, June 2026.) The one
// capture path is via a file:
//   1. (first poll only) create a [console]; clear it  (clear hits the GLOBAL console)
//   2. messnamed('max','size')          -> posts "<n> symbols ..." to the console
//   3. [console] write <file>           -> dumps the console text to disk
//   4. read the file here, regex the integer, OSC it back
// Steps 2->3 and 3->4 need a scheduler tick so the post lands / the write flushes.
//
// NO resident patcher object in the shipped device: the [console] is created via
// the scripting API (patcher.newdefault) LAZILY on the first poll and kept for
// the session. A device that never receives this route never creates it -> ZERO
// debug footprint. Reusing ONE [console] across polls (vs create+remove each
// time) keeps per-poll interning at ~0, so a long monitoring session doesn't bias
// its own symbol-count curve upward (~7 symbols/poll would compound to thousands
// over an hour at 5s polling). clear/write act on the GLOBAL Max console (not a
// buffer the object owns), so it works immediately. `; max size` hits the global
// `max` object via messnamed('max','size').
//
// --- /debug/bench: relative leak tripwire ------------------------------------
// Re-looks-up a one-time-seeded cohort of shared-prefix symbols and times it; a
// bloated table makes the gensym lookups slower, so a rising median across a
// session signals symbol growth even without the absolute count. NOTE: seeding
// the cohort itself interns BENCH_COUNT symbols ONCE (a constant offset). Don't
// interleave /debug/bench with /debug/symbolCount in a run where you want clean
// absolute numbers — seed pollutes the very table symbolCount measures.
Object.defineProperty(exports, "__esModule", { value: true });
exports.init = exports.routes = void 0;
var utils_1 = require("./utils");
var k4_config_1 = require("./k4-config");
var consts_1 = require("./consts");
var log = (0, utils_1.logFactory)(k4_config_1.default);
var SYMCOUNT_FILE = '/tmp/k4_symcount.txt';
var WRITE_DELAY_MS = 80; // let `; max size`'s post reach the console buffer
var READ_DELAY_MS = 80; // let [console] finish flushing the file to disk
// Reusable Tasks (created once, rescheduled) — never per-call new Task (leak).
var writeTask = null;
var readTask = null;
// The [console], created lazily on the first poll and kept for the session (see
// header). null until the route is first called, so an unused device has none.
var consoleObj = null;
function now() {
    return new Date().getTime();
}
// --- /debug/symbolCount ------------------------------------------------------
function readSymCountFile() {
    try {
        var f = new File(SYMCOUNT_FILE, 'read');
        if (!f.isopen) {
            log('symbolCount: cannot open ' +
                SYMCOUNT_FILE +
                ' (console wiring set up?)');
            return -1;
        }
        var text = f.readstring(f.eof);
        f.close();
        // Tolerant of Max's exact wording / thousands separators:
        // "There are 48213 symbols in memory." / "48,213 symbols defined."
        var m = text.match(/([\d,]+)\s+symbols?\b/i);
        if (!m) {
            log('symbolCount: no "<n> symbols" line in console dump');
            return -1;
        }
        return parseInt(m[1].replace(/,/g, ''), 10);
    }
    catch (e) {
        log('symbolCount read error: ' + e);
        return -1;
    }
}
// Create the [console] once, on first use, and keep it. newdefault places it in
// the patching layer (not presentation), so it's invisible in the Live device
// view; it persists until the device reloads.
function ensureConsole() {
    if (!consoleObj) {
        consoleObj = patcher.newdefault(0, 0, 'console');
    }
}
function onWriteTick() {
    consoleObj.message('write', SYMCOUNT_FILE);
    if (!readTask) {
        readTask = new Task(function () {
            (0, utils_1.osc)('/debug/symbolCount', readSymCountFile());
        });
    }
    readTask.schedule(READ_DELAY_MS);
}
function symbolCount() {
    ensureConsole();
    consoleObj.message('clear'); // start from an empty console
    messnamed('max', 'size'); // post "<n> symbols ..." to the console
    if (!writeTask) {
        writeTask = new Task(onWriteTick);
    }
    writeTask.schedule(WRITE_DELAY_MS);
}
// --- /debug/bench ------------------------------------------------------------
var BENCH_PREFIX = 'k4dbg_';
var BENCH_REPS = 5;
var BENCH_COUNT_DEFAULT = 50000;
var benchDict = null;
var benchCount = 0; // 0 until seeded
// Seed the cohort once via Dict-key sets (key writes intern ~1:1). Re-setting an
// EXISTING key later is a pure gensym lookup (no new symbol) — that's the bench.
function ensureBenchSeed(count) {
    if (benchCount > 0) {
        return;
    }
    benchDict = new Dict('k4dbgBenchDict');
    for (var i = 0; i < count; i++) {
        benchDict.set(BENCH_PREFIX + i, 1);
    }
    benchCount = count;
    log('bench: seeded ' + count + ' symbols (one-time table offset)');
}
function bench(arg) {
    var requested = parseInt(arg) || BENCH_COUNT_DEFAULT;
    ensureBenchSeed(requested);
    var times = [];
    for (var r = 0; r < BENCH_REPS; r++) {
        var t0 = now();
        // Re-set the seeded keys: each is a gensym lookup against the live table.
        for (var i = 0; i < benchCount; i++) {
            benchDict.set(BENCH_PREFIX + i, 1);
        }
        times.push(now() - t0);
    }
    times.sort(function (a, b) { return a - b; });
    (0, utils_1.osc)('/debug/bench', times[Math.floor(times.length / 2)]);
}
// --- /debug/inputRouting -----------------------------------------------------
// Diagnostic for the mixer prefetch's most expensive read. A strip's
// `inputEnabled` comes from getTrackInputStatus (toggleInput.ts), which reads
// `available_input_routing_types` — a JSON list of every input the track can
// record from, which includes the other tracks in the set — and assumes its LAST
// entry is "No Input". Before caching that name across tracks, this checks the
// assumption on a real set and times the reads. For every armable track it
// reports: MIDI or audio input, list length, the last entry, and the current
// input. Totals: ms spent on each read across all armable tracks (Date.now has
// 1ms resolution, so the per-track numbers only mean something summed).
//
// Replies with one JSON STRING, not an array, so it arrives as a single plain
// OSC message — never columnarized or chunked, even to osc-probe.
var routingApi = null;
function inputRouting() {
    if (!routingApi)
        routingApi = new LiveAPI(consts_1.noFn, '');
    var tracks = (0, utils_1.getVisibleTracksList)();
    var rows = [];
    var availMs = 0;
    var currentMs = 0;
    var armMs = 0;
    for (var i = 0; i < tracks.length; i++) {
        var t = tracks[i];
        if (t.type === consts_1.TYPE_RETURN || t.type === consts_1.TYPE_MAIN)
            continue;
        routingApi.id = t.id;
        if (!parseInt(routingApi.get('can_be_armed').toString()))
            continue;
        var t0 = now();
        var avail = JSON.parse(routingApi.get('available_input_routing_types').toString()).available_input_routing_types;
        var t1 = now();
        var current = JSON.parse(routingApi.get('input_routing_type').toString()).input_routing_type;
        var t2 = now();
        routingApi.get('arm'); // a plain property read, for scale
        var t3 = now();
        availMs += t1 - t0;
        currentMs += t2 - t1;
        armMs += t3 - t2;
        rows.push({
            i: i,
            name: t.name,
            midi: parseInt(routingApi.get('has_midi_input').toString()),
            len: avail.length,
            last: avail.length ? avail[avail.length - 1].display_name : null,
            current: current ? current.display_name : null,
        });
    }
    (0, utils_1.osc)('/debug/inputRouting', JSON.stringify({
        armable: rows.length,
        totalMs: { available: availMs, current: currentMs, arm: armMs },
        tracks: rows,
    }));
}
// --- /debug/info [id | path] -------------------------------------------------
// What can M4L see on an object? Replies with the object's `info` (every LOM
// member it exposes — the only authoritative answer in Live 13, whose whitelist
// is built at runtime), its view's `info`, and for a rack, each macro's
// parameter `info` plus the fields a button would show up in (is_quantized,
// min/max, value_items). No argument = the focused (bluhand) device. Written
// for probing Live 13's 32-macro racks: is the shown macro page (1–16 vs 17–32)
// readable, and can a macro shown as a button be told apart?
//
// One JSON STRING reply, like /debug/inputRouting. Sets `.path` when given a
// path, which interns it — debug only.
var infoApi = null;
// The reply also lands in a file, so a probe on this Mac can read it without
// pointing the device's replies away from the connected app.
var INFO_FILE = '/tmp/k4_debug_info.json';
function writeInfoFile(text) {
    try {
        var f = new File(INFO_FILE, 'write', 'TEXT');
        if (!f.isopen)
            return;
        f.eof = 0;
        f.writestring(text);
        f.close();
    }
    catch (e) {
        log('debug/info: cannot write ' + INFO_FILE);
    }
}
// --- /debug/audit -------------------------------------------------------------
// Every built-in device's parameters in the running Live, for Bluhand's
// layouts (scripts/bluhand-layouts): adds a MIDI and an audio track at the end
// of the set, inserts each device by its browser name, records its class and
// every parameter's name and original name, deletes it, then removes the two
// tracks. Writes AUDIT_FILE. Edits the set (all undoable): run it on a
// throwaway set. Names a Live doesn't have are listed under "missing".
var AUDIT_FILE = '/tmp/k4_audit.json';
var AUDIT_MIDI_TRACK = [
    // instruments
    'Analog',
    'Collision',
    'Drift',
    'Drum Sampler',
    'Drum Synth',
    'Electric',
    'Emit',
    'Impulse',
    'Meld',
    'Operator',
    'Poli',
    'Sampler',
    'Simpler',
    'String Studio',
    'Tension',
    'Vector FM',
    'Vector Grain',
    'Wavetable',
    // MIDI effects
    'Arpeggiator',
    'CC Control',
    'Chord',
    'MIDI Monitor',
    'Note Echo',
    'Note Length',
    'Pitch',
    'Random',
    'Scale',
    'Velocity',
    'Expression Control',
];
var AUDIT_AUDIO_TRACK = [
    'Amp',
    'Auto Filter',
    'Auto Pan-Tremolo',
    'Auto Pan',
    'Auto Shift',
    'Beat Repeat',
    'Cabinet',
    'Channel EQ',
    'Chorus-Ensemble',
    'Clipper',
    'Color Limiter',
    'Compressor',
    'Corpus',
    'Cross Delay',
    'Delay',
    'Drum Buss',
    'Dynamic Tube',
    'Echo',
    'EQ Eight',
    'EQ Three',
    'Erosion',
    'Filter Delay',
    'Gate',
    'Gated Delay',
    'Glue Compressor',
    'Grain Delay',
    'Hybrid Reverb',
    'Limiter',
    'Looper',
    'Multiband Dynamics',
    'Overdrive',
    'Pedal',
    'Phaser-Flanger',
    'Pitch Hack',
    'Re-Enveloper',
    'Redux',
    'Resonators',
    'Reverb',
    'Roar',
    'Saturator',
    'Shifter',
    'Spectral Blur',
    'Spectral Resonator',
    'Spectral Time',
    'Spectrum',
    'Transient Shaper',
    'Transmute',
    'Tuner',
    'Utility',
    'Vinyl Distortion',
    'Vocoder',
];
function writeTextFile(path, text) {
    var f = new File(path, 'write', 'TEXT');
    if (!f.isopen) {
        log('cannot write ' + path);
        return;
    }
    f.eof = 0;
    // Max's File.writestring is limited per call; write in pieces.
    for (var i = 0; i < text.length; i += 8000) {
        f.writestring(text.slice(i, i + 8000));
    }
    f.close();
}
// Properties every device has, which say nothing about its controls.
var AUDIT_SKIP_PROPS = [
    'canonical_parent',
    'parameters',
    'view',
    'name',
    'class_name',
    'class_display_name',
    'type',
    'can_have_chains',
    'can_have_drum_pads',
    'can_compare_ab',
    'is_using_compare_preset_b',
    'is_active',
    'latency_in_ms',
    'latency_in_samples',
];
function audit() {
    var song = new LiveAPI(consts_1.noFn, 'live_set');
    var app = new LiveAPI(consts_1.noFn, 'live_app');
    var out = {
        live: [
            app.call('get_major_version'),
            app.call('get_minor_version'),
            app.call('get_bugfix_version'),
        ].join('.'),
        devices: {},
        missing: [],
    };
    song.call('create_midi_track', -1);
    var midiIdx = song.getcount('tracks') - 1;
    song.call('create_audio_track', -1);
    var audioIdx = song.getcount('tracks') - 1;
    var track = new LiveAPI(consts_1.noFn);
    var dev = new LiveAPI(consts_1.noFn);
    var param = new LiveAPI(consts_1.noFn);
    var probe = function (trackIdx, name) {
        track.path = 'live_set tracks ' + trackIdx;
        var before = track.getcount('devices');
        track.call('insert_device', name, 0);
        if (track.getcount('devices') === before) {
            out.missing.push(name);
            return;
        }
        dev.path = 'live_set tracks ' + trackIdx + ' devices 0';
        var raw = dev.get('parameters');
        var params = [];
        for (var i = 0; i < raw.length; i++) {
            if (raw[i] === 'id')
                continue;
            param.id = parseInt(raw[i]);
            params.push([
                String(param.get('name')),
                String(param.get('original_name')),
            ]);
        }
        // The device's own properties (what a Bluhand control can bind to), with
        // their current values: an enum's *_list holds its labels.
        var props = {};
        String(dev.info)
            .split('\n')
            .forEach(function (line) {
            var m = /^property (\S+) (\S+)/.exec(line);
            if (!m || AUDIT_SKIP_PROPS.indexOf(m[1]) > -1)
                return;
            var v = '';
            try {
                v = String(dev.get(m[1]));
            }
            catch (e) {
                v = '?';
            }
            props[m[1]] = m[2] + ' = ' + v.slice(0, 400);
        });
        out.devices[String(dev.get('class_name'))] = {
            name: name,
            display: String(dev.get('class_display_name')),
            params: params,
            props: props,
        };
        track.call('delete_device', 0);
    };
    AUDIT_MIDI_TRACK.forEach(function (n) { return probe(midiIdx, n); });
    AUDIT_AUDIO_TRACK.forEach(function (n) { return probe(audioIdx, n); });
    song.call('delete_track', audioIdx);
    song.call('delete_track', midiIdx);
    writeTextFile(AUDIT_FILE, JSON.stringify(out));
    (0, utils_1.osc)('/debug/audit', Object.keys(out.devices).length +
        ' devices; missing: ' +
        out.missing.join(', '));
}
// --- /debug/buildSet ----------------------------------------------------------
// A test set with every built-in device, for checking Bluhand's layouts:
// adds a MIDI track per instrument (named after it), one MIDI track holding
// every MIDI effect, and audio tracks holding the audio effects, eight to a
// track. Appends to the open set (undoable); names this Live doesn't have are
// skipped and reported. Save the set yourself afterward. Send it "all".
var AUDIT_INSTRUMENTS = AUDIT_MIDI_TRACK.slice(0, AUDIT_MIDI_TRACK.indexOf('Arpeggiator'));
var AUDIT_MIDI_FX = AUDIT_MIDI_TRACK.slice(AUDIT_MIDI_TRACK.indexOf('Arpeggiator'));
var BUILD_FX_PER_TRACK = 8;
function buildSet(arg) {
    // "all" builds everything, "midi" only the instrument and MIDI effect
    // tracks, "audio" only the audio effect tracks; anything else is a comma
    // list of devices ("_" for a space: String_Studio). No argument does
    // nothing, so a stray message can't build a second copy.
    var part = (Array.isArray(arg) ? arg.join(' ') : String(arg || ''))
        .replace(/_/g, ' ')
        .trim();
    if (!part)
        return;
    var song = new LiveAPI(consts_1.noFn, 'live_set');
    var track = new LiveAPI(consts_1.noFn);
    var missing = [];
    var added = 0;
    // A default track template can put devices on every new track (audio
    // effects, which an instrument or MIDI effect can't follow), so each new
    // track starts empty.
    var newTrack = function (midi, name) {
        song.call(midi ? 'create_midi_track' : 'create_audio_track', -1);
        var idx = song.getcount('tracks') - 1;
        track.path = 'live_set tracks ' + idx;
        track.set('name', name);
        while (track.getcount('devices') > 0)
            track.call('delete_device', 0);
    };
    var add = function (name) {
        var before = track.getcount('devices');
        track.call('insert_device', name, before);
        if (track.getcount('devices') === before) {
            missing.push(name);
            return false;
        }
        added++;
        return true;
    };
    // Any other argument: a comma list of devices, one new track each.
    if (part !== 'all' && part !== 'midi' && part !== 'audio') {
        part.split(',').forEach(function (n) {
            var name = n.trim();
            var midi = AUDIT_MIDI_TRACK.indexOf(name) > -1;
            newTrack(midi, name);
            if (!add(name))
                song.call('delete_track', song.getcount('tracks') - 1);
        });
        log('buildSet: ' + added + ' added; failed: ' + missing.join(', '));
        writeTextFile('/tmp/k4_build.txt', 'list "' + part + '": ' + added + ' added; failed: ' + missing.join(', '));
        return;
    }
    if (part !== 'audio') {
        AUDIT_INSTRUMENTS.forEach(function (n) {
            newTrack(true, n);
            if (!add(n))
                song.call('delete_track', song.getcount('tracks') - 1);
        });
        newTrack(true, 'MIDI Effects');
        AUDIT_MIDI_FX.forEach(function (n) { return add(n); });
    }
    if (part === 'midi') {
        log('buildSet: ' + added + ' devices; not in this Live: ' + missing.join(', '));
        return;
    }
    for (var i = 0; i < AUDIT_AUDIO_TRACK.length; i += BUILD_FX_PER_TRACK) {
        var names = AUDIT_AUDIO_TRACK.slice(i, i + BUILD_FX_PER_TRACK);
        newTrack(false, 'FX: ' + names[0] + ' -');
        names.forEach(function (n) { return add(n); });
    }
    var msg = added + ' devices; not in this Live: ' + missing.join(', ');
    log('buildSet: ' + msg);
    (0, utils_1.osc)('/debug/buildSet', msg);
}
// /debug/stripLeading <name,name,...>: on every track, delete devices from the
// START of the chain while their name is in the list (a default track
// template's devices, ahead of the ones /debug/buildSet added). Undoable.
function stripLeading(arg) {
    var names = String(arg || '')
        .split(',')
        .map(function (n) { return n.trim().toLowerCase(); })
        .filter(function (n) { return n; });
    if (!names.length)
        return;
    var song = new LiveAPI(consts_1.noFn, 'live_set');
    var track = new LiveAPI(consts_1.noFn);
    var dev = new LiveAPI(consts_1.noFn);
    var removed = 0;
    var count = song.getcount('tracks');
    for (var t = 0; t < count; t++) {
        track.path = 'live_set tracks ' + t;
        // Each name at most once per track, so a test chain that itself starts
        // with one of them (an FX track opening with Utility) keeps it.
        var left = names.slice();
        while (track.getcount('devices') > 0) {
            dev.path = 'live_set tracks ' + t + ' devices 0';
            var k = left.indexOf(String(dev.get('name')).toLowerCase());
            if (k < 0)
                break;
            left.splice(k, 1);
            track.call('delete_device', 0);
            removed++;
        }
    }
    log('stripLeading: removed ' + removed);
    (0, utils_1.osc)('/debug/stripLeading', 'removed ' + removed);
}
// /debug/tracks: every track's name and device chain, written to
// /tmp/k4_tracks.json (read without redirecting the device's replies).
function dumpTracks() {
    var song = new LiveAPI(consts_1.noFn, 'live_set');
    var track = new LiveAPI(consts_1.noFn);
    var dev = new LiveAPI(consts_1.noFn);
    var out = [];
    var count = song.getcount('tracks');
    for (var t = 0; t < count; t++) {
        track.path = 'live_set tracks ' + t;
        var devs = [];
        var n = track.getcount('devices');
        for (var d = 0; d < n; d++) {
            dev.path = 'live_set tracks ' + t + ' devices ' + d;
            devs.push(String(dev.get('name')));
        }
        out.push({ name: String(track.get('name')), devices: devs });
    }
    writeTextFile('/tmp/k4_tracks.json', JSON.stringify(out));
}
// /debug/deleteTracks <i,j,...>: delete tracks by 0-based index (highest
// first, so the others keep their numbers), or "returns" for every return
// track. Undoable.
function deleteTracks(arg) {
    var song = new LiveAPI(consts_1.noFn, 'live_set');
    // "returns" deletes every return track.
    if (String(arg).trim() === 'returns') {
        for (var i = song.getcount('return_tracks') - 1; i >= 0; i--) {
            song.call('delete_return_track', i);
        }
        return;
    }
    String(arg || '')
        .split(',')
        .map(function (x) { return parseInt(x); })
        .filter(function (x) { return !isNaN(x); })
        .sort(function (a, b) { return b - a; })
        .forEach(function (i) { return song.call('delete_track', i); });
}
var ctx = null;
function debugInfo(arg) {
    if (!infoApi)
        infoApi = new LiveAPI(consts_1.noFn, '');
    var a = arg === undefined || arg === null ? '' : String(arg).trim();
    if (a === '' || a === 'blu') {
        var path = ctx ? ctx.focus.devicePath() : '';
        if (!path) {
            (0, utils_1.osc)('/debug/info', JSON.stringify({ error: 'no focused device' }));
            return;
        }
        infoApi.path = path;
    }
    else if (/^\d+$/.test(a)) {
        infoApi.id = parseInt(a);
    }
    else {
        infoApi.path = a;
    }
    var id = parseInt(String(infoApi.id));
    if (!id) {
        (0, utils_1.osc)('/debug/info', JSON.stringify({ error: 'does not resolve: ' + a }));
        return;
    }
    var out = {
        id: id,
        type: String(infoApi.type),
        path: String(infoApi.unquotedpath),
        info: String(infoApi.info),
    };
    // A parameter: its value and whether Live lets it be changed.
    if (out.type === 'DeviceParameter') {
        ;
        [
            'name',
            'value',
            'min',
            'max',
            'is_quantized',
            'value_items',
            'is_enabled',
            'state',
            'automation_state',
        ].forEach(function (k) { return (out[k] = String(infoApi.get(k))); });
    }
    var isRack = String(infoApi.get('can_have_chains')) === '1';
    var paramIds = [];
    if (isRack) {
        out.visible_macro_count = String(infoApi.get('visible_macro_count'));
        var raw = infoApi.get('parameters');
        for (var i = 0; i < raw.length; i++) {
            if (raw[i] !== 'id')
                paramIds.push(parseInt(raw[i]));
        }
    }
    infoApi.id = id;
    infoApi.goto('view');
    out.view = { type: String(infoApi.type), info: String(infoApi.info) };
    if (isRack) {
        // parameters[0] is Device On; macros follow.
        var macros = [];
        for (var i = 1; i < paramIds.length; i++) {
            infoApi.id = paramIds[i];
            var m = {
                i: i,
                name: String(infoApi.get('name')),
                quantized: String(infoApi.get('is_quantized')),
                min: String(infoApi.get('min')),
                max: String(infoApi.get('max')),
                value: String(infoApi.get('value')),
                // Live 13 macros read their target's text; does display_value carry
                // the target's value (a step index) too?
                display: String(infoApi.get('display_value')),
                str: String(infoApi.call('str_for_value', parseFloat(String(infoApi.get('value'))))),
            };
            if (m.quantized === '1') {
                m.items = String(infoApi.get('value_items'));
            }
            // One full member list is enough to spot a new per-parameter property.
            if (i === 1)
                m.info = String(infoApi.info);
            macros.push(m);
        }
        out.macros = macros;
    }
    else {
        // Any other device: its parameter names and the banks Live reports, which
        // is what k4-bluhandBanks lays Bluhand out from.
        infoApi.id = id;
        out.class_name = String(infoApi.get('class_name'));
        var raw = infoApi.get('parameters');
        for (var i = 0; i < raw.length; i++) {
            if (raw[i] !== 'id')
                paramIds.push(parseInt(raw[i]));
        }
        var bankCount = parseInt(String(infoApi.call('get_bank_count'))) || 0;
        var banks = [];
        for (var b = 0; b < bankCount; b++) {
            banks.push({
                name: String(infoApi.call('get_bank_name', b)),
                params: String(infoApi.call('get_bank_parameters', b)),
            });
        }
        out.bank_count = bankCount;
        out.banks = banks;
        var names = [];
        for (var i = 0; i < paramIds.length; i++) {
            infoApi.id = paramIds[i];
            var name = String(infoApi.get('name'));
            var orig = String(infoApi.get('original_name'));
            names.push(i + ':' + name + (orig !== name ? ' (' + orig + ')' : ''));
        }
        out.params = names;
    }
    (0, utils_1.osc)('/debug/info', JSON.stringify(out));
    writeInfoFile(JSON.stringify(out));
}
// --- /debug/watch [macroIndex] ----------------------------------------------
// Which LOM property fires when a Live 13 macro is switched between dial and
// button ("Show Macro As Button")? Observes every candidate on one parameter
// of the focused device (default parameters[1] = Macro 1) and the device's own
// `parameters` list, and sends `/debug/watch "<prop> <value>"` on each event.
// A property that isn't observable just never fires. Observers are created
// once and re-pointed on each call (teardown leaks symbols).
var WATCH_PROPS = [
    'value',
    'name',
    'is_quantized',
    'value_items',
    'min',
    'max',
    'state',
    'is_enabled',
    'automation_state',
    'default_value',
];
var watchApis = [];
var watchDeviceApi = null;
function watchCb(label) {
    return function (args) {
        var a = arrayfromargs(args);
        if (a[0] !== label)
            return;
        (0, utils_1.osc)('/debug/watch', label + ' ' + a.slice(1).join(' '));
    };
}
function debugWatch(arg) {
    var macro = parseInt(String(arg)) || 1;
    var path = ctx ? ctx.focus.devicePath() : '';
    if (!path) {
        (0, utils_1.osc)('/debug/watch', 'error: no focused device');
        return;
    }
    if (!infoApi)
        infoApi = new LiveAPI(consts_1.noFn, '');
    infoApi.path = path;
    var deviceId = parseInt(String(infoApi.id));
    var ids = [];
    var raw = infoApi.get('parameters');
    for (var i = 0; i < raw.length; i++) {
        if (raw[i] !== 'id')
            ids.push(parseInt(raw[i]));
    }
    var paramId = ids[macro];
    if (!paramId) {
        (0, utils_1.osc)('/debug/watch', 'error: no parameter ' + macro);
        return;
    }
    for (var i = 0; i < WATCH_PROPS.length; i++) {
        if (!watchApis[i]) {
            watchApis[i] = new LiveAPI(watchCb(WATCH_PROPS[i]), '');
        }
        watchApis[i].id = paramId;
        watchApis[i].property = WATCH_PROPS[i];
    }
    if (!watchDeviceApi) {
        watchDeviceApi = new LiveAPI(watchCb('parameters'), '');
    }
    watchDeviceApi.id = deviceId;
    watchDeviceApi.property = 'parameters';
    infoApi.id = paramId;
    (0, utils_1.osc)('/debug/watch', 'watching ' + String(infoApi.get('name')) + ' (id ' + paramId + ')');
}
// --- lifecycle ---------------------------------------------------------------
function init(c) {
    (0, utils_1.setOscSink)(c.osc); // own utils instance -> shared batch buffer (see CLAUDE.md)
    ctx = c;
}
exports.init = init;
log('reloaded k4-debug');
var routes = [
    { prefix: '/debug/symbolCount', parse: 'bare', fn: symbolCount },
    { prefix: '/debug/bench', parse: 'val', fn: bench },
    { prefix: '/debug/inputRouting', parse: 'bare', fn: inputRouting },
    { prefix: '/debug/info', parse: 'val', fn: debugInfo },
    { prefix: '/debug/audit', parse: 'bare', fn: audit },
    { prefix: '/debug/buildSet', parse: 'val', fn: buildSet },
    { prefix: '/debug/tracks', parse: 'bare', fn: dumpTracks },
    { prefix: '/debug/deleteTracks', parse: 'val', fn: deleteTracks },
    { prefix: '/debug/stripLeading', parse: 'val', fn: stripLeading },
    { prefix: '/debug/watch', parse: 'val', fn: debugWatch },
];
exports.routes = routes;
