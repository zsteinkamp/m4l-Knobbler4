"use strict";
// System module — the connection handshake, device-version reply, and the loose
// Max-side passthroughs (loop / refresh / configure) that were the last things
// left in [v8 router]. Folding this into the entry lets [v8 router] be deleted,
// leaving a single [v8 knobbler] + UI + the I/O objects.
//
// Inbound OSC (via the entry dispatcher):
//   /syn        -> /ack <ver> caps, /sendState 1, + deferred full re-push
//   /ping       -> /pong <ver> caps
//   /connect <ip>:<port> -> [s ---CONFIGURE] host/port for the node sender,
//                           then ctx.loopProbe() (knobbler.ts owns /loop)
//   /btnRefresh -> [s ---REFRESH_LOGIC] 'refresh'
//   /initMenu   -> [s ---REFRESH_LOGIC] 'initMenuOnly'
// Inbound Max message (entry top-level fn -> setDeviceVersion):
//   setDeviceVersion <ver> -> /deviceVersion <ver>
//
// clientVersion/clientCapabilities go through utils saveSetting (the shared
// transient named dict) because [k4-oscBatch] — a separate object — reads them
// to decide batching; that cross-object channel is why they aren't in ctx.
Object.defineProperty(exports, "__esModule", { value: true });
exports.clientAlive = exports.init = exports.setDeviceVersion = exports.routes = void 0;
var k4_config_1 = require("./k4-config");
var utils_1 = require("./utils");
var liveApi_1 = require("./liveApi");
var consts_1 = require("./consts");
var log = (0, utils_1.logFactory)(k4_config_1.default);
// Device capabilities advertised back to the app in /ack and /pong replies.
// 'sym' = the /debug/symbolCount poll route (app gates its symbol-graph UI on
// it, so it never polls a build that lacks the route).
// 'scSwap' = the /swapshortcut{N} [m] route (exchange two device-shortcut
// slots). Must be advertised: without it the app's address would fall through
// to the shorter '/swap' prefix and reach the knobbler-slot swap with no slot.
// 'navEd' = the nav panel edit routes: /nav/renameTrack, /nav/colorTrack
// (k4-visibleTracks) and /nav/renameDevice, /nav/colorChain, /nav/moveDevice
// (k4-tracksDevices).
// 'navDel' = /nav/deleteDevice (k4-tracksDevices). Separate from navEd because
// it is destructive: an app build that predates the route must not offer a
// Delete button that silently does nothing.
// 'cue' = the master cue (preview) volume: /mixer/cue + /mixer/cueDefault
// (k4-sidebarMixer) and mkMap of /mixer/cue (knobblerCore).
// 'kBtn' = a Knobbler slot can be a Momentary/Toggle button between two values
// (knobblerCore setSlotMode/pressSlot, /kindN 'mom'|'tog', /onvalN /offvalN /konN).
// 'kPath' = external clients can bind a Live API parameter path to a slot via
// the /mapN {path} OSC route (knobblerCore mapPath).
// 'aXY' = Auto XY on bluhand: /bxyPairs pads from matching parameter names
// (k4-bluhandXY), toggled by the /autoXY <0|1> setting.
// 'aEnv' = Auto envelopes on bluhand: /bEnvs from ADSR parameter names
// (k4-bluhandXY), toggled by the /autoEnv <0|1> setting.
// 'cpXf' = /currentParam/crossfader <0|1> locks the Current Param slider to
// the master track's crossfader (k4-currentParam).
// 'bPin' = /bPin <0|1> holds bluhand on the device it shows while Knobbler's
// focus moves on (k4-bluhand setPin).
// 'cAct' = /clipActive activates or deactivates a clip (k4-clipView).
var REPLY_CAPS = ' mxr mkMap swap pos focus b2a prog sym scSwap navEd navDel plugWin cue kPages kVar kBtn kPath aXY aEnv cpXf bPin cAct rChn mChn rMap';
// 'push' = this device runs on a Push, which draws its own version of Live's
// colors; the app then draws the same ones (knobbler-native lib/liveColor).
// Push is the only place Max for Live runs besides macOS and Windows, so any
// other os name means Push. Read when asked, not at load.
function replyCaps() {
    var os = max.os;
    var isPush = !!os && os !== 'macintosh' && os !== 'windows';
    return REPLY_CAPS + (isPush ? ' push' : '');
}
var deviceVersion = '';
var synRefreshTask = null;
var ctx = null;
// A /connect can arrive before init(ctx) runs (the app handshakes while the
// device is still initializing — "Live API is not initialized"). Defer the
// loop probe to init in that case instead of dereferencing a null ctx.
var pendingLoopProbe = false;
// When the app last spoke to us. The app pings every 5s, so an app that has
// been silent for CLIENT_TIMEOUT_MS is gone — background work that only exists
// to serve it (the prefetch sweeps) checks clientAlive() and stops.
var CLIENT_TIMEOUT_MS = 15000;
var clientSeenMs = 0;
function clientAlive() {
    return Date.now() - clientSeenMs < CLIENT_TIMEOUT_MS;
}
exports.clientAlive = clientAlive;
function saveClient(val) {
    clientSeenMs = Date.now();
    if (!val) {
        return;
    }
    var parts = val.toString().split(' ');
    (0, utils_1.saveSetting)('clientVersion', parts[0]);
    (0, utils_1.saveSetting)('clientCapabilities', parts.slice(1).join(' '));
}
// Max message from the live.thisdevice version chain ([prepend setDeviceVersion]).
function setDeviceVersion(ver) {
    deviceVersion = ver.toString();
    (0, utils_1.osc)('/deviceVersion', deviceVersion);
}
exports.setDeviceVersion = setDeviceVersion;
// /syn — the app just connected. Reply, ask it to send its state, then fire a
// deferred full re-push: the modules pushed their state at LOAD (before connect,
// while the OSC-out gate was closed) and it was lost. Deferred so /ack settles.
function synAck(val) {
    saveClient(val);
    (0, utils_1.osc)('/ack', deviceVersion + replyCaps());
    // Push /nav/currTrackId immediately after /ack so the app can pre-compute
    // its mixer window and skip rendering the wrong strips. Without this it
    // would arrive at the end of the deferred refresh chain (~seconds later
    // on big sets) while the app sits gated on it. The full re-push fired
    // 150ms later will emit it again via the normal tracksDevices path; that
    // second emit is a no-op for the app (same id).
    var trackId = currTrackId();
    if (trackId !== 0) {
        (0, utils_1.osc)('/nav/currTrackId', trackId);
    }
    (0, utils_1.osc)('/sendState', 1);
    if (!synRefreshTask) {
        // One reusable Task, cancelled + rescheduled — a fresh one per /syn never
        // freed the peer it replaced.
        synRefreshTask = new Task(btnRefresh);
    }
    synRefreshTask.cancel();
    synRefreshTask.schedule(150);
}
// Knobbler's current track id, 0 if it can't be resolved. Goes through
// ctx.focus like every other current-track read (a hardcoded
// 'live_set view selected_track' would report Live's selection even when focus
// is unlocked and pointing elsewhere), and reuses one handle rather than
// building a LiveAPI per /syn.
var trackApi = null;
function currTrackId() {
    if (!ctx) {
        return 0;
    }
    if (!trackApi) {
        trackApi = new LiveAPI(consts_1.noFn, 'live_set');
    }
    var tp = ctx.focus.trackPath();
    if (!tp) {
        return 0;
    }
    trackApi.path = tp;
    return (0, liveApi_1.apiId)(trackApi);
}
function ping(val) {
    saveClient(val);
    (0, utils_1.osc)('/pong', deviceVersion + replyCaps());
}
// /connect <ip>:<port> — configure the node sender's target, then fire the
// feedback-loop probe (knobbler.ts owns the /loop guard).
function connect(val) {
    var parts = val.toString().split(':');
    if (parts.length === 2) {
        outlet(consts_1.OUTLET_CONFIGURE, 'host', parts[0]);
        outlet(consts_1.OUTLET_CONFIGURE, 'port', parseInt(parts[1]));
        // ctx may be null if /connect beat init() (device still initializing) —
        // defer the probe to init() rather than crash.
        if (ctx) {
            ctx.loopProbe();
        }
        else {
            pendingLoopProbe = true;
        }
    }
}
function btnRefresh() {
    outlet(consts_1.OUTLET_REFRESH, 'refresh');
    // Ask the app for its own state too (page, Current Param panel shown and
    // locked), as /syn does: a device that reloaded its code mid-session (dev
    // watcher) otherwise thinks the Current Param panel is hidden and ignores it.
    (0, utils_1.osc)('/sendState', 1);
}
function initMenu() {
    outlet(consts_1.OUTLET_REFRESH, 'initMenuOnly');
}
var routes = [
    { prefix: '/syn', parse: 'val', fn: synAck },
    { prefix: '/ping', parse: 'val', fn: ping },
    { prefix: '/connect', parse: 'val', fn: connect },
    { prefix: '/btnRefresh', parse: 'bare', fn: btnRefresh },
    { prefix: '/initMenu', parse: 'bare', fn: initMenu },
];
exports.routes = routes;
// Wire this module's own utils instance to the orchestrator's OSC sink so the
// handshake replies (/ack, /pong, /sendState, /deviceVersion) are batched too.
function init(c) {
    (0, utils_1.setOscSink)(c.osc);
    ctx = c;
    // Run a loop probe that a pre-init /connect had to defer.
    if (pendingLoopProbe) {
        pendingLoopProbe = false;
        ctx.loopProbe();
    }
}
exports.init = init;
log('reloaded k4-system');
