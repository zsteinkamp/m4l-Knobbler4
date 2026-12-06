"use strict";
// Rack chains (capability `rChn`): the Bluhand "Chains" view. For the rack
// Bluhand is showing, one mixer strip per chain (volume, pan, sends, mute,
// solo) plus the rack's Chain Select parameter. A Drum Rack's return chains
// follow its chains as more strips (no sends), flagged in /rack/chains.
//
// Follows Bluhand's device, not Live's selection: k4-bluhand's
// onParameterChange (the one place that knows the shown device changed, pin
// included) calls ctx.rackChains.deviceChanged.
//
// Observes only while the app has the view on screen (`/rack/view 1|0`), like
// the mixer windows. Every observer is bound BY ID and pooled: a strip slot is
// re-pointed when the rack or its chains change and parked (property '') when
// unused, never torn down, since teardown leaks ~6 symbols per observer (see
// CLAUDE.md, symbol-table interning).
//
// Addresses, device -> app (strip N is the rack's Nth chain, 0-based):
//   /rack/chains        [[name, colorHex, hasOutput, isReturn], ...], chains
//                       then return chains, [] = no rack
//   /rack/numSends      number of return chains (Drum Racks only)
//   /rack/returnColors  ['#rrggbb', ...] for the send sliders
//   /rack/N/vol, volStr, pan, mute, mutedViaSolo, solo, sendK
//   /rack/N/volLock, panLock, sendKLock   1 while a macro controls it (Live
//                       greys it out with a green dot and refuses changes)
//   /rack/hasSel        1 if the rack has a Chain Select (Drum Racks don't)
//   /rack/sel, selStr   Chain Select, normalized 0..1
// app -> device: /rack/view, /rack/sel, /rack/selDefault and the
// /rack/N/{vol,volDefault,pan,panDefault,sendK,sendDefaultK,toggleMute,
// toggleSolo} strip commands, which match what MixerStrip sends.
Object.defineProperty(exports, "__esModule", { value: true });
exports.paramIdFor = exports.deviceChanged = exports.init = exports.routes = void 0;
var k4_config_1 = require("./k4-config");
var utils_1 = require("./utils");
var liveApi_1 = require("./liveApi");
var consts_1 = require("./consts");
var log = (0, utils_1.logFactory)(k4_config_1.default);
var ctx = null;
var state = {
    active: false,
    // The device Bluhand shows (any type); rackId is it when it's a rack.
    deviceId: 0,
    rackId: 0,
    selId: 0,
    // Strips in use: the rack's chains, then its return chains.
    numChains: 0,
    // How many of them are regular chains (the rest are return chains).
    numRegular: 0,
    // True while bind() re-points observers: their bind-time fires carry the
    // new chain's values (wanted) but must not schedule another rebind.
    binding: false,
    strips: [],
    selObs: null,
    chainsObs: null,
    returnsObs: null,
    selPausedUntil: 0,
};
// Non-observing reader, re-pointed by id (numeric: interns nothing).
var rd = null;
function reader(id) {
    if (!rd)
        rd = new LiveAPI(consts_1.noFn, '');
    rd.id = id;
    return rd;
}
function firstId(api, prop) {
    var ids = (0, utils_1.cleanArr)(api.get(prop));
    return ids.length ? ids[0] : 0;
}
function paused(until) {
    return Date.now() < until;
}
// --- Debounced follow-ups (ONE Task each: a Task per event leaks) ----------
var rebindTask = new Task(function () {
    bind();
});
function scheduleRebind() {
    if (state.binding)
        return;
    rebindTask.cancel();
    rebindTask.schedule(50);
}
var listTask = new Task(function () {
    sendChainList();
});
function scheduleList() {
    if (state.binding)
        return;
    listTask.cancel();
    listTask.schedule(50);
}
// --- Strip observers -------------------------------------------------------
function lockOf(paramId) {
    if (!paramId)
        return 0;
    return parseInt(reader(paramId).get('is_enabled')) ? 0 : 1;
}
function strValue(paramId, v) {
    if (!paramId)
        return '';
    var s = reader(paramId).call('str_for_value', (0, utils_1.fixFloat)(v));
    return s ? s.toString() : '';
}
function prefix(strip) {
    return '/rack/' + strip.idx;
}
function makeStrip(idx) {
    var strip = {
        idx: idx,
        chainId: 0,
        volId: 0,
        panId: 0,
        sendIds: [],
        vol: null,
        pan: null,
        mute: null,
        solo: null,
        mutedViaSolo: null,
        name: null,
        color: null,
        sends: [],
        volState: null,
        panState: null,
        sendStates: [],
        pausedUntil: {},
    };
    strip.vol = (0, liveApi_1.obsById)(0, function (args) {
        var a = arrayfromargs(args);
        if (a[0] !== 'value' || paused(strip.pausedUntil.vol || 0))
            return;
        var v = parseFloat(a[1]) || 0;
        (0, utils_1.osc)(prefix(strip) + '/vol', v);
        (0, utils_1.osc)(prefix(strip) + '/volStr', strValue(strip.volId, v));
    });
    strip.volState = (0, liveApi_1.obsById)(0, function (args) {
        if (arrayfromargs(args)[0] !== 'state')
            return;
        (0, utils_1.osc)(prefix(strip) + '/volLock', lockOf(strip.volId));
    });
    strip.panState = (0, liveApi_1.obsById)(0, function (args) {
        if (arrayfromargs(args)[0] !== 'state')
            return;
        (0, utils_1.osc)(prefix(strip) + '/panLock', lockOf(strip.panId));
    });
    strip.pan = (0, liveApi_1.obsById)(0, function (args) {
        var a = arrayfromargs(args);
        if (a[0] !== 'value' || paused(strip.pausedUntil.pan || 0))
            return;
        (0, utils_1.osc)(prefix(strip) + '/pan', parseFloat(a[1]) || 0);
    });
    strip.mute = (0, liveApi_1.obsById)(0, function (args) {
        var a = arrayfromargs(args);
        if (a[0] !== 'mute')
            return;
        (0, utils_1.osc)(prefix(strip) + '/mute', parseInt(a[1]) ? 1 : 0);
    });
    strip.mutedViaSolo = (0, liveApi_1.obsById)(0, function (args) {
        var a = arrayfromargs(args);
        if (a[0] !== 'muted_via_solo')
            return;
        (0, utils_1.osc)(prefix(strip) + '/mutedViaSolo', parseInt(a[1]) ? 1 : 0);
    });
    strip.solo = (0, liveApi_1.obsById)(0, function (args) {
        var a = arrayfromargs(args);
        if (a[0] !== 'solo')
            return;
        (0, utils_1.osc)(prefix(strip) + '/solo', parseInt(a[1]) ? 1 : 0);
    });
    strip.name = (0, liveApi_1.obsById)(0, function (args) {
        var a = arrayfromargs(args);
        if (a[0] === 'name')
            scheduleList();
    });
    strip.color = (0, liveApi_1.obsById)(0, function (args) {
        var a = arrayfromargs(args);
        if (a[0] === 'color')
            scheduleList();
    });
    return strip;
}
function ensureSendObs(strip, k) {
    if (!strip.sends[k]) {
        strip.sends[k] = (0, liveApi_1.obsById)(0, function (args) {
            var a = arrayfromargs(args);
            var key = 'send' + (k + 1);
            if (a[0] !== 'value' || paused(strip.pausedUntil[key] || 0)) {
                return;
            }
            (0, utils_1.osc)(prefix(strip) + '/send' + (k + 1), parseFloat(a[1]) || 0);
        });
    }
    if (!strip.sendStates[k]) {
        strip.sendStates[k] = (0, liveApi_1.obsById)(0, function (args) {
            if (arrayfromargs(args)[0] !== 'state')
                return;
            (0, utils_1.osc)(prefix(strip) + '/send' + (k + 1) + 'Lock', lockOf(strip.sendIds[k]));
        });
    }
    return strip.sends[k];
}
function parkStrip(strip) {
    strip.chainId = 0;
    strip.volId = 0;
    strip.panId = 0;
    strip.sendIds = [];
    (0, liveApi_1.disableObs)(strip.vol);
    (0, liveApi_1.disableObs)(strip.pan);
    (0, liveApi_1.disableObs)(strip.volState);
    (0, liveApi_1.disableObs)(strip.panState);
    (0, liveApi_1.disableObs)(strip.mute);
    (0, liveApi_1.disableObs)(strip.mutedViaSolo);
    (0, liveApi_1.disableObs)(strip.solo);
    (0, liveApi_1.disableObs)(strip.name);
    (0, liveApi_1.disableObs)(strip.color);
    for (var k = 0; k < strip.sends.length; k++) {
        (0, liveApi_1.disableObs)(strip.sends[k]);
        (0, liveApi_1.disableObs)(strip.sendStates[k]);
    }
}
function pointStrip(strip, chainId, numSends) {
    var api = reader(chainId);
    var mixerId = firstId(api, 'mixer_device');
    strip.chainId = chainId;
    strip.volId = 0;
    strip.panId = 0;
    strip.sendIds = [];
    if (mixerId) {
        var mixer = reader(mixerId);
        strip.volId = firstId(mixer, 'volume');
        strip.panId = firstId(mixer, 'panning');
        strip.sendIds = (0, utils_1.cleanArr)(mixer.get('sends')).slice(0, numSends);
    }
    // Each re-point fires the callback with the new chain's current value, which
    // is what pushes the strip to the app. A missing control (MIDI-effect chains
    // have no volume) is parked and reported as no output.
    // The state observers' re-point fire is what sends each lock.
    if (strip.volId) {
        (0, liveApi_1.reArm)(strip.vol, strip.volId, 'value');
        (0, liveApi_1.reArm)(strip.volState, strip.volId, 'state');
    }
    else {
        (0, liveApi_1.disableObs)(strip.vol);
        (0, liveApi_1.disableObs)(strip.volState);
        (0, utils_1.osc)(prefix(strip) + '/volLock', 0);
    }
    if (strip.panId) {
        (0, liveApi_1.reArm)(strip.pan, strip.panId, 'value');
        (0, liveApi_1.reArm)(strip.panState, strip.panId, 'state');
    }
    else {
        (0, liveApi_1.disableObs)(strip.pan);
        (0, liveApi_1.disableObs)(strip.panState);
        (0, utils_1.osc)(prefix(strip) + '/panLock', 0);
    }
    (0, liveApi_1.reArm)(strip.mute, chainId, 'mute');
    (0, liveApi_1.reArm)(strip.mutedViaSolo, chainId, 'muted_via_solo');
    (0, liveApi_1.reArm)(strip.solo, chainId, 'solo');
    (0, liveApi_1.reArm)(strip.name, chainId, 'name');
    (0, liveApi_1.reArm)(strip.color, chainId, 'color');
    for (var k = 0; k < strip.sends.length; k++) {
        if (k >= strip.sendIds.length) {
            (0, liveApi_1.disableObs)(strip.sends[k]);
            (0, liveApi_1.disableObs)(strip.sendStates[k]);
        }
    }
    for (var k = 0; k < strip.sendIds.length; k++) {
        (0, liveApi_1.reArm)(ensureSendObs(strip, k), strip.sendIds[k], 'value');
        (0, liveApi_1.reArm)(strip.sendStates[k], strip.sendIds[k], 'state');
    }
}
// --- Chain list, Chain Select -----------------------------------------------
function sendChainList() {
    var list = [];
    for (var i = 0; i < state.numChains; i++) {
        var strip = state.strips[i];
        var api = reader(strip.chainId);
        var hasAudio = !!strip.volId && !!parseInt(api.get('has_audio_output'));
        list.push([
            (0, utils_1.dequote)(api.get('name').toString()),
            (0, utils_1.colorToString)(api.get('color')),
            hasAudio ? 1 : 0,
            i >= state.numRegular ? 1 : 0,
        ]);
        // MixerStrip reads it per strip, like a track's.
        (0, utils_1.osc)(prefix(strip) + '/hasOutput', hasAudio ? 1 : 0);
    }
    (0, utils_1.osc)('/rack/chains', list);
}
function sendSel(raw) {
    var api = reader(state.selId);
    var min = parseFloat(api.get('min')) || 0;
    var max = parseFloat(api.get('max')) || 1;
    var norm = max > min ? (raw - min) / (max - min) : 0;
    (0, utils_1.osc)('/rack/sel', Math.max(0, Math.min(1, norm)));
    (0, utils_1.osc)('/rack/selStr', strValue(state.selId, raw));
}
function onSel(args) {
    var a = arrayfromargs(args);
    if (a[0] !== 'value' || !state.selId)
        return;
    if (paused(state.selPausedUntil))
        return;
    sendSel(parseFloat(a[1]) || 0);
}
// --- Binding ----------------------------------------------------------------
function parkAll() {
    for (var i = 0; i < state.strips.length; i++)
        parkStrip(state.strips[i]);
    (0, liveApi_1.disableObs)(state.selObs);
    (0, liveApi_1.disableObs)(state.chainsObs);
    (0, liveApi_1.disableObs)(state.returnsObs);
    state.numChains = 0;
    state.numRegular = 0;
    state.selId = 0;
}
function bind() {
    rebindTask.cancel();
    listTask.cancel();
    if (!state.active || !state.rackId) {
        parkAll();
        if (state.active)
            (0, utils_1.osc)('/rack/chains', []);
        return;
    }
    var rack = reader(state.rackId);
    if (!(0, liveApi_1.apiValid)(rack)) {
        state.rackId = 0;
        parkAll();
        (0, utils_1.osc)('/rack/chains', []);
        return;
    }
    state.binding = true;
    var chainIds = (0, utils_1.cleanArr)(rack.get('chains'));
    var returnIds = (0, utils_1.cleanArr)(rack.get('return_chains')).slice(0, consts_1.MAX_SENDS);
    // Drum Racks have no chain_selector at all; check before asking, since
    // getting a missing property logs an error.
    var rackApi = reader(state.rackId);
    state.selId = /\bchain_selector\b/.test(rackApi.info)
        ? firstId(rackApi, 'chain_selector')
        : 0;
    (0, utils_1.osc)('/rack/hasSel', state.selId ? 1 : 0);
    var returnColors = [];
    for (var i = 0; i < returnIds.length; i++) {
        returnColors.push('#' + (0, utils_1.colorToString)(reader(returnIds[i]).get('color')));
    }
    (0, utils_1.osc)('/rack/numSends', returnIds.length);
    (0, utils_1.osc)('/rack/returnColors', returnColors);
    // Grow-only pool, positionally keyed: strip i serves chain i, and the
    // return chains follow the chains.
    var allIds = chainIds.concat(returnIds);
    for (var i = state.strips.length; i < allIds.length; i++) {
        state.strips.push(makeStrip(i));
    }
    for (var i = allIds.length; i < state.strips.length; i++) {
        parkStrip(state.strips[i]);
    }
    state.numChains = allIds.length;
    state.numRegular = chainIds.length;
    // Re-pointing pushes each strip's values; the app caches them whether or not
    // the list has arrived yet, so the order doesn't matter. Return chains get
    // no sends.
    for (var i = 0; i < allIds.length; i++) {
        var sends = i < chainIds.length ? returnIds.length : 0;
        pointStrip(state.strips[i], allIds[i], sends);
    }
    sendChainList();
    // Structure: a chain added/removed/reordered, or a return chain (= a send).
    if (!state.chainsObs)
        state.chainsObs = (0, liveApi_1.obsById)(0, onStructure);
    if (!state.returnsObs)
        state.returnsObs = (0, liveApi_1.obsById)(0, onStructure);
    (0, liveApi_1.reArm)(state.chainsObs, state.rackId, 'chains');
    (0, liveApi_1.reArm)(state.returnsObs, state.rackId, 'return_chains');
    if (state.selId) {
        if (!state.selObs)
            state.selObs = (0, liveApi_1.obsById)(0, onSel);
        (0, liveApi_1.reArm)(state.selObs, state.selId, 'value');
    }
    else {
        (0, liveApi_1.disableObs)(state.selObs);
    }
    state.binding = false;
}
function onStructure(args) {
    var a = arrayfromargs(args);
    if (a[0] !== 'chains' && a[0] !== 'return_chains')
        return;
    scheduleRebind();
}
// --- Entry points -------------------------------------------------------------
// From k4-bluhand: the device Bluhand shows changed (0 = none).
function deviceChanged(deviceId) {
    if (deviceId === state.deviceId)
        return;
    state.deviceId = deviceId;
    var rackId = 0;
    if (deviceId) {
        var api = reader(deviceId);
        if (/\bcan_have_chains\b/.test(api.info) && +api.get('can_have_chains')) {
            rackId = deviceId;
        }
    }
    if (rackId === state.rackId)
        return;
    state.rackId = rackId;
    if (state.active)
        bind();
}
exports.deviceChanged = deviceChanged;
function setView(val) {
    var next = !!parseInt(val);
    if (next === state.active) {
        // Re-shown after a reconnect: push everything again.
        if (next)
            bind();
        return;
    }
    state.active = next;
    bind();
}
function setSel(val) {
    if (!state.selId)
        return;
    var api = reader(state.selId);
    var min = parseFloat(api.get('min')) || 0;
    var max = parseFloat(api.get('max')) || 1;
    var norm = Math.max(0, Math.min(1, parseFloat(val) || 0));
    var raw = min + norm * (max - min);
    state.selPausedUntil = Date.now() + consts_1.PAUSE_MS;
    api.set('value', raw);
    (0, utils_1.osc)('/rack/selStr', strValue(state.selId, raw));
}
function selDefault() {
    if (!state.selId)
        return;
    var api = reader(state.selId);
    api.set('value', parseFloat(api.get('default_value')) || 0);
    state.selPausedUntil = 0;
    sendSel(parseFloat(api.get('value')) || 0);
}
// `key` names the control both for echo suppression and on the wire
// ('vol', 'pan', 'send1'…).
function setParam(strip, key, paramId, val) {
    if (!paramId)
        return;
    strip.pausedUntil[key] = Date.now() + consts_1.PAUSE_MS;
    var v = parseFloat(val) || 0;
    reader(paramId).set('value', v);
    if (key === 'vol')
        (0, utils_1.osc)(prefix(strip) + '/volStr', strValue(paramId, v));
}
function resetParam(strip, key, paramId) {
    if (!paramId)
        return;
    var api = reader(paramId);
    var v = parseFloat(api.get('default_value')) || 0;
    api.set('value', v);
    // The app moved nothing, so it needs the result.
    strip.pausedUntil[key] = 0;
    (0, utils_1.osc)(prefix(strip) + '/' + key, v);
    if (key === 'vol')
        (0, utils_1.osc)(prefix(strip) + '/volStr', strValue(paramId, v));
}
function toggleMute(strip) {
    var api = reader(strip.chainId);
    api.set('mute', parseInt(api.get('mute')) ? 0 : 1);
}
var songApi = null;
// Like a track's solo: exclusive when Live's Exclusive Solo preference is on,
// which here means among this rack's chains, or among its return chains.
function toggleSolo(strip) {
    var next = parseInt(reader(strip.chainId).get('solo')) ? 0 : 1;
    if (next) {
        if (!songApi)
            songApi = new LiveAPI(consts_1.noFn, 'live_set');
        var exclusive = parseInt(songApi.get('exclusive_solo')) === 1;
        if (exclusive) {
            var isReturn = strip.idx >= state.numRegular;
            var from = isReturn ? state.numRegular : 0;
            var to = isReturn ? state.numChains : state.numRegular;
            for (var i = from; i < to; i++) {
                var other = state.strips[i];
                if (other !== strip)
                    reader(other.chainId).set('solo', 0);
            }
        }
    }
    reader(strip.chainId).set('solo', next);
}
var SEND_RE = /^send(Default)?(\d+)$/;
// /rack/<sub> and /rack/<N>/<sub>
function rackCmd(address, val) {
    var parts = address.split('/'); // ['', 'rack', '3', 'vol']
    if (parts[2] === 'view')
        return setView(val);
    if (parts[2] === 'sel')
        return setSel(val);
    if (parts[2] === 'selDefault')
        return selDefault();
    var idx = parseInt(parts[2]);
    if (isNaN(idx) || idx < 0 || idx >= state.numChains)
        return;
    var strip = state.strips[idx];
    if (!(0, liveApi_1.apiValid)(reader(strip.chainId)))
        return;
    var sub = parts[3];
    var m = SEND_RE.exec(sub);
    if (m) {
        var key = 'send' + m[2];
        var id = strip.sendIds[parseInt(m[2]) - 1] || 0;
        if (m[1])
            resetParam(strip, key, id);
        else
            setParam(strip, key, id, val);
        return;
    }
    switch (sub) {
        case 'vol':
            return setParam(strip, 'vol', strip.volId, val);
        case 'pan':
            return setParam(strip, 'pan', strip.panId, val);
        case 'volDefault':
            return resetParam(strip, 'vol', strip.volId);
        case 'panDefault':
            return resetParam(strip, 'pan', strip.panId);
        case 'toggleMute':
            return toggleMute(strip);
        case 'toggleSolo':
            return toggleSolo(strip);
    }
}
// The Live parameter id behind a Chains view address, for mapping it to a
// Knobbler slot: /rack/sel, /rack/<N>/vol, pan, sendK or mute (the chain's
// activator). 0 when the address names nothing mappable. Read from the rack
// itself, not the strips: by the time a Knobbler slot is tapped the app has
// left Bluhand, the Chains view has stopped observing, and the strips are
// parked. Bluhand still shows the rack, so rackId is still current.
function paramIdFor(address) {
    if (!state.rackId)
        return 0;
    var rack = reader(state.rackId);
    if (!(0, liveApi_1.apiValid)(rack))
        return 0;
    var parts = String(address).split('/'); // ['', 'rack', '3', 'vol']
    if (parts[2] === 'sel') {
        return /\bchain_selector\b/.test(rack.info)
            ? firstId(rack, 'chain_selector')
            : 0;
    }
    var idx = parseInt(parts[2]);
    // Same order as bind(): the chains, then the return chains.
    var chainIds = (0, utils_1.cleanArr)(rack.get('chains')).concat((0, utils_1.cleanArr)(rack.get('return_chains')).slice(0, consts_1.MAX_SENDS));
    if (isNaN(idx) || idx < 0 || idx >= chainIds.length)
        return 0;
    var mixerId = firstId(reader(chainIds[idx]), 'mixer_device');
    if (!mixerId)
        return 0;
    var mixer = reader(mixerId);
    var sub = parts[3];
    if (sub === 'vol')
        return firstId(mixer, 'volume');
    if (sub === 'pan')
        return firstId(mixer, 'panning');
    if (sub === 'mute')
        return firstId(mixer, 'chain_activator');
    var m = SEND_RE.exec(sub);
    if (m && !m[1])
        return (0, utils_1.cleanArr)(mixer.get('sends'))[parseInt(m[2]) - 1] || 0;
    return 0;
}
exports.paramIdFor = paramIdFor;
function init(c) {
    (0, utils_1.setOscSink)(c.osc); // own utils instance -> shared batch buffer (see CLAUDE.md)
    ctx = c;
}
exports.init = init;
log('reloaded k4-rackChains');
var routes = [
    { prefix: '/rack/', parse: 'custom', fn: rackCmd, coalesce: true },
];
exports.routes = routes;
