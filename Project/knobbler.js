"use strict";
// [v8 knobbler] — the consolidated entry node. Receives OSC from [udpreceive]
// and dispatches by prefix to feature-module handlers via direct function calls
// (replacing the old [v8 router]'s outlet fan-out). Feature modules each export
// a `routes` table (the well-defined interface) and an optional `init`.
//
// This is now the only [v8] object: every feature module + the connection
// handshake (k4-system) is folded in, and [v8 router] has been deleted. The
// only siblings left are the UI and the I/O objects ([udpsend]/[udpreceive]/
// [k4-oscBatch]/[k4-discovery]).
var k4_config_1 = require("./k4-config");
var utils_1 = require("./utils");
var consts_1 = require("./consts");
var bluhand = require("./k4-bluhand");
var focus = require("./k4-focus");
var pluginWindow = require("./k4-pluginWindow");
var rackChains = require("./k4-rackChains");
var currentParam = require("./k4-currentParam");
var multiMixer = require("./k4-multiMixer");
var sidebarMixer = require("./k4-sidebarMixer");
var clipView = require("./k4-clipView");
var visibleTracks = require("./k4-visibleTracks");
var tracksDevices = require("./k4-tracksDevices");
var KnobblerCore = require("./knobblerCore");
var settings = require("./k4-settings");
var shortcuts = require("./k4-shortcuts");
var system = require("./k4-system");
var dbg = require("./k4-debug");
var oscBatch = require("./k4-oscBatch");
// The entry's own utils instance routes through the in-process batch buffer.
// Each feature module wires its own utils the same way in init() via ctx.osc —
// require() gives every file a separate utils instance, so the sink can't be set
// once globally (same reason siblings are reached through ctx, not imports).
(0, utils_1.setOscSink)(oscBatch.send);
autowatch = 1;
inlets = 1;
// Entry outlet map (see consts): 0 = OSC out (-> gate -> node.script), 1 =
// knobblerCore knob-slot bpatcher messages, 2 = shortcut name -> UI,
// 3 = ---REFRESH_LOGIC, 4 = ---PAGE, 5 = ---CONFIGURE (node sender target).
outlets = 6;
var log = (0, utils_1.logFactory)(k4_config_1.default);
// Orchestrator context handed to each module's init(ctx). The entry owns the
// live singletons; modules reach siblings through ctx (not direct imports —
// require() doesn't share module state across files in [v8]).
var ctx = {
    osc: oscBatch.send,
    knobbler: { bkMap: KnobblerCore.bkMap, bkMapPath: KnobblerCore.bkMapPath },
    sidebar: { sidebarMeters: sidebarMixer.sidebarMeters },
    pluginWindow: { deviceChanged: pluginWindow.deviceChanged },
    rackChains: {
        deviceChanged: rackChains.deviceChanged,
        paramIdFor: rackChains.paramIdFor,
    },
    gotoDevice: bluhand.gotoDevice,
    gotoTrack: bluhand.gotoTrack,
    focus: {
        trackPath: focus.trackPath,
        devicePath: focus.devicePath,
        isLocked: focus.isLocked,
        selectTrack: focus.selectTrack,
        selectDevice: focus.selectDevice,
        onChange: focus.onChange,
    },
    notifyVisibleTracks: function () {
        clipView.visibleTracks();
        multiMixer.visibleTracks();
    },
    loopProbe: sendLoopProbe,
    clientAlive: system.clientAlive,
    settings: {
        get: settings.get,
        set: settings.set,
        legacyGet: settings.legacyGet,
    },
};
// Patcher sends [settingsDictName ---settingsDict( on load (before init) — the
// resolved per-instance dict name. Open it once.
function settingsDictName(name) {
    settings.open(name.toString());
    settings.openLegacy(); // bridge old shared [dict settingsDict] for pre-[v8] sets
}
// The device port (from the port field, on load) — the OLD per-instance key
// prefix for the legacy settingsDict (e.g. 2346 -> "2346_xyPairs").
function legacyPort(port) {
    settings.setLegacyPrefix(port);
}
// Forward the device's dict prefix to the shared utils instance. One call
// serves every folded-in module — require() caches utils within one [v8], so
// the per-module setDictPrefix forwarding hack is gone.
function setDictPrefix(prefix) {
    (0, utils_1.setDictPrefix)(prefix);
}
// The Max UI "Meters" checkbox (chkMeters -> [sidebarMeters $1]) sends this
// Max message to the entry; forward it to the sidebar mixer.
function sidebarMeters(val) {
    sidebarMixer.sidebarMeters(val);
}
// The Max UI "Plug-in Windows" checkbox (chkPluginWindows -> [pluginWindows $1])
// sends this Max message to the entry; same handler the app's OSC route uses.
function pluginWindows(val) {
    pluginWindow.setEnabled(val);
}
// Debug checkbox in the patcher sends `debug 1` / `debug 0` to the entry; toggle
// both inbound (here) and outbound (oscBatch) OSC debug logging.
var debugIn = false;
function debug(val) {
    debugIn = !!val;
    oscBatch.setDebug(!!val);
}
// Log an inbound OSC message: `OSC IN <bytes> <address> <value>`. Inbound
// arrives as parsed atoms (no raw bytes), so re-encode with buildOscPacket to
// report the wire size — matching how the OUT side counts bytes. No transport
// field (that's an output-only concept). Debug-gated, so the re-encode is free
// when off.
function logIn(address, value) {
    var vs = value;
    if (typeof vs === 'object' && vs !== null)
        vs = JSON.stringify(vs);
    var bytes = (0, utils_1.buildOscPacket)(address, value).length;
    log('OSC IN ' + bytes + ' ' + address + ' ' + vs);
}
// Page changes drive meter flushing in both mixer modules AND switch the
// device's page UI (---PAGE), the latter formerly the router's pageHandler.
function pageDispatch(address) {
    var pageName = address.split('/')[2];
    KnobblerCore.showLegacyPage(pageName);
    multiMixer.page(pageName);
    sidebarMixer.page(pageName);
    outlet(consts_1.OUTLET_PAGE, 'page', pageName);
}
// Max message from the live.thisdevice version chain ([prepend setDeviceVersion]
// -> entry inlet). Selector matches this top-level fn, so Max calls it directly.
function setDeviceVersion(ver) {
    system.setDeviceVersion(ver);
}
// Max message from a legacy N_shortcutPath blob param (the 8 carry-forward
// params fire on load). The textedit emits its restored value as `text <path…>`,
// and LiveAPI paths contain spaces, so it arrives as: slot, "text", word, word…
// Drop the "text" selector and rejoin the rest into the full path.
function legacyShortcutPath() {
    var args = arrayfromargs(arguments);
    var slot = parseInt(args[0]);
    var parts = args.slice(1);
    if (parts.length && parts[0] === 'text') {
        parts = parts.slice(1);
    }
    shortcuts.legacyShortcutPath(slot, parts.join(' '));
}
// Max message from the device-side shortcut bpatcher's unmap [X] button:
// `unmap <slot>` via [r ---toShortcuts]. The receiver was dropped when
// k4-shortcuts was folded into the entry. (App-side unmap comes through the
// /unmapshortcut OSC route; both land in shortcuts.unmap.)
function unmap(slot) {
    shortcuts.unmap(slot);
}
// Native UI sends that used to go straight to [udpsend] as bare OSC — the page
// tabs (/page/X) and /loop. Now tapped off the ---UDPSEND bus and routed here
// (---UDPSEND -> [prepend udpSend] -> entry) so they ship through the node
// sender like everything else, letting [udpsend] be removed. First arg is the
// OSC address; the rest (if any — these are currently all bare) is the value.
function udpSend() {
    var args = arrayfromargs(arguments);
    var address = String(args[0]);
    if (args.length === 1) {
        oscBatch.send(address, undefined); // no-arg packet
    }
    else if (args.length === 2) {
        oscBatch.send(address, args[1]);
    }
    else {
        oscBatch.send(address, args.slice(1));
    }
}
// Feedback-loop guard, fully in JS (replaces the native /loop patcher cluster).
// k4-system.connect() calls ctx.loopProbe() once host:port is configured: we
// clear any prior block and ping /loop to that target. If output host:port ==
// our own [udpreceive], the ping echoes straight back and arrives as inbound
// /loop (loopDetected) — proof of a self-send loop — so we block all output to
// stop the storm. A clean probe (no echo) leaves output enabled; the next
// /connect re-probes. The probe ping goes out while unblocked, so it's never
// dropped by its own guard.
function sendLoopProbe() {
    oscBatch.setOutputBlocked(false);
    oscBatch.send('/loop', undefined); // bare OSC, no arg
}
function loopDetected() {
    oscBatch.setOutputBlocked(true);
    log('feedback loop: output host:port == input — output blocked until reconnect');
}
// App-side diagnostic channel: the app sends /debug/log <string> and it lands
// in the Max console as `[app] <string>`. Useful for surfacing lifecycle or
// state-change events from a prod build of the app where dev logs aren't
// reachable. No app-side caller is wired up by default — add `OscSend(
// '/debug/log', [...])` from any component when investigating something.
function debugLog(val) {
    log('[app] ' + String(val));
}
// Measured cost of the background prefetch sweeps (see sweep.ts): busy ms, wall
// ms, units read/sent and the idle chosen, per module. The answer to "what does
// this cost on a real set?" without guessing.
function debugPrefetch() {
    (0, utils_1.osc)('/debug/prefetch', {
        mixer: multiMixer.prefetchStats(),
        clips: clipView.prefetchStats(),
    });
}
// Routes owned by the entry itself (fan-outs that touch multiple modules).
var entryRoutes = [
    { prefix: '/page/', parse: 'custom', fn: pageDispatch },
    { prefix: '/loop', parse: 'bare', fn: loopDetected },
    { prefix: '/debug/log', parse: 'val', fn: debugLog },
    { prefix: '/debug/prefetch', parse: 'bare', fn: debugPrefetch },
];
// knobblerCore (the former [v8 knobbler4]) — OSC routes.
var knobblerRoutes = [
    { prefix: '/val', parse: 'slotVal', fn: KnobblerCore.val, coalesce: true },
    { prefix: '/unmap', parse: 'slot', fn: KnobblerCore.unmap },
    // Map a Live API parameter path to slot N for external/scripting clients.
    { prefix: '/map', parse: 'slotVal', fn: KnobblerCore.mapPath },
    { prefix: '/xyJoin', parse: 'val', fn: KnobblerCore.xyJoin },
    { prefix: '/xySplit', parse: 'val', fn: KnobblerCore.xySplit },
    { prefix: '/defaultval', parse: 'slot', fn: KnobblerCore.setDefault },
    { prefix: '/default val', parse: 'slot', fn: KnobblerCore.setDefault },
    { prefix: '/track', parse: 'slot', fn: KnobblerCore.gotoTrackFor },
    { prefix: '/mkMap', parse: 'slotVal', fn: KnobblerCore.mkMap },
    { prefix: '/swap', parse: 'slotVal', fn: KnobblerCore.swap },
    // Pages (CAPABILITY kPages). anything() only sees the first OSC argument, so
    // the multi-argument ones take a JSON array string.
    { prefix: '/kMove', parse: 'val', fn: KnobblerCore.moveCells },
    { prefix: '/kPageAdd', parse: 'val', fn: KnobblerCore.addPage },
    { prefix: '/kPageRename', parse: 'val', fn: KnobblerCore.renamePage },
    { prefix: '/kPageOrder', parse: 'val', fn: KnobblerCore.setPageOrder },
    { prefix: '/kShow', parse: 'val', fn: KnobblerCore.showPage },
    // Button mode (CAPABILITY kBtn): set a slot's Fader/Momentary/Toggle mode +
    // on/off values, and press a mom/tog button.
    { prefix: '/kMode', parse: 'val', fn: KnobblerCore.setSlotMode },
    { prefix: '/kBtn', parse: 'val', fn: KnobblerCore.pressSlot },
];
// Max-message handlers. These arrive as selectors on the entry inlet, not OSC.
//
// From the 32 hidden legacy knob-slot bpatchers, which now only IMPORT a set
// saved before v61 (see "Legacy importers" in knobblerCore; remove after
// 2028-05-21).
function setMin(slot, val) {
    KnobblerCore.importLegacyMin(slot, val);
}
function setMax(slot, val) {
    KnobblerCore.importLegacyMax(slot, val);
}
function setPath(slot, paramPath) {
    KnobblerCore.importLegacyPath(slot, paramPath);
}
function setCustomName(slot, args) {
    KnobblerCore.importLegacyCustomName(slot, args);
}
function clearCustomName(_slot) {
    // An empty legacy name has nothing to import.
}
// From the 16 Knobbler view bpatchers, by position on the page showing.
function viewMin(pos, val) {
    KnobblerCore.viewMin(pos, val);
}
function viewMax(pos, val) {
    KnobblerCore.viewMax(pos, val);
}
function viewName(pos, name) {
    KnobblerCore.viewName(pos, name);
}
function viewClearName(pos) {
    KnobblerCore.viewClearName(pos);
}
function viewUnmap(pos) {
    KnobblerCore.viewUnmap(pos);
}
// From the device's Knobbler page menu.
function uiPage(idx) {
    KnobblerCore.uiPageSelect(idx);
}
// Load-chain trigger (was [v8 knobbler4]'s initAll).
function initAll() {
    KnobblerCore.initAll(ctx);
    KnobblerCore.refresh();
}
// --- Route table (merged from every migrated module) -----------------------
var ROUTES = [].concat(bluhand.routes, focus.routes, pluginWindow.routes, rackChains.routes, currentParam.routes, multiMixer.routes, sidebarMixer.routes, clipView.routes, visibleTracks.routes, tracksDevices.routes, shortcuts.routes, system.routes, dbg.routes, knobblerRoutes, entryRoutes);
ROUTES.sort(function (a, b) { return (a.prefix.length > b.prefix.length ? -1 : 1); });
function getSlotNum(prefix, address) {
    var matches = address.substring(prefix.length).match(/^\d+/);
    return matches ? parseInt(matches[0]) : null;
}
function callRoute(route, address, value) {
    switch (route.parse) {
        case 'bare':
            return route.fn();
        case 'val':
            return route.fn(value);
        case 'slot':
            return route.fn(getSlotNum(route.prefix, address));
        case 'slotVal':
            return route.fn(getSlotNum(route.prefix, address), value);
        case 'custom':
            return route.fn(address, value);
    }
}
// --- Inbound coalescing (leading-edge, ported from router) -----------------
// Leading-edge window: first message dispatches instantly; rapid follow-ups to
// the same address coalesce to one trailing flush per window. Bounds the
// sustained-motion update rate (~1/window) and thus recorded automation density.
// 8ms (~125Hz) balances dense automation against inbound .set() churn on large
// sets. (Periodic ~500ms recording gaps turned out to be tablet WiFi power-save,
// independent of this window — wire the tablet for gap-free dense automation.)
var COALESCE_MS = 8;
var coalesceEntries = {};
function makeCoalesceDeferred(entry) {
    return function () {
        entry.task = null;
        entry.lastSentTime = Date.now();
        callRoute(entry.route, entry.address, entry.val);
    };
}
function dispatchCoalesced(route, address, val) {
    var now = Date.now();
    var entry = coalesceEntries[address];
    if (!entry) {
        var e = {
            route: route,
            address: address,
            val: val,
            lastSentTime: now,
            task: null,
            deferredFn: null,
        };
        e.deferredFn = makeCoalesceDeferred(e);
        coalesceEntries[address] = e;
        callRoute(route, address, val);
        return;
    }
    if (now - entry.lastSentTime >= COALESCE_MS) {
        if (entry.task) {
            entry.task.cancel();
            entry.task.freepeer();
            entry.task = null;
        }
        entry.val = val;
        entry.lastSentTime = now;
        callRoute(route, address, val);
        return;
    }
    entry.val = val;
    if (!entry.task) {
        var delay = entry.lastSentTime + COALESCE_MS - now;
        entry.task = new Task(entry.deferredFn);
        entry.task.schedule(delay);
    }
}
// --- Dispatch core ---------------------------------------------------------
function dispatch(address, value) {
    for (var _i = 0, ROUTES_1 = ROUTES; _i < ROUTES_1.length; _i++) {
        var route = ROUTES_1[_i];
        if (address.indexOf(route.prefix) === 0) {
            if (route.coalesce) {
                return dispatchCoalesced(route, address, value);
            }
            return callRoute(route, address, value);
        }
    }
    // Unmatched: ignore (no router fallback remains — every address the app
    // sends is covered by a route above).
}
function anything(value) {
    var address = messagename;
    if (debugIn) {
        logIn(address, value);
    }
    if (address === '/batch') {
        try {
            var batch = JSON.parse(value);
            var keys = Object.keys(batch);
            for (var i = 0; i < keys.length; i++) {
                dispatch(keys[i], batch[keys[i]]);
            }
        }
        catch (e) {
            log('bad inbound /batch: ' + e);
        }
        return;
    }
    dispatch(address, value);
}
// --- Lifecycle -------------------------------------------------------------
// Called from live.thisdevice on load and from the ---REFRESH chain. Each
// migrated module's init() is idempotent and re-pushes its state.
var initialized = false;
function init() {
    initialized = true;
    system.init(ctx);
    focus.init(ctx);
    // Before bluhand: its device observers fire on init and call through to
    // ctx.pluginWindow, which needs its persisted setting already loaded.
    pluginWindow.init(ctx);
    rackChains.init(ctx);
    bluhand.init(ctx);
    currentParam.init(ctx);
    multiMixer.init(ctx);
    sidebarMixer.init(ctx);
    clipView.init(ctx);
    visibleTracks.init(ctx);
    tracksDevices.init(ctx);
    shortcuts.init(ctx);
    dbg.init(ctx);
    KnobblerCore.initAll(ctx); // idempotent slot setup
    KnobblerCore.refresh(); // re-push slot names/values/xy state
}
log('reloaded knobbler');
// Autowatch reloads this file (on any compiled change, see
// scripts/touchEntry.js) into a fresh context, and Max calls no init() then:
// the device would receive but send nothing. So a reload re-runs the same
// refresh chain /btnRefresh does. On a device's first load live.thisdevice
// runs init() well within the delay, and before Live's API is up there is
// nothing to refresh, so this fires only after a reload.
var reloadTask = new Task(function () {
    if (initialized)
        return;
    try {
        var song = new LiveAPI(function () { }, 'live_set');
        if (!song || String(song.id) === '0')
            return;
    }
    catch (e) {
        return;
    }
    log('reload: refreshing');
    outlet(consts_1.OUTLET_REFRESH, 'refresh');
});
reloadTask.schedule(1500);
// NOTE: required boilerplate so tsc emits valid CommonJS for the [v8] object.
var module = {};
module.exports = {};
