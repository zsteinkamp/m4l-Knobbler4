"use strict";
// Auto XY for bluhand: two adjacent parameters whose names form a known
// pairing (Frequency + Resonance, X + Y, ...) are shown in the app as one XY
// pad. Pure matching; k4-bluhand feeds it each bank's parameter names and sends
// the result as /bxyPairs. Owns no Max I/O.
//
// The list is deliberately fixed — no per-user overrides. A missing pairing is
// a device release, and the whole feature can be turned off (setting autoXY).
//
// Matching is case-insensitive on whole WORDS of the parameter name, so "Freq"
// matches "Filter Freq" and "1 Freq A" but not "Frequency" (list both).
Object.defineProperty(exports, "__esModule", { value: true });
exports.allPairs = exports.allControls = exports.bankEnvelopes = exports.bankPairs = exports.XY_PAIRINGS = exports.SLOTS_PER_BANK = void 0;
exports.SLOTS_PER_BANK = 16;
var SLOTS_PER_ROW = 8;
// [left words, right words]: the left parameter must contain one of the left
// words and the parameter immediately to its right one of the right words.
exports.XY_PAIRINGS = [
    [
        ['freq', 'frequency', 'cutoff'],
        ['res', 'reso', 'resonance', 'q'],
    ],
    [['x'], ['y']],
    [['pan'], ['tilt']],
    [['time'], ['feedback']],
];
function words(name) {
    return (name || '').toLowerCase().split(/[^a-z0-9]+/);
}
function hasWord(name, wanted) {
    var w = words(name);
    for (var i = 0; i < wanted.length; i++) {
        if (w.indexOf(wanted[i]) !== -1)
            return true;
    }
    return false;
}
// Exact pairs by name pattern: EQ Eight's "N Frequency A" + "N Gain A" (the
// same band and channel), placed as an XY pad like a band in Live's display.
// Not a general Frequency + Gain word pairing, which would join unrelated
// knobs on other devices.
var EQ8_FREQ = /^(\d) Frequency ([AB])$/;
var EQ8_GAIN = /^(\d) Gain ([AB])$/;
function isExactPairing(left, right) {
    var f = EQ8_FREQ.exec(left.trim());
    var g = EQ8_GAIN.exec(right.trim());
    return !!f && !!g && f[1] === g[1] && f[2] === g[2];
}
function isPairing(left, right) {
    if (!left || !right)
        return false;
    if (isExactPairing(left, right))
        return true;
    for (var i = 0; i < exports.XY_PAIRINGS.length; i++) {
        if (hasWord(left, exports.XY_PAIRINGS[i][0]) && hasWord(right, exports.XY_PAIRINGS[i][1])) {
            return true;
        }
    }
    return false;
}
// Left slots (1-based within the bank) of the pairs in one bank of 16 names;
// an empty name is an empty slot. Pads never overlap and never span the two
// rows of eight, since the app lays a bank out as 2 x 8.
function bankPairs(names) {
    var ret = [];
    for (var s = 0; s < exports.SLOTS_PER_BANK - 1; s++) {
        if (s % SLOTS_PER_ROW === SLOTS_PER_ROW - 1)
            continue;
        if (isPairing(names[s], names[s + 1])) {
            ret.push(s + 1);
            s++; // the right half can't start another pad
        }
    }
    return ret;
}
exports.bankPairs = bankPairs;
// --- Envelopes ---------------------------------------------------------------
// Four adjacent slots in one row named Attack, Decay, Sustain, Release with the
// same prefix ("Ve Attack".."Ve Release", "Env 2 Attack"..) are drawn by the app
// as one envelope control. "Time" and "Level" are ignored, so "Attack Time" and
// "Sustain Level" still match.
var ENV_STAGES = ['attack', 'decay', 'sustain', 'release'];
var ENV_IGNORED = ['time', 'level', ''];
// The name without its stage word, or null if it lacks that stage.
function envPrefix(name, stage) {
    var w = words(name);
    var i = w.indexOf(stage);
    if (i === -1)
        return null;
    w.splice(i, 1);
    return w
        .filter(function (x) {
        return ENV_IGNORED.indexOf(x) === -1;
    })
        .join(' ');
}
function isEnvelopeAt(names, s) {
    var prefix = null;
    for (var i = 0; i < ENV_STAGES.length; i++) {
        var p = envPrefix(names[s + i], ENV_STAGES[i]);
        if (p === null)
            return false;
        if (i === 0)
            prefix = p;
        else if (p !== prefix)
            return false;
    }
    return true;
}
// First slots (1-based within the bank) of the envelopes in one bank.
function bankEnvelopes(names) {
    var ret = [];
    for (var s = 0; s + 3 < exports.SLOTS_PER_BANK; s++) {
        if ((s % SLOTS_PER_ROW) + 3 >= SLOTS_PER_ROW)
            continue;
        if (isEnvelopeAt(names, s)) {
            ret.push(s + 1);
            s += 3;
        }
    }
    return ret;
}
exports.bankEnvelopes = bankEnvelopes;
// Envelopes and pads for every bank, numbered the way the app numbers bluhand
// slots: bank k (0-based) owns 16k+1..16k+16. So the app needs no bank
// translation for these messages, and every bank page has its controls before
// it is first shown. An envelope's slots never also form a pad.
// Either kind can be switched off (the autoXY and autoEnv settings); with
// envelopes off their slots are free to form pads.
function allControls(bankNames, want) {
    if (want === void 0) { want = { pairs: true, envs: true }; }
    var pairs = [];
    var envs = [];
    bankNames.forEach(function (names, k) {
        var free = names.slice();
        (want.envs ? bankEnvelopes(names) : []).forEach(function (s) {
            envs.push(k * exports.SLOTS_PER_BANK + s);
            for (var i = 0; i < 4; i++)
                free[s - 1 + i] = '';
        });
        (want.pairs ? bankPairs(free) : []).forEach(function (s) {
            pairs.push(k * exports.SLOTS_PER_BANK + s);
        });
    });
    return { pairs: pairs, envs: envs };
}
exports.allControls = allControls;
function allPairs(bankNames) {
    return allControls(bankNames).pairs;
}
exports.allPairs = allPairs;
