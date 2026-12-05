"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.init = exports.routes = void 0;
var utils_1 = require("./utils");
var liveApi_1 = require("./liveApi");
var k4_config_1 = require("./k4-config");
var consts_1 = require("./consts");
var log = (0, utils_1.logFactory)(k4_config_1.default);
// Orchestrator context (set in init) — its notifyVisibleTracks() fans a
// track-list change out to the consumers (clip/mixer) + the notify outlet.
var ctx = null;
// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
var scratchApi = null;
var visibleTracksWatcher = null;
var returnTracksWatcher = null;
var trackList = [];
// In Live a track must be SELECTED to rename or recolor it, so a single pair of
// path-following observers on the selected track catches every user edit — no
// need for per-track observers (which would also push N instances toward Live's
// observer ceiling in multiplayer). The visible_tracks / return_tracks watchers
// cover list membership and folding.
var selTrackNameApi = null;
var selTrackColorApi = null;
var selTrackDevicesApi = null;
var trackUpdateDebounceTask = null;
function ensureApis() {
    if (!scratchApi)
        scratchApi = new LiveAPI(consts_1.noFn, 'live_set');
}
// ---------------------------------------------------------------------------
// Track List Builder
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Rack chains in the mixer
// ---------------------------------------------------------------------------
// Live's mixer can unfold a track's rack into one strip per chain (the track's
// is_showing_chains), and a rack inside a chain the same way (that rack's
// is_showing_chains). For an app with CAPABILITY_MIXER_CHAINS those chains are
// listed right after their owner as TYPE_CHAIN rows whose parentId is the
// owner, so the app draws them like a group's children; a Drum Rack's return
// chains follow its chains. Nothing in visible_tracks changes when chains are
// shown, so the list keeps its own watches (see rebindWatches).
// Non-observing reader for the chain walk; scratchApi belongs to the outer
// track loop.
var chainApi = null;
function chainReader(id) {
    if (!chainApi)
        chainApi = new LiveAPI(consts_1.noFn, '');
    chainApi.id = id;
    return chainApi;
}
// The rack a track or chain unfolds: its first device that can show chains.
function showableRack(ownerId) {
    var devices = (0, utils_1.cleanArr)(chainReader(ownerId).get('devices'));
    for (var i = 0; i < devices.length; i++) {
        var api = chainReader(devices[i]);
        if (api.type === 'RackDevice' && +api.get('can_show_chains')) {
            return devices[i];
        }
    }
    return 0;
}
// Watches collected while building, bound by rebindWatches: [id, property].
var watchList = [];
function appendChains(ret, ownerId, rackId) {
    watchList.push([rackId, 'chains'], [rackId, 'return_chains']);
    var rack = chainReader(rackId);
    var ids = (0, utils_1.cleanArr)(rack.get('chains')).concat((0, utils_1.cleanArr)(rack.get('return_chains')));
    for (var i = 0; i < ids.length; i++) {
        var id = ids[i];
        var api = chainReader(id);
        var entry = {
            id: id,
            type: consts_1.TYPE_CHAIN,
            name: (0, utils_1.truncate)((0, utils_1.dequote)(api.get('name').toString()), consts_1.MAX_NAME_LEN),
            color: (0, utils_1.colorToString)(api.get('color').toString()),
            path: api.unquotedpath,
            parentId: ownerId,
        };
        ret.push(entry);
        watchList.push([id, 'name'], [id, 'color'], [id, 'devices']);
        var nested = showableRack(id);
        if (nested) {
            entry.canShowChains = true;
            watchList.push([nested, 'is_showing_chains']);
            if (+chainReader(nested).get('is_showing_chains')) {
                appendChains(ret, id, nested);
            }
        }
    }
}
function buildTrackList() {
    var ret = [];
    var withChains = (0, utils_1.clientHasCap)(consts_1.CAPABILITY_MIXER_CHAINS);
    watchList = [];
    // visible tracks (respects group folding)
    scratchApi.path = 'live_set';
    var trackIds = (0, utils_1.cleanArr)(scratchApi.get('visible_tracks'));
    for (var _i = 0, trackIds_1 = trackIds; _i < trackIds_1.length; _i++) {
        var id = trackIds_1[_i];
        scratchApi.id = id;
        var isFoldable = parseInt(scratchApi.get('is_foldable').toString());
        var parentId = (0, utils_1.cleanArr)(scratchApi.get('group_track'))[0] || 0;
        var entry = {
            id: id,
            type: isFoldable ? consts_1.TYPE_GROUP : consts_1.TYPE_TRACK,
            name: (0, utils_1.truncate)(scratchApi.get('name').toString(), consts_1.MAX_NAME_LEN),
            color: (0, utils_1.colorToString)(scratchApi.get('color').toString()),
            path: scratchApi.unquotedpath,
            parentId: parentId,
        };
        ret.push(entry);
        if (withChains && !isFoldable && +scratchApi.get('can_show_chains')) {
            entry.canShowChains = true;
            watchList.push([id, 'is_showing_chains']);
            if (+scratchApi.get('is_showing_chains')) {
                var rackId = showableRack(id);
                if (rackId)
                    appendChains(ret, id, rackId);
            }
        }
    }
    // return tracks
    scratchApi.path = 'live_set';
    var returnIds = (0, utils_1.cleanArr)(scratchApi.get('return_tracks'));
    for (var _a = 0, returnIds_1 = returnIds; _a < returnIds_1.length; _a++) {
        var id = returnIds_1[_a];
        scratchApi.id = id;
        ret.push({
            id: id,
            type: consts_1.TYPE_RETURN,
            name: (0, utils_1.truncate)(scratchApi.get('name').toString(), consts_1.MAX_NAME_LEN),
            color: (0, utils_1.colorToString)(scratchApi.get('color').toString()),
            path: scratchApi.unquotedpath,
            parentId: 0,
        });
    }
    // master track
    scratchApi.path = 'live_set';
    var mainId = (0, utils_1.cleanArr)(scratchApi.get('master_track'))[0];
    scratchApi.id = mainId;
    ret.push({
        id: mainId,
        type: consts_1.TYPE_MAIN,
        name: (0, utils_1.truncate)(scratchApi.get('name').toString(), consts_1.MAX_NAME_LEN),
        color: (0, utils_1.colorToString)(scratchApi.get('color').toString()),
        path: scratchApi.unquotedpath,
        parentId: 0,
    });
    return ret;
}
// ---------------------------------------------------------------------------
// Send
// ---------------------------------------------------------------------------
function sendVisibleTracks() {
    // Send to app via chunked OSC
    var items = trackList.map(function (t) {
        return [
            t.type,
            t.id,
            t.name,
            t.color,
            null,
            null,
            t.parentId,
            t.canShowChains ? 1 : 0,
        ];
    });
    (0, utils_1.osc)('/visibleTracks', items);
    // Write to shared dict, then notify mixer/clips
    (0, utils_1.setVisibleTracks)(trackList);
    ctx.notifyVisibleTracks();
}
// ---------------------------------------------------------------------------
// Selected-track name/color observers
// ---------------------------------------------------------------------------
function findTrack(id) {
    for (var i = 0; i < trackList.length; i++) {
        if (trackList[i].id === id)
            return trackList[i];
    }
    return null;
}
// Fires on name edits of the selected track AND on selection changes (the
// path-following observer re-resolves). The change guard makes a mere selection
// change a no-op; only a real rename re-sends.
function onSelTrackNameChange(args) {
    if (args[0] !== 'name')
        return;
    var t = findTrack((0, liveApi_1.apiId)(selTrackNameApi));
    if (!t)
        return;
    var newName = (0, utils_1.truncate)((0, utils_1.dequote)(args[1].toString()), consts_1.MAX_NAME_LEN);
    if (t.name === newName)
        return;
    t.name = newName;
    scheduleTrackUpdate();
}
function onSelTrackColorChange(args) {
    if (args[0] !== 'color')
        return;
    var t = findTrack((0, liveApi_1.apiId)(selTrackColorApi));
    if (!t)
        return;
    var newColor = (0, utils_1.colorToString)(args[1].toString());
    if (t.color === newColor)
        return;
    t.color = newColor;
    scheduleTrackUpdate();
}
function scheduleTrackUpdate() {
    if (!trackUpdateDebounceTask) {
        trackUpdateDebounceTask = new Task(function () {
            sendVisibleTracks();
        });
    }
    trackUpdateDebounceTask.cancel();
    trackUpdateDebounceTask.schedule(50);
}
// ---------------------------------------------------------------------------
// Watchers
// ---------------------------------------------------------------------------
function rebuild() {
    ensureApis();
    trackList = buildTrackList();
    rebindWatches();
    sendVisibleTracks();
}
function onVisibleTracksChange(args) {
    if (args[0] !== 'visible_tracks')
        return;
    rebuild();
}
function onReturnTracksChange(args) {
    if (args[0] !== 'return_tracks')
        return;
    rebuild();
}
// Chain watches: owners' is_showing_chains, shown racks' chains and
// return_chains, and each listed chain's name, color and devices (a rack added
// to a chain makes it unfoldable). One pool, grow-only, re-pointed by id and
// parked, never torn down (teardown leaks symbols; see CLAUDE.md). Any real
// change rebuilds the list; re-pointing fires each callback once with the
// current value, which `binding` ignores.
var chainWatches = [];
var binding = false;
var rebuildTask = null;
function scheduleRebuild() {
    if (binding)
        return;
    if (!rebuildTask) {
        rebuildTask = new Task(function () {
            rebuild();
        });
    }
    rebuildTask.cancel();
    rebuildTask.schedule(50);
}
function onChainWatch(args) {
    if (binding || args[0] === 'id')
        return;
    scheduleRebuild();
}
function rebindWatches() {
    binding = true;
    for (var i = chainWatches.length; i < watchList.length; i++) {
        chainWatches.push((0, liveApi_1.obsById)(0, onChainWatch));
    }
    for (var i = 0; i < chainWatches.length; i++) {
        if (i < watchList.length) {
            (0, liveApi_1.reArm)(chainWatches[i], watchList[i][0], watchList[i][1]);
        }
        else {
            (0, liveApi_1.disableObs)(chainWatches[i]);
        }
    }
    binding = false;
}
// A rack added to or removed from the selected track makes it (un)foldable.
// Fires on every selection change too, so it rebuilds only when the track's
// can_show_chains disagrees with the list.
function onSelTrackDevicesChange(args) {
    if (args[0] !== 'devices')
        return;
    if (!(0, utils_1.clientHasCap)(consts_1.CAPABILITY_MIXER_CHAINS))
        return;
    var t = findTrack((0, liveApi_1.apiId)(selTrackDevicesApi));
    if (!t || t.type !== consts_1.TYPE_TRACK)
        return;
    var can = !!+selTrackDevicesApi.get('can_show_chains');
    if (can !== !!t.canShowChains)
        scheduleRebuild();
}
// /toggleChains <id>: show or hide a track's or chain's rack chains in Live's
// mixer, which the watches turn into a new list.
function toggleChains(val) {
    ensureApis();
    var id = parseInt(val);
    if (!id)
        return;
    scratchApi.id = id;
    if (!(0, liveApi_1.apiValid)(scratchApi))
        return;
    var target = 0;
    if (scratchApi.type === 'Track') {
        if (+scratchApi.get('can_show_chains'))
            target = id;
    }
    else if (/Chain$/.test(scratchApi.type)) {
        target = showableRack(id);
    }
    if (!target)
        return;
    scratchApi.id = target;
    scratchApi.set('is_showing_chains', +scratchApi.get('is_showing_chains') ? 0 : 1);
}
// ---------------------------------------------------------------------------
// Incoming Messages
// ---------------------------------------------------------------------------
// Rebuilt every time: it's asked once per connect, and the app's capabilities
// (whether to list chains) arrive with that connect.
function requestVisibleTracks() {
    rebuild();
}
// ---------------------------------------------------------------------------
// Nav panel edits
// ---------------------------------------------------------------------------
// The selected-track observers above only follow the SELECTED track, and the
// nav panel can rename or recolor any row, so these update the cached entry
// themselves and resend through the same debounce.
function pointAtTrack(id) {
    ensureApis();
    scratchApi.id = id;
    return (0, liveApi_1.apiValid)(scratchApi) && scratchApi.type === 'Track';
}
// /nav/renameTrack '[trackId, name]'
function renameTrack(jsonStr) {
    var edit = (0, utils_1.parseIdValue)(jsonStr);
    if (!edit || !pointAtTrack(edit.id))
        return;
    scratchApi.set('name', edit.value.toString());
    var t = findTrack(edit.id);
    if (!t)
        return;
    t.name = (0, utils_1.truncate)((0, utils_1.dequote)(scratchApi.get('name').toString()), consts_1.MAX_NAME_LEN);
    scheduleTrackUpdate();
}
// /nav/colorTrack '[trackId, "RRGGBB"]'. Live snaps to the nearest color in its
// chooser, so the cache takes the color read back, not the one requested.
function colorTrack(jsonStr) {
    var edit = (0, utils_1.parseIdValue)(jsonStr);
    if (!edit || !pointAtTrack(edit.id))
        return;
    scratchApi.set('color', parseInt(edit.value.toString(), 16));
    var t = findTrack(edit.id);
    if (!t)
        return;
    t.color = (0, utils_1.colorToString)(scratchApi.get('color').toString());
    scheduleTrackUpdate();
}
function init(c) {
    (0, utils_1.setOscSink)(c.osc);
    ctx = c;
    ensureApis();
    if (!visibleTracksWatcher) {
        visibleTracksWatcher = new LiveAPI(onVisibleTracksChange, 'live_set');
        visibleTracksWatcher.property = 'visible_tracks';
    }
    if (!returnTracksWatcher) {
        returnTracksWatcher = new LiveAPI(onReturnTracksChange, 'live_set');
        returnTracksWatcher.property = 'return_tracks';
    }
    if (!selTrackNameApi) {
        selTrackNameApi = new LiveAPI(onSelTrackNameChange, 'live_set view selected_track');
        selTrackNameApi.mode = 1;
        selTrackNameApi.property = 'name';
    }
    if (!selTrackColorApi) {
        selTrackColorApi = new LiveAPI(onSelTrackColorChange, 'live_set view selected_track');
        selTrackColorApi.mode = 1;
        selTrackColorApi.property = 'color';
    }
    if (!selTrackDevicesApi) {
        selTrackDevicesApi = new LiveAPI(onSelTrackDevicesChange, 'live_set view selected_track');
        selTrackDevicesApi.mode = 1;
        selTrackDevicesApi.property = 'devices';
    }
    rebuild();
}
exports.init = init;
var routes = [
    { prefix: '/requestVisibleTracks', parse: 'bare', fn: requestVisibleTracks },
    { prefix: '/nav/renameTrack', parse: 'val', fn: renameTrack },
    { prefix: '/nav/colorTrack', parse: 'val', fn: colorTrack },
    { prefix: '/toggleChains', parse: 'val', fn: toggleChains },
];
exports.routes = routes;
log('reloaded k4-visibleTracks');
