"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.init = exports.prefetchStats = exports.visibleTracks = exports.routes = void 0;
var utils_1 = require("./utils");
var liveApi_1 = require("./liveApi");
var k4_config_1 = require("./k4-config");
var consts_1 = require("./consts");
var clipState_1 = require("./clipState");
var sweep_1 = require("./sweep");
var log = (0, utils_1.logFactory)(k4_config_1.default);
// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
// Small coalescing window for /clipView. The app already debounces (~100ms
// after scroll settles), so the device just needs to merge any back-to-back
// requests rather than ride out a whole scroll gesture.
var VIEW_DEBOUNCE_MS = 40;
var UPDATE_FLUSH_MS = 50;
// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
var ctx = null;
var scratchApi = null;
var cellInitApi = null; // separate scratchpad for createCellObservers (avoids re-entrancy)
var viewApi = null;
// Track IDs in display order (visible_tracks, no return/master)
var trackIds = [];
var trackPaths = [];
var trackIsGroup = [];
// Rack chains Live shows in its mixer get a column (so the grid lines up with
// the mixer strips, as in Live's Session view) but have no clip slots: the
// column is always empty and takes no commands.
var trackIsChain = [];
// A column that has clip slots.
function isClipCol(col) {
    return col >= 0 && col < trackPaths.length && !trackIsChain[col];
}
// Visible window (track and scene ranges)
var leftTrack = -1;
var topScene = -1;
var rightTrack = -1; // exclusive
var bottomScene = -1; // exclusive
var totalScenes = 0;
var settingUp = false; // guard against watcher callbacks during setupWindow
// Observer management
var cellObservers = {}; // key: "col,row"
var trackPlayObservers = {}; // key: trackIdx
var sceneObservers = {}; // key: sceneIndex
// Free pools of PARKED observer structs (all observers unsubscribed). On scroll,
// observers leaving the warm region are parked here and RE-POINTED onto cells/
// tracks/scenes entering it instead of being torn down — teardown leaks ~6
// symbols per observer, re-point is free (see CLAUDE.md). Real teardown happens
// only on a full rebuild. Caps bound the pools; overflow (rare) is torn down.
var cellPool = [];
var trackPlayPool = [];
var scenePool = [];
var CELL_POOL_CAP = 512;
var TRACK_POOL_CAP = 128;
var SCENE_POOL_CAP = 128;
var sceneCache = []; // cached scene name/color for all scenes
// Debounce
var viewTask = null;
var sceneInfoTask = null;
// Lazy observer creation
var pendingObserverKeys = [];
var observerBatchTask = null;
var OBSERVER_BATCH_SIZE = 10;
// Keep a buffer of this fraction of the viewport (each side) warm around the
// visible window; observers outside it are evicted. Bounds the resident
// observer count to ~(1+2*WARM_MARGIN)^2 * viewport regardless of how far you
// scroll — so multiplayer (N instances on one set) can't climb toward Live's
// observer ceiling. See the applyWindow comment + 94e86ea.
var WARM_MARGIN = 0.5;
// Update batching
var pendingUpdates = [];
var updateFlushTask = null;
// Watchers
var sceneCountWatcher = null;
var selectedSceneApi = null;
// ---------------------------------------------------------------------------
// Clip progress (the per-track "phase pie" — mimics Live's track-status
// playing-position indicator next to the clip-stop button)
// ---------------------------------------------------------------------------
// Only ONE clip plays per track at a time, so progress is per-track: we poll
// playing_position on each visible, playing, non-group track's clip and stream a
// compact /clips/progress [{t,f}] (f = 0..1000). Polling reads are numeric →
// symbol-free (CLAUDE.md), so this adds NO observers — no churn. The poll only
// runs while the page has a live window AND the connected app advertised `prog`
// AND at least one track is playing; it self-stops otherwise.
var PROGRESS_POLL_MS = 50;
// Emit /clips/progress at most this often. The poll stays at PROGRESS_POLL_MS so
// loop-wrap counting keeps its precision; only the network emit is rate-limited.
var PROGRESS_SEND_MS = 100;
// Live reports a ~2-year sentinel for clip.length while a clip is still
// recording and has no established loop yet. A real loop is never anywhere near
// this, so treat lengths at/above this as "not yet known" and don't surface them.
var MAX_CLIP_BEATS = 1e6;
var progressApi = null; // scratchpad for reading clip playing_position
var progressTask = null;
var progressRunning = false;
var progressPaused = false; // true while the clips page is hidden (zero-size window)
var transportApi = null; // observes live_set is_playing (gates progress)
var transportPlaying = false; // false while the global transport is stopped
var lastProgressSent = 0; // leading-edge throttle for the /clips/progress emit
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function ensureApis() {
    if (!scratchApi)
        scratchApi = new LiveAPI(consts_1.noFn, 'live_set');
    if (!cellInitApi)
        cellInitApi = new LiveAPI(consts_1.noFn, 'live_set');
    if (!viewApi)
        viewApi = new LiveAPI(consts_1.noFn, 'live_set view');
    if (!progressApi)
        progressApi = new LiveAPI(consts_1.noFn, 'live_set');
    if (!pfApi)
        pfApi = new LiveAPI(consts_1.noFn, 'live_set');
}
// Scene ids by row index — refreshed by querySceneCount alongside totalScenes.
var sceneIds = [];
// Per-track clip_slot ids by row, keyed by trackIdx. Lazily filled + cached so
// cells/observers bind by clip_slot id rather than positional path strings.
// Cleared on track-list / scene-count changes (which also tear down all cells,
// so any live cell's track is guaranteed cached). Every track has exactly
// totalScenes clip_slots (Live invariant), so row indexes the array directly.
var trackSlotIds = {};
function ensureTrackSlotIds(trackIdx) {
    var arr = trackSlotIds[trackIdx];
    if (arr)
        return arr;
    if (trackIsChain[trackIdx]) {
        arr = [];
    }
    else {
        scratchApi.id = trackIds[trackIdx];
        arr = (0, utils_1.cleanArr)(scratchApi.get('clip_slots'));
    }
    trackSlotIds[trackIdx] = arr;
    return arr;
}
function slotId(trackIdx, row) {
    return ensureTrackSlotIds(trackIdx)[row];
}
function shouldSelectOnLaunch() {
    scratchApi.path = 'live_set';
    return !!parseInt(scratchApi.get('select_on_launch'));
}
function selectClipSlot(trackIdx, sceneIdx) {
    ctx.gotoTrack(trackIds[trackIdx].toString()); // shared nav: unfolds enclosing groups
    scratchApi.path = trackPaths[trackIdx] + ' clip_slots ' + sceneIdx;
    viewApi.set('highlighted_clip_slot', [
        'id',
        parseInt(scratchApi.id.toString()),
    ]);
}
function cellKey(col, row) {
    return col + ',' + row;
}
function isVisible(col, row) {
    return (col >= leftTrack && col < rightTrack && row >= topScene && row < bottomScene);
}
function colorHex(raw) {
    return ('000000' + parseInt(raw.toString()).toString(16)).slice(-6);
}
// Derive cell state from has_clip + the observed track's playing/fired/arm info.
// A track without observers counts as nothing playing, fired or armed.
function deriveCellState(hasClip, trackIdx, sceneIdx) {
    var tObs = trackPlayObservers[trackIdx];
    return (0, clipState_1.clipCellState)(hasClip, false, sceneIdx, tObs ? tObs.playingSlot : clipState_1.NO_SLOT, tObs ? tObs.firedSlot : clipState_1.NO_SLOT, tObs ? tObs.armed : false);
}
// ---------------------------------------------------------------------------
// Clip progress polling
// ---------------------------------------------------------------------------
// The connected app advertises `prog` in its handshake capabilities (saved to
// the shared k4Runtime dict by k4-system). Gate the whole feature on it so we
// never poll/stream for a client that can't render the pie.
function appSupportsProgress() {
    var caps = (0, utils_1.loadSetting)('clientCapabilities');
    return !!caps && ('' + caps).indexOf('prog') !== -1;
}
// Resolve (and cache on the struct) the id of the clip currently playing on this
// track, or -1 when nothing is playing / it's a group track. Read via the
// observer-safe scratchpad so it's callable from the playing_slot_index callback.
function setTrackPlayingClip(tObs, slot) {
    if (slot < 0 || trackIsGroup[tObs.trackIdx]) {
        tObs.playingClipId = -1;
        return;
    }
    cellInitApi.id = slotId(tObs.trackIdx, slot);
    var clip = (0, utils_1.cleanArr)(cellInitApi.get('clip'));
    var clipId = clip.length && +clip[0] > 0 ? clip[0] : -1;
    tObs.playingClipId = clipId;
    if (clipId < 0)
        return;
    // Cache the loop length in beats and (re)start the play counter — these feed
    // the numbers flanking the pie (left = play count, right = beats). Clip.length
    // is already the loop length in beats.
    cellInitApi.id = clipId;
    // A clip launched into record reports the sentinel length until its loop is
    // established; suppress it (0 → app shows nothing) and let progressTick refresh
    // the real length as it grows. progressTick keeps it current thereafter.
    var launchLen = parseFloat(cellInitApi.get('length').toString()) || 0;
    tObs.clipBeats = launchLen < MAX_CLIP_BEATS ? launchLen : 0;
    tObs.playCount = 1;
    tObs.lastFrac = 0;
    tObs.lastRl = null;
    sendPlayInfo(tObs);
}
// Format a recording clip's growing length the way Live shows it in the clip
// slot: bars.beats.16ths, zero-indexed (a 1-bar clip reads "1.0.0"). beat = one
// quarter note, matching Live's playing_position units.
function formatRecLength(posBeats) {
    var sigNum = 4;
    var sigDenom = 4;
    if (transportApi) {
        sigNum = parseFloat(transportApi.get('signature_numerator').toString()) || 4;
        sigDenom =
            parseFloat(transportApi.get('signature_denominator').toString()) || 4;
    }
    var beatsPerBar = (sigNum * 4) / sigDenom || 4;
    var total = posBeats > 0 ? posBeats : 0;
    var bars = Math.floor(total / beatsPerBar);
    var beats = Math.floor(total % beatsPerBar);
    var sixteenths = Math.floor((total - Math.floor(total)) * 4);
    return bars + '.' + beats + '.' + sixteenths;
}
// Low-frequency companion to /clips/progress: the play count (left of the pie)
// and loop length in beats (right). Sent on launch and on each loop wrap only —
// NOT every poll — so it never forces the page to re-render on the pie's hot path.
function sendPlayInfo(tObs) {
    if (leftTrack < 0)
        return;
    (0, utils_1.osc)('/clips/playInfo', {
        t: tObs.trackIdx,
        pc: tObs.playCount,
        b: Math.round(tObs.clipBeats * 100) / 100,
    });
}
// The global transport started/stopped. Live leaves playing_slot_index pointing
// at the last-played slot after a stop, so the per-track playingClipId never
// clears on its own — without this gate the poll streams a frozen position many
// times/second while stopped. Stop the poll on stop; resume it on play.
function onTransportChange(args) {
    if (!transportApi || args[0] !== 'is_playing')
        return;
    transportPlaying = !!parseInt(args[1]);
    if (transportPlaying) {
        ensureProgressRunning();
    }
    else {
        if (progressTask)
            progressTask.cancel();
        progressRunning = false;
    }
}
function ensureProgressRunning() {
    if (progressRunning || progressPaused)
        return;
    if (leftTrack < 0)
        return;
    if (!transportPlaying)
        return; // nothing advances while the transport is stopped
    if (!appSupportsProgress())
        return;
    if (!progressTask)
        progressTask = new Task(progressTick);
    progressRunning = true;
    progressTask.schedule(PROGRESS_POLL_MS);
}
// Poll each visible playing track's clip position and stream a compact batch.
// Self-stops (stops rescheduling) when nothing is playing; restarts via
// ensureProgressRunning when the next clip launches.
function progressTick() {
    progressRunning = false;
    if (progressPaused || leftTrack < 0 || !transportPlaying)
        return;
    var batch = [];
    for (var k in trackPlayObservers) {
        var tObs = trackPlayObservers[k];
        if (tObs.playingClipId < 0)
            continue;
        progressApi.id = tObs.playingClipId;
        // Recording clip: Live reports a sentinel loop length, so there's no stable
        // pie or play count. Mirror Live's clip slot instead — stream the growing
        // recorded length as bars.beats.16ths (sent only when the string changes).
        if (parseInt(progressApi.get('is_recording').toString()) === 1) {
            var rl = formatRecLength(parseFloat(progressApi.get('playing_position').toString()));
            if (rl !== tObs.lastRl) {
                tObs.lastRl = rl;
                (0, utils_1.osc)('/clips/playInfo', { t: tObs.trackIdx, rl: rl });
            }
            continue; // no pie / play count while recording
        }
        // Recording just finished: the loop length is now established. Drop the
        // recording readout and resend the normal play count + loop length.
        if (tObs.lastRl != null) {
            tObs.lastRl = null;
            var finalLen = parseFloat(progressApi.get('length').toString());
            tObs.clipBeats = finalLen > 0 && finalLen < MAX_CLIP_BEATS ? finalLen : 0;
            sendPlayInfo(tObs);
        }
        var len = parseFloat(progressApi.get('length').toString());
        if (!(len > 0))
            continue;
        // Pick up a loop length that only became valid a tick after recording
        // finalized (clipBeats was suppressed to 0 while the clip was recording).
        if (len < MAX_CLIP_BEATS &&
            Math.floor(len) !== Math.floor(tObs.clipBeats)) {
            tObs.clipBeats = len;
            sendPlayInfo(tObs);
        }
        var pos = parseFloat(progressApi.get('playing_position').toString());
        var loopStart = parseFloat(progressApi.get('loop_start').toString());
        // Fraction within the current loop iteration, wrapped to [0,1).
        var f = (pos - loopStart) / len;
        f = f - Math.floor(f);
        // A fraction that jumps back near 0 from near 1 = the loop wrapped → bump
        // the play counter and push the (low-frequency) playInfo.
        if (f + 0.5 < tObs.lastFrac) {
            tObs.playCount++;
            sendPlayInfo(tObs);
        }
        tObs.lastFrac = f;
        batch.push({ t: tObs.trackIdx, f: Math.round(f * 1000) });
    }
    if (batch.length === 0)
        return; // nothing playing → stop until next launch
    // Throttle the SEND, not the poll: wrap detection above ran this tick (so play
    // counts stay accurate at the 50ms rate), but emit progress at most every
    // PROGRESS_SEND_MS — halving the packets to the app. Leading-edge: a fresh
    // launch (lastProgressSent stale) emits immediately.
    var now = Date.now();
    if (now - lastProgressSent >= PROGRESS_SEND_MS) {
        lastProgressSent = now;
        (0, utils_1.osc)('/clips/progress', batch);
    }
    progressRunning = true;
    progressTask.schedule(PROGRESS_POLL_MS);
}
// Per-track delta: a quantized clip-stop is pending (sp=1) or cleared (sp=0).
// The app flashes that track's stop button while pending. Cheap + event-driven
// (only fires when a stop is armed or lands), so it streams regardless of `prog`.
function sendStopPending(trackIdx, pending) {
    if (leftTrack < 0)
        return;
    (0, utils_1.osc)('/clips/stopPending', { t: trackIdx, sp: pending ? 1 : 0 });
}
// Everything playing is about to stop: some track has a quantized stop pending
// and no other track is playing or launching. That's what Stop All Clips
// arms, from the app, Live or a controller, so the app blinks its all-stop
// button while it's 1. Live has no such property, so it's derived from the
// window's tracks (the only ones observed). Sent as /clips/stopAllPending 0|1.
var lastStopAllPending = -1;
function sendStopAllPending() {
    var stopping = false;
    var continuing = false;
    for (var k in trackPlayObservers) {
        var t = trackPlayObservers[k];
        if (t.firedSlot === -2)
            stopping = true;
        else if (t.playingSlot >= 0 || t.firedSlot >= 0)
            continuing = true;
    }
    var pending = stopping && !continuing ? 1 : 0;
    if (pending === lastStopAllPending)
        return;
    lastStopAllPending = pending;
    (0, utils_1.osc)('/clips/stopAllPending', pending);
}
// ---------------------------------------------------------------------------
// Track List
// ---------------------------------------------------------------------------
function visibleTracks() {
    var tracks = (0, utils_1.getVisibleTracksList)();
    if (!tracks || tracks.length === 0)
        return;
    var oldTrackIds = trackIds; // capture before rebuild to diff which cols moved
    trackIds = [];
    trackPaths = [];
    trackIsGroup = [];
    trackIsChain = [];
    for (var i = 0; i < tracks.length; i++) {
        var t = tracks[i];
        if (t.type === consts_1.TYPE_RETURN || t.type === consts_1.TYPE_MAIN)
            continue;
        trackIds.push(t.id);
        trackPaths.push(t.path);
        trackIsGroup.push(t.type === consts_1.TYPE_GROUP);
        trackIsChain.push(t.type === consts_1.TYPE_CHAIN);
    }
    // Column indices may have shifted, so everything the app cached off-screen is
    // suspect — re-send it all.
    restartPrefetch();
    if (leftTrack < 0 || settingUp) {
        trackSlotIds = {};
        return;
    }
    // Only re-point observers for COLUMNS whose track actually changed (appending a
    // track leaves earlier columns untouched); keep the rest. applyWindow re-points
    // the parked ones. Scenes are unaffected by track changes, so untouched.
    reconcileTrackChange(oldTrackIds);
    applyWindow();
}
exports.visibleTracks = visibleTracks;
// Park (into the pool) only the cells / track-play observers whose column's track
// id changed — and invalidate the clip_slot cache for just those columns. Kept
// columns keep their bindings (same track => same clip_slots), so nothing is
// re-touched needlessly. This is the win over parking the whole grid.
function reconcileTrackChange(oldTrackIds) {
    var n = trackIds.length;
    for (var key in cellObservers) {
        var obs = cellObservers[key];
        var col = obs.trackIdx;
        if (col >= n || oldTrackIds[col] !== trackIds[col]) {
            parkCell(obs);
            if (cellPool.length < CELL_POOL_CAP)
                cellPool.push(obs);
            else
                teardownCellObservers(obs);
            delete cellObservers[key];
        }
    }
    for (var k in trackPlayObservers) {
        var col = +k;
        if (col >= n || oldTrackIds[col] !== trackIds[col]) {
            var t = trackPlayObservers[col];
            parkTrackPlay(t);
            if (trackPlayPool.length < TRACK_POOL_CAP)
                trackPlayPool.push(t);
            else
                teardownTrackPlayObservers(t);
            delete trackPlayObservers[col];
        }
    }
    for (var k in trackSlotIds) {
        var col = +k;
        if (col >= n || oldTrackIds[col] !== trackIds[col])
            delete trackSlotIds[col];
    }
}
// ---------------------------------------------------------------------------
// Scene Count
// ---------------------------------------------------------------------------
function querySceneCount() {
    scratchApi.path = 'live_set';
    sceneIds = (0, utils_1.cleanArr)(scratchApi.get('scenes'));
    return sceneIds.length;
}
function onSceneCountChange(args) {
    if (args[0] !== 'scenes')
        return;
    if (leftTrack < 0 || settingUp)
        return;
    ensureApis();
    var newCount = querySceneCount();
    if (newCount !== totalScenes) {
        totalScenes = newCount;
        sceneCache = []; // invalidate cache
        trackSlotIds = {}; // clip_slot ids shift when scenes are added/removed
        parkAllCells();
        parkAllScenes();
        applyWindow();
        restartPrefetch(); // rows shifted
    }
}
// ---------------------------------------------------------------------------
// Selected Scene
// ---------------------------------------------------------------------------
function onSelectedSceneChange() {
    if (!selectedSceneApi || leftTrack < 0)
        return;
    sendSelectedScene();
}
function sendSelectedScene() {
    if (!selectedSceneApi)
        return;
    var path = selectedSceneApi.unquotedpath;
    var match = path.match(/scenes (\d+)/);
    var idx = match ? parseInt(match[1]) : -1;
    (0, utils_1.osc)('/clips/selectedScene', idx);
}
// ---------------------------------------------------------------------------
// Track Play Observers (playing_slot_index + fired_slot_index per track)
// ---------------------------------------------------------------------------
// Acquire a track-play struct from the pool (parked, observers unsubscribed) or
// allocate a fresh one; then configure it for trackIdx. Callbacks reference
// tObs.trackIdx (the mutable field), NOT a captured local, so a pooled struct is
// safe to re-point to a different track.
function createTrackPlayObservers(trackIdx) {
    var tObs = trackPlayPool.pop() || {
        trackIdx: trackIdx,
        playingSlotApi: null,
        firedSlotApi: null,
        armApi: null,
        nameApi: null,
        colorApi: null,
        playingSlot: -2,
        firedSlot: -2,
        armed: false,
        playingClipId: -1,
        playCount: 1,
        clipBeats: 0,
        lastFrac: 0,
        lastRl: null,
    };
    var trackId = trackIds[trackIdx];
    tObs.trackIdx = trackIdx;
    if (trackIsChain[trackIdx]) {
        // Nothing plays on a chain. A pooled struct may still be subscribed.
        parkTrackPlay(tObs);
        tObs.playingSlot = -1;
        tObs.firedSlot = -1;
        tObs.armed = false;
        tObs.playingClipId = -1;
        return tObs;
    }
    // Read initial values (by id — no path interning)
    cellInitApi.id = trackId;
    tObs.playingSlot = parseInt(cellInitApi.get('playing_slot_index').toString());
    tObs.firedSlot = parseInt(cellInitApi.get('fired_slot_index').toString());
    var canBeArmed = !!parseInt(cellInitApi.get('can_be_armed').toString());
    tObs.armed = canBeArmed
        ? !!parseInt(cellInitApi.get('arm').toString())
        : false;
    // Seed progress for an already-playing clip and start the poll if needed.
    setTrackPlayingClip(tObs, tObs.playingSlot);
    if (tObs.playingClipId >= 0)
        ensureProgressRunning();
    // Seed a pending quantized stop (e.g. track scrolled into view mid-stop).
    if (tObs.firedSlot === -2)
        sendStopPending(trackIdx, true);
    tObs.playingSlotApi = (0, liveApi_1.ensureObs)(tObs.playingSlotApi, trackId, function (args) {
        if (!tObs.playingSlotApi || args[0] !== 'playing_slot_index')
            return;
        var newSlot = parseInt(args[1]);
        var oldSlot = tObs.playingSlot;
        tObs.playingSlot = newSlot;
        if (oldSlot >= 0)
            updateCellFromTrack(tObs.trackIdx, oldSlot);
        if (newSlot >= 0)
            updateCellFromTrack(tObs.trackIdx, newSlot);
        // Retarget progress polling at the now-playing clip (or clear it).
        setTrackPlayingClip(tObs, newSlot);
        sendStopAllPending();
        if (tObs.playingClipId >= 0)
            ensureProgressRunning();
    }, 'playing_slot_index');
    tObs.firedSlotApi = (0, liveApi_1.ensureObs)(tObs.firedSlotApi, trackId, function (args) {
        if (!tObs.firedSlotApi || args[0] !== 'fired_slot_index')
            return;
        var newSlot = parseInt(args[1]);
        var oldSlot = tObs.firedSlot;
        tObs.firedSlot = newSlot;
        if (oldSlot >= 0)
            updateCellFromTrack(tObs.trackIdx, oldSlot);
        if (newSlot >= 0)
            updateCellFromTrack(tObs.trackIdx, newSlot);
        // fired_slot_index === -2 means a clip-stop button was fired: the track
        // has a quantized stop pending (still playing + blinking until it lands).
        // Tell the app so it can flash the track stop button like a triggered clip.
        if ((oldSlot === -2) !== (newSlot === -2)) {
            sendStopPending(tObs.trackIdx, newSlot === -2);
        }
        sendStopAllPending();
    }, 'fired_slot_index');
    // arm only for tracks that can be armed; disable (not teardown) otherwise.
    if (canBeArmed) {
        tObs.armApi = (0, liveApi_1.ensureObs)(tObs.armApi, trackId, function (args) {
            if (!tObs.armApi || args[0] !== 'arm')
                return;
            var newArmed = !!parseInt(args[1]);
            if (newArmed === tObs.armed)
                return;
            tObs.armed = newArmed;
            updateAllCellsOnTrack(tObs.trackIdx);
        }, 'arm');
    }
    else {
        (0, liveApi_1.disableObs)(tObs.armApi);
    }
    tObs.nameApi = (0, liveApi_1.ensureObs)(tObs.nameApi, trackId, function (args) {
        if (!tObs.nameApi || args[0] !== 'name')
            return;
        (0, utils_1.osc)('/clips/trackInfo', { t: tObs.trackIdx, n: (0, utils_1.dequote)(args[1]) });
    }, 'name');
    tObs.colorApi = (0, liveApi_1.ensureObs)(tObs.colorApi, trackId, function (args) {
        if (!tObs.colorApi || args[0] !== 'color')
            return;
        (0, utils_1.osc)('/clips/trackInfo', { t: tObs.trackIdx, c: colorHex(args[1]) });
    }, 'color');
    return tObs;
}
// Park a track-play struct: unsubscribe all observers (keeps objects for reuse).
function parkTrackPlay(tObs) {
    (0, liveApi_1.disableObs)(tObs.playingSlotApi);
    (0, liveApi_1.disableObs)(tObs.firedSlotApi);
    (0, liveApi_1.disableObs)(tObs.armApi);
    (0, liveApi_1.disableObs)(tObs.nameApi);
    (0, liveApi_1.disableObs)(tObs.colorApi);
}
function teardownTrackPlayObservers(tObs) {
    if (tObs.playingSlotApi) {
        (0, liveApi_1.detach)(tObs.playingSlotApi);
        tObs.playingSlotApi = null;
    }
    if (tObs.firedSlotApi) {
        (0, liveApi_1.detach)(tObs.firedSlotApi);
        tObs.firedSlotApi = null;
    }
    if (tObs.armApi) {
        (0, liveApi_1.detach)(tObs.armApi);
        tObs.armApi = null;
    }
    if (tObs.nameApi) {
        (0, liveApi_1.detach)(tObs.nameApi);
        tObs.nameApi = null;
    }
    if (tObs.colorApi) {
        (0, liveApi_1.detach)(tObs.colorApi);
        tObs.colorApi = null;
    }
}
// Release all resident track-play observers for a rebuild: PARK into the pool
// (re-pointed on the next applyWindow) instead of tearing down — teardown leaks.
function parkAllTrackPlay() {
    for (var key in trackPlayObservers) {
        var t = trackPlayObservers[key];
        parkTrackPlay(t);
        if (trackPlayPool.length < TRACK_POOL_CAP)
            trackPlayPool.push(t);
        else
            teardownTrackPlayObservers(t);
    }
    trackPlayObservers = {};
}
// Called when arm changes — update all cells on this track that have observers
function updateAllCellsOnTrack(trackIdx) {
    for (var key in cellObservers) {
        var obs = cellObservers[key];
        if (obs.trackIdx === trackIdx) {
            updateCellFromTrack(trackIdx, obs.sceneIdx);
        }
    }
}
// Called when playing_slot_index or fired_slot_index changes on a track
function updateCellFromTrack(trackIdx, sceneIdx) {
    var key = cellKey(trackIdx, sceneIdx);
    var obs = cellObservers[key];
    if (!obs)
        return;
    var newState = deriveCellState(obs.hasClip, trackIdx, sceneIdx);
    var oldState = obs.cell.state;
    obs.cell.state = newState;
    if (newState !== oldState && isVisible(trackIdx, sceneIdx)) {
        queueFullUpdate(obs);
    }
}
// ---------------------------------------------------------------------------
// Cell Observer Creation / Teardown
// ---------------------------------------------------------------------------
// Read initial cell state using reused scratchpad — no LiveAPI objects created
// Acquire a cell struct from the pool (parked, observers unsubscribed) or a fresh
// one, point it at (col,row), and read its display state. Observers are (re-)armed
// later by attachCellObservers. All cell callbacks reference obs.* (mutable
// fields), so a pooled struct is safe to re-point to a different cell.
function readCellState(col, row) {
    var obs = cellPool.pop() || {
        trackIdx: col,
        sceneIdx: row,
        hasClip: false,
        hasClipApi: null,
        clipApi: null,
        clipColorApi: null,
        clipRecordingApi: null,
        clipMutedApi: null,
        hasStopButtonApi: null,
        playingStatusApi: null,
        controlsOtherClipsApi: null,
        cell: {
            state: clipState_1.CLIP_EMPTY,
            name: '',
            color: '',
            ps: 0,
            hc: 0,
            hsb: 0,
            muted: 0,
        },
    };
    obs.trackIdx = col;
    obs.sceneIdx = row;
    if (trackIsChain[col]) {
        obs.hasClip = false;
        obs.cell.state = clipState_1.CLIP_EMPTY;
        obs.cell.name = '';
        obs.cell.color = '';
        obs.cell.ps = 0;
        obs.cell.hc = 0;
        obs.cell.hsb = 0;
        obs.cell.muted = 0;
        return obs;
    }
    var tObs = trackPlayObservers[col];
    obs.hasClip = readCellInto(cellInitApi, obs.cell, slotId(col, row), trackIsGroup[col], row, tObs ? tObs.playingSlot : clipState_1.NO_SLOT, tObs ? tObs.firedSlot : clipState_1.NO_SLOT, tObs ? tObs.armed : false);
    return obs;
}
// Read one clip slot's display state into `cell` through `api` (re-pointed by
// id). Shared by the windowed observers and the background prefetch, so a cell
// derives identically whichever path produced it. Returns has_clip.
function readCellInto(api, cell, sid, isGroup, row, playingSlot, firedSlot, armed) {
    api.id = sid;
    var hasClip = !!parseInt(api.get('has_clip').toString());
    cell.hsb = parseInt(api.get('has_stop_button').toString()) ? 1 : 0;
    cell.ps = 0;
    cell.hc = 0;
    if (isGroup) {
        cell.ps = parseInt(api.get('playing_status').toString()) || 0;
        cell.hc = parseInt(api.get('controls_other_clips').toString()) ? 1 : 0;
    }
    cell.name = '';
    cell.color = '';
    cell.muted = 0;
    var recording = false;
    if (hasClip) {
        api.id = (0, utils_1.cleanArr)(api.get('clip'))[0];
        cell.name = (0, utils_1.dequote)(api.get('name').toString());
        cell.color = colorHex(api.get('color'));
        recording = !!parseInt(api.get('is_recording').toString());
        cell.muted = parseInt(api.get('muted').toString()) ? 1 : 0;
    }
    cell.state = (0, clipState_1.clipCellState)(hasClip, recording, row, playingSlot, firedSlot, armed);
    return hasClip;
}
// The wire form of a cell — the same shape in /clips/grid, /clips/update and
// /clips/prefetch. Fields are added to `entry` so callers can put their own
// coordinates first.
function cellEntry(entry, cell, isGroup) {
    entry.s = cell.state;
    if (cell.name)
        entry.n = cell.name;
    if (cell.color)
        entry.c = cell.color;
    entry.hsb = cell.hsb;
    if (cell.muted)
        entry.m = 1;
    if (isGroup) {
        entry.ps = cell.ps;
        entry.hc = cell.hc;
    }
    return entry;
}
// (Re-)arm a cell's observers — called lazily in batches. Re-points a pooled
// cell's observers or creates fresh ones (ensureObs); enables group/clip
// observers for this cell or disables (not tears down) the ones it doesn't need.
//
// Each observer is stored BEFORE its property is set. Setting the property
// reports the current value, and that report is what catches a change made
// between readCellState and here (cells attach in later batches). Subscribing
// while creating lost it, because the callbacks ignore anything that arrives
// before obs.*Api is assigned. Group slots showed it: their observers are the
// ones a pooled struct often lacks, so a group slot could stay empty for good.
function attachCellObservers(obs) {
    if (trackIsChain[obs.trackIdx])
        return;
    var sid = slotId(obs.trackIdx, obs.sceneIdx);
    // has_stop_button
    obs.hasStopButtonApi = (0, liveApi_1.ensureObs)(obs.hasStopButtonApi, sid, function (args) {
        if (!obs.hasStopButtonApi || args[0] !== 'has_stop_button')
            return;
        var newHsb = parseInt(args[1]) ? 1 : 0;
        if (newHsb === obs.cell.hsb)
            return;
        obs.cell.hsb = newHsb;
        if (isVisible(obs.trackIdx, obs.sceneIdx))
            queueFullUpdate(obs);
    }, '');
    obs.hasStopButtonApi.property = 'has_stop_button';
    // Group track: playing_status and controls_other_clips (disabled for others)
    if (trackIsGroup[obs.trackIdx]) {
        obs.playingStatusApi = (0, liveApi_1.ensureObs)(obs.playingStatusApi, sid, function (args) {
            if (!obs.playingStatusApi || args[0] !== 'playing_status')
                return;
            var newPs = parseInt(args[1]) || 0;
            if (newPs === obs.cell.ps)
                return;
            obs.cell.ps = newPs;
            if (isVisible(obs.trackIdx, obs.sceneIdx))
                queueFullUpdate(obs);
        }, '');
        obs.playingStatusApi.property = 'playing_status';
        obs.controlsOtherClipsApi = (0, liveApi_1.ensureObs)(obs.controlsOtherClipsApi, sid, function (args) {
            if (!obs.controlsOtherClipsApi || args[0] !== 'controls_other_clips')
                return;
            var newHc = parseInt(args[1]) ? 1 : 0;
            if (newHc === obs.cell.hc)
                return;
            obs.cell.hc = newHc;
            if (isVisible(obs.trackIdx, obs.sceneIdx))
                queueFullUpdate(obs);
        }, '');
        obs.controlsOtherClipsApi.property = 'controls_other_clips';
    }
    else {
        (0, liveApi_1.disableObs)(obs.playingStatusApi);
        (0, liveApi_1.disableObs)(obs.controlsOtherClipsApi);
    }
    // has_clip
    obs.hasClipApi = (0, liveApi_1.ensureObs)(obs.hasClipApi, sid, function (args) {
        if (!obs.hasClipApi || args[0] !== 'has_clip')
            return;
        var newHasClip = !!parseInt(args[1]);
        if (newHasClip === obs.hasClip)
            return;
        obs.hasClip = newHasClip;
        if (newHasClip) {
            setupClipObserver(obs);
        }
        else {
            disableClipObservers(obs);
            obs.cell.name = '';
            obs.cell.color = '';
            obs.cell.muted = 0;
        }
        var newState = deriveCellState(newHasClip, obs.trackIdx, obs.sceneIdx);
        var oldState = obs.cell.state;
        obs.cell.state = newState;
        if (newState !== oldState && isVisible(obs.trackIdx, obs.sceneIdx)) {
            queueFullUpdate(obs);
        }
    }, '');
    obs.hasClipApi.property = 'has_clip';
    // Clip sub-observers: arm for this cell's clip, or disable if no clip.
    if (obs.hasClip)
        setupClipObserver(obs);
    else
        disableClipObservers(obs);
}
// Unsubscribe the clip sub-observers (keep objects for reuse). Used when a clip
// is removed and when parking a cell.
function disableClipObservers(obs) {
    (0, liveApi_1.disableObs)(obs.clipApi);
    (0, liveApi_1.disableObs)(obs.clipColorApi);
    (0, liveApi_1.disableObs)(obs.clipRecordingApi);
    (0, liveApi_1.disableObs)(obs.clipMutedApi);
}
// Park a cell: unsubscribe every observer (keeps objects for re-pointing).
function parkCell(obs) {
    (0, liveApi_1.disableObs)(obs.hasClipApi);
    (0, liveApi_1.disableObs)(obs.hasStopButtonApi);
    (0, liveApi_1.disableObs)(obs.playingStatusApi);
    (0, liveApi_1.disableObs)(obs.controlsOtherClipsApi);
    disableClipObservers(obs);
}
function teardownCellObservers(obs) {
    if (obs.hasClipApi) {
        (0, liveApi_1.detach)(obs.hasClipApi);
        obs.hasClipApi = null;
    }
    if (obs.hasStopButtonApi) {
        (0, liveApi_1.detach)(obs.hasStopButtonApi);
        obs.hasStopButtonApi = null;
    }
    if (obs.playingStatusApi) {
        (0, liveApi_1.detach)(obs.playingStatusApi);
        obs.playingStatusApi = null;
    }
    if (obs.controlsOtherClipsApi) {
        (0, liveApi_1.detach)(obs.controlsOtherClipsApi);
        obs.controlsOtherClipsApi = null;
    }
    teardownClipObserver(obs);
}
function setupClipObserver(obs) {
    // Resolve the clip's id from its slot (re-read each call — a fresh clip has a
    // new id). slotId hits the per-track cache; the clip id read goes through
    // cellInitApi (the observer-safe pad — this can run from a callback).
    cellInitApi.id = slotId(obs.trackIdx, obs.sceneIdx);
    var clipId = (0, utils_1.cleanArr)(cellInitApi.get('clip'))[0];
    cellInitApi.id = clipId;
    obs.cell.name = (0, utils_1.dequote)(cellInitApi.get('name').toString());
    obs.cell.color = colorHex(cellInitApi.get('color'));
    obs.cell.muted = parseInt(cellInitApi.get('muted').toString()) ? 1 : 0;
    if (parseInt(cellInitApi.get('is_recording').toString())) {
        obs.cell.state = clipState_1.CLIP_RECORDING;
    }
    if (!obs.clipApi) {
        obs.clipApi = (0, liveApi_1.obsById)(clipId, function (args) {
            if (!obs.clipApi)
                return;
            if (args[0] !== 'name')
                return;
            obs.cell.name = (0, utils_1.dequote)(args[1]);
            if (isVisible(obs.trackIdx, obs.sceneIdx)) {
                queueFullUpdate(obs);
            }
        }, 'name');
    }
    else {
        obs.clipApi.id = clipId;
        obs.clipApi.property = 'name';
    }
    if (!obs.clipRecordingApi) {
        obs.clipRecordingApi = (0, liveApi_1.obsById)(clipId, function (args) {
            if (!obs.clipRecordingApi)
                return;
            if (args[0] !== 'is_recording')
                return;
            var recording = !!parseInt(args[1]);
            if (recording) {
                obs.cell.state = clipState_1.CLIP_RECORDING;
            }
            else {
                obs.cell.state = deriveCellState(obs.hasClip, obs.trackIdx, obs.sceneIdx);
            }
            if (isVisible(obs.trackIdx, obs.sceneIdx)) {
                queueFullUpdate(obs);
            }
        }, 'is_recording');
    }
    else {
        obs.clipRecordingApi.id = clipId;
        obs.clipRecordingApi.property = 'is_recording';
    }
    if (!obs.clipColorApi) {
        obs.clipColorApi = (0, liveApi_1.obsById)(clipId, function (args) {
            if (!obs.clipColorApi)
                return;
            if (args[0] !== 'color')
                return;
            obs.cell.color = colorHex(args[1]);
            if (isVisible(obs.trackIdx, obs.sceneIdx)) {
                queueFullUpdate(obs);
            }
        }, 'color');
    }
    else {
        obs.clipColorApi.id = clipId;
        obs.clipColorApi.property = 'color';
    }
    obs.clipMutedApi = (0, liveApi_1.ensureObs)(obs.clipMutedApi, clipId, function (args) {
        if (!obs.clipMutedApi || args[0] !== 'muted')
            return;
        var newMuted = parseInt(args[1]) ? 1 : 0;
        if (newMuted === obs.cell.muted)
            return;
        obs.cell.muted = newMuted;
        if (isVisible(obs.trackIdx, obs.sceneIdx))
            queueFullUpdate(obs);
    }, 'muted');
}
function teardownClipObserver(obs) {
    if (obs.clipApi) {
        (0, liveApi_1.detach)(obs.clipApi);
        obs.clipApi = null;
    }
    if (obs.clipColorApi) {
        (0, liveApi_1.detach)(obs.clipColorApi);
        obs.clipColorApi = null;
    }
    if (obs.clipRecordingApi) {
        (0, liveApi_1.detach)(obs.clipRecordingApi);
        obs.clipRecordingApi = null;
    }
    if (obs.clipMutedApi) {
        (0, liveApi_1.detach)(obs.clipMutedApi);
        obs.clipMutedApi = null;
    }
}
// ---------------------------------------------------------------------------
// Lazy observer creation (batched)
// ---------------------------------------------------------------------------
function scheduleObserverBatch() {
    if (!observerBatchTask) {
        observerBatchTask = new Task(processObserverBatch);
    }
    observerBatchTask.schedule(0);
}
function processObserverBatch() {
    var count = 0;
    while (pendingObserverKeys.length > 0 && count < OBSERVER_BATCH_SIZE) {
        var key = pendingObserverKeys.shift();
        var obs = cellObservers[key];
        if (obs) {
            attachCellObservers(obs);
        }
        count++;
    }
    if (pendingObserverKeys.length > 0) {
        scheduleObserverBatch();
    }
}
// ---------------------------------------------------------------------------
// State update & batching
// ---------------------------------------------------------------------------
function queueFullUpdate(obs) {
    pendingUpdates.push(cellEntry({ t: obs.trackIdx, sc: obs.sceneIdx }, obs.cell, trackIsGroup[obs.trackIdx]));
    noteCellSent(obs.trackIdx, obs.sceneIdx, obs.cell);
    scheduleFlush();
}
function scheduleFlush() {
    if (!updateFlushTask) {
        updateFlushTask = new Task(flushUpdates);
    }
    updateFlushTask.cancel();
    updateFlushTask.schedule(UPDATE_FLUSH_MS);
}
function flushUpdates() {
    if (pendingUpdates.length === 0)
        return;
    (0, utils_1.osc)('/clips/update', pendingUpdates);
    pendingUpdates = [];
}
// ---------------------------------------------------------------------------
// Scene Observer Creation / Teardown
// ---------------------------------------------------------------------------
// Acquire a scene struct from the pool or a fresh one; configure for sceneIdx.
// Callbacks reference info.* (mutable), so a pooled struct is safe to re-point.
function createSceneObserver(sceneIdx) {
    var info = scenePool.pop() || {
        sceneIdx: sceneIdx,
        nameApi: null,
        colorApi: null,
        trigApi: null,
        name: '',
        color: '',
    };
    var sid = sceneIds[sceneIdx];
    info.sceneIdx = sceneIdx;
    cellInitApi.id = sid;
    info.name = (0, utils_1.dequote)(cellInitApi.get('name').toString());
    info.color = colorHex(cellInitApi.get('color'));
    cacheScene(info);
    info.nameApi = (0, liveApi_1.ensureObs)(info.nameApi, sid, function (args) {
        if (!info.nameApi || args[0] !== 'name')
            return;
        info.name = (0, utils_1.dequote)(args[1]);
        cacheScene(info);
        scheduleSceneInfo();
    }, 'name');
    info.colorApi = (0, liveApi_1.ensureObs)(info.colorApi, sid, function (args) {
        if (!info.colorApi || args[0] !== 'color')
            return;
        info.color = colorHex(args[1]);
        cacheScene(info);
        scheduleSceneInfo();
    }, 'color');
    info.trigApi = (0, liveApi_1.ensureObs)(info.trigApi, sid, function (args) {
        if (!info.trigApi || args[0] !== 'is_triggered')
            return;
        setSceneTriggered(info.sceneIdx, !!args[1]);
    }, 'is_triggered');
    return info;
}
// Scenes that are launched but not yet playing (Live's blinking scene), sent as
// /clips/sceneTrig [rows] so the app can blink their buttons like a triggered
// clip. Only the scenes in the window are observed — the app only shows those —
// so a scene leaving the window leaves the set too.
var triggeredScenes = {};
var lastSceneTrigJson = '';
function setSceneTriggered(row, on) {
    if (on)
        triggeredScenes[row] = true;
    else
        delete triggeredScenes[row];
    sendSceneTriggered();
}
function sendSceneTriggered() {
    var rows = Object.keys(triggeredScenes)
        .map(function (k) {
        return parseInt(k);
    })
        .sort(function (a, b) {
        return a - b;
    });
    var json = JSON.stringify(rows);
    if (json === lastSceneTrigJson)
        return;
    lastSceneTrigJson = json;
    (0, utils_1.osc)('/clips/sceneTrig', rows);
}
// Park a scene: unsubscribe its observers (keep objects for re-pointing).
function parkScene(info) {
    (0, liveApi_1.disableObs)(info.nameApi);
    (0, liveApi_1.disableObs)(info.colorApi);
    (0, liveApi_1.disableObs)(info.trigApi);
    if (triggeredScenes[info.sceneIdx])
        setSceneTriggered(info.sceneIdx, false);
}
function teardownSceneObserver(info) {
    if (info.nameApi) {
        (0, liveApi_1.detach)(info.nameApi);
        info.nameApi = null;
    }
    if (info.colorApi) {
        (0, liveApi_1.detach)(info.colorApi);
        info.colorApi = null;
    }
    if (info.trigApi) {
        (0, liveApi_1.detach)(info.trigApi);
        info.trigApi = null;
    }
}
// ---------------------------------------------------------------------------
// Teardown helpers
// ---------------------------------------------------------------------------
// Release all resident cells for a rebuild (track-list / scene-count change):
// PARK into the pool so applyWindow re-points them — no teardown leak. This is
// why creating a track/scene while on the clips page no longer floods symbols.
function parkAllCells() {
    for (var key in cellObservers) {
        var obs = cellObservers[key];
        parkCell(obs);
        if (cellPool.length < CELL_POOL_CAP)
            cellPool.push(obs);
        else
            teardownCellObservers(obs);
    }
    cellObservers = {};
}
function parkAllScenes() {
    for (var key in sceneObservers) {
        var info = sceneObservers[parseInt(key)];
        parkScene(info);
        if (scenePool.length < SCENE_POOL_CAP)
            scenePool.push(info);
        else
            teardownSceneObserver(info);
    }
    sceneObservers = {};
}
function teardownAll() {
    if (observerBatchTask)
        observerBatchTask.cancel();
    pendingObserverKeys = [];
    parkAllCells();
    parkAllTrackPlay();
    parkAllScenes();
    for (var k = 0; k < cellPool.length; k++)
        teardownCellObservers(cellPool[k]);
    for (var k = 0; k < trackPlayPool.length; k++)
        teardownTrackPlayObservers(trackPlayPool[k]);
    for (var k = 0; k < scenePool.length; k++)
        teardownSceneObserver(scenePool[k]);
    cellPool = [];
    trackPlayPool = [];
    scenePool = [];
    pendingUpdates = [];
    if (updateFlushTask) {
        updateFlushTask.cancel();
    }
    if (progressTask)
        progressTask.cancel();
    progressRunning = false;
}
// ---------------------------------------------------------------------------
// Window Management
// ---------------------------------------------------------------------------
// Observers are kept WARM across scrolls — not torn down the instant a cell/
// track/scene leaves the viewport — so scroll-back is instant with low GC churn
// (intent of commit 94e86ea, "Accumulate observers instead of recycling on
// scroll"). To keep the resident count BOUNDED (essential for multiplayer: N
// device instances accumulate against the SAME Live set and could otherwise
// approach Live's LiveAPI observer ceiling and freeze change notifications), we
// keep only a WARM_MARGIN buffer around the viewport and EVICT observers outside
// it. So the count stays ~(1+2*WARM_MARGIN)^2 × viewport regardless of grid size
// or scroll distance. (Full teardown still happens on a visible-tracks-list or
// scene-count change.)
function applyWindow() {
    if (leftTrack < 0 || topScene < 0)
        return;
    // Clamp the window to the actual track/scene counts. The app may request
    // a window larger than the live set (e.g. a 4x8 viewport when only 3
    // tracks or 5 scenes exist); without clamping we'd construct LiveAPIs on
    // non-existent slots, which v8 logs as 'invalid path' / 'no valid object'.
    var visRight = Math.min(rightTrack, trackPaths.length);
    var visBottom = Math.min(bottomScene, totalScenes);
    // Warm region = viewport expanded by WARM_MARGIN on each side, clamped to the
    // grid. Observers inside it are kept; everything outside is evicted below.
    var marginCols = Math.ceil((rightTrack - leftTrack) * WARM_MARGIN);
    var marginRows = Math.ceil((bottomScene - topScene) * WARM_MARGIN);
    var warmLeft = Math.max(0, leftTrack - marginCols);
    var warmRight = Math.min(trackPaths.length, rightTrack + marginCols);
    var warmTop = Math.max(0, topScene - marginRows);
    var warmBottom = Math.min(totalScenes, bottomScene + marginRows);
    // --- Track play observers — create BEFORE cell observers so deriveCellState can use them ---
    for (var col = leftTrack; col < visRight; col++) {
        if (!trackPlayObservers[col]) {
            trackPlayObservers[col] = createTrackPlayObservers(col);
        }
    }
    // --- Scene observers ---
    for (var s = topScene; s < visBottom; s++) {
        if (!sceneObservers[s]) {
            sceneObservers[s] = createSceneObserver(s);
        }
    }
    // --- Cell state + observers ---
    if (observerBatchTask)
        observerBatchTask.cancel();
    pendingObserverKeys = [];
    for (var col = leftTrack; col < visRight; col++) {
        for (var row = topScene; row < visBottom; row++) {
            var key = cellKey(col, row);
            if (!cellObservers[key]) {
                cellObservers[key] = readCellState(col, row);
                pendingObserverKeys.push(key);
            }
        }
    }
    // Evict observers outside the warm region — PARK (unsubscribe + pool) rather
    // than tear down (teardown leaks; re-point is free). They are re-pointed back
    // when they re-enter. Only pool overflow (rare) is actually torn down.
    for (var key in cellObservers) {
        var obs = cellObservers[key];
        if (obs.trackIdx < warmLeft ||
            obs.trackIdx >= warmRight ||
            obs.sceneIdx < warmTop ||
            obs.sceneIdx >= warmBottom) {
            parkCell(obs);
            if (cellPool.length < CELL_POOL_CAP)
                cellPool.push(obs);
            else
                teardownCellObservers(obs);
            delete cellObservers[key];
        }
    }
    for (var k in trackPlayObservers) {
        var col = +k;
        if (col < warmLeft || col >= warmRight) {
            var t = trackPlayObservers[col];
            parkTrackPlay(t);
            if (trackPlayPool.length < TRACK_POOL_CAP)
                trackPlayPool.push(t);
            else
                teardownTrackPlayObservers(t);
            delete trackPlayObservers[col];
        }
    }
    for (var k in sceneObservers) {
        var row = +k;
        if (row < warmTop || row >= warmBottom) {
            var info = sceneObservers[row];
            parkScene(info);
            if (scenePool.length < SCENE_POOL_CAP)
                scenePool.push(info);
            else
                teardownSceneObserver(info);
            delete sceneObservers[row];
        }
    }
    sendFullGrid();
    sendTrackInfo();
    sendSceneInfo(false);
    sendSelectedScene();
    if (pendingObserverKeys.length > 0) {
        scheduleObserverBatch();
    }
}
// ---------------------------------------------------------------------------
// Send State
// ---------------------------------------------------------------------------
function sendFullGrid() {
    if (leftTrack < 0 || topScene < 0)
        return;
    var visBottom = Math.min(bottomScene, totalScenes);
    var rows = [];
    for (var row = topScene; row < visBottom; row++) {
        var rowData = [];
        for (var col = leftTrack; col < rightTrack; col++) {
            var key = cellKey(col, row);
            var obs = cellObservers[key];
            if (obs) {
                rowData.push(cellEntry({}, obs.cell, trackIsGroup[col]));
                noteCellSent(col, row, obs.cell);
            }
            else {
                rowData.push({ s: clipState_1.CLIP_EMPTY });
            }
        }
        rows.push(rowData);
    }
    (0, utils_1.osc)('/clips/grid', { left: leftTrack, top: topScene, clips: rows });
}
function sendTrackInfo() {
    if (leftTrack < 0)
        return;
    var tracks = [];
    for (var col = leftTrack; col < rightTrack; col++) {
        if (col < trackPaths.length) {
            cellInitApi.id = trackIds[col];
            tracks.push({
                n: (0, utils_1.dequote)(cellInitApi.get('name').toString()),
                c: colorHex(cellInitApi.get('color')),
            });
        }
    }
    (0, utils_1.osc)('/clips/trackInfo', { left: leftTrack, tracks: tracks });
}
function scheduleSceneInfo() {
    if (!sceneInfoTask) {
        sceneInfoTask = new Task(function () {
            sendSceneInfo(false);
        });
    }
    sceneInfoTask.cancel();
    sceneInfoTask.schedule(UPDATE_FLUSH_MS);
}
function buildSceneCache() {
    sceneCache = [];
    for (var row = 0; row < totalScenes; row++) {
        cellInitApi.id = sceneIds[row];
        sceneCache.push({
            n: (0, utils_1.dequote)(cellInitApi.get('name').toString()),
            c: colorHex(cellInitApi.get('color')),
        });
    }
}
// Keep the all-scenes cache in step with what the scene observers see. Without
// this, a scene renamed while on screen reverted to its old cached name as soon
// as it scrolled out of the window and its observer was parked.
function cacheScene(info) {
    var cached = sceneCache[info.sceneIdx];
    if (!cached)
        return;
    cached.n = info.name;
    cached.c = info.color;
}
// The scene list exactly as last sent. applyWindow calls sendSceneInfo on every
// /clipView change, and the list is the SAME nearly every time — resending it
// per scroll step was ~1 message a second of pure repetition (chunked on a big
// set). Only a real difference goes out now. Cleared on refresh so a
// (re)connected app, which has dropped its copy, always gets it once.
var lastScenesJson = '';
// `force` sends even when unchanged — for /requestClipsScenes, which the app
// uses to recover a transfer that failed its checksum.
function sendSceneInfo(force) {
    if (totalScenes <= 0)
        return;
    // Build cache if stale
    if (sceneCache.length !== totalScenes) {
        buildSceneCache();
    }
    var scenes = [];
    for (var row = 0; row < totalScenes; row++) {
        // Use observer data if available, otherwise cached data
        var info = sceneObservers[row];
        var name = info ? info.name : sceneCache[row].n;
        var color = info ? info.color : sceneCache[row].c;
        var scene = { n: name };
        if (color && color !== '000000')
            scene.c = color;
        scenes.push(scene);
    }
    var json = JSON.stringify(scenes);
    if (!force && json === lastScenesJson)
        return;
    lastScenesJson = json;
    (0, utils_1.osc)('/clips/scenes', scenes);
}
// ---------------------------------------------------------------------------
// Background prefetch (off-screen clip slots)
// ---------------------------------------------------------------------------
// Observers only cover the visible window, so a scroll used to show empty or
// stale cells until the /clipView round trip landed. The sweep reads every
// clip slot OUTSIDE the window — no observers, so no symbol cost and nothing
// counting toward Live's observer ceiling — and sends it as /clips/prefetch,
// so the app's grid is already warm when a cell scrolls into view. Scheduling
// and the CPU bounds live in sweep.ts.
//
// Slot ids are read per column straight from the track, NOT through
// ensureTrackSlotIds: that cache is only invalidated by the scene-count watcher,
// which doesn't exist until the clips page has opened, so filling it from here
// could leave it stale for when it does.
var pfApi = null;
var pfCols = [];
var pfColPos = 0;
var pfRows = [];
var pfRowPos = 0;
var pfSlots = null; // clip_slot ids of the column being read
var pfTrackId = 0;
var pfIsGroup = false;
var pfPlaying = clipState_1.NO_SLOT;
var pfFired = clipState_1.NO_SLOT;
var pfArmed = false;
var pfBuf = [];
var pfLastFlush = 0;
// What the APP last received for each cell ("col,row" -> cellSig). Every path
// that sends a whole cell records it here — the sweep, and the observers'
// /clips/grid and /clips/update — so a repeat pass sends only the cells that
// really differ from the app's copy. It used to be CLEARED for any cell that
// had been on screen instead, which after an ordinary scroll around the grid
// re-sent ~300 unchanged cells per pass (measured with /debug/prefetch).
// Cleared whenever the app's cache is known to be invalid.
var pfSent = {};
// A cell's content as a comparable string: the column's track id plus every
// field its wire form carries. Concatenated rather than JSON'd, because the
// observers record every visible cell on each window change. U+0001 can't
// appear in a name, so no two different cells can produce the same string.
function cellSig(trackId, cell, isGroup) {
    var sep = '\u0001';
    var sig = trackId +
        sep +
        cell.state +
        sep +
        cell.name +
        sep +
        cell.color +
        sep +
        cell.hsb +
        sep +
        cell.muted;
    if (isGroup)
        sig += sep + cell.ps + sep + cell.hc;
    return sig;
}
function noteCellSent(col, row, cell) {
    pfSent[cellKey(col, row)] = cellSig(trackIds[col], cell, trackIsGroup[col]);
}
var pfCell = {
    state: clipState_1.CLIP_EMPTY,
    name: '',
    color: '',
    ps: 0,
    hc: 0,
    hsb: 0,
    muted: 0,
};
var prefetch = (0, sweep_1.createSweep)({
    begin: prefetchBegin,
    step: prefetchStep,
    flush: prefetchFlush,
    repeat: function () {
        return !!ctx && ctx.clientAlive();
    },
}, (0, sweep_1.maxScheduler)());
// The app's cache is known to be invalid (connect, refresh, a structure
// change): forget what was sent and start a full pass now.
function restartPrefetch() {
    pfSent = {};
    pfBuf = [];
    prefetch.start();
}
function prefetchBegin() {
    if (!(0, utils_1.clientHasCap)(sweep_1.CAPABILITY_PREFETCH) || trackIds.length === 0)
        return false;
    ensureApis();
    scratchApi.path = 'live_set';
    var sceneCount = (0, utils_1.cleanArr)(scratchApi.get('scenes')).length;
    // The true grid size, so the app drops rows and columns it cached for scenes
    // or tracks that have since been deleted.
    (0, utils_1.osc)('/clips/dims', { t: trackIds.length, s: sceneCount });
    // Columns and rows nearest the window first — what a scroll reveals next.
    pfCols = (0, sweep_1.nearestFirst)(trackIds.length, leftTrack, rightTrack);
    pfRows = (0, sweep_1.nearestFirst)(sceneCount, topScene, bottomScene);
    pfColPos = 0;
    pfSlots = null;
    return true;
}
function prefetchStep() {
    if (pfColPos >= pfCols.length)
        return -1;
    var col = pfCols[pfColPos];
    if (!pfSlots) {
        if (col >= trackIds.length || trackIsChain[col]) {
            pfColPos++;
            return 0;
        }
        // Per-column context, read once: which slot is playing/fired, and arm.
        pfTrackId = trackIds[col];
        pfIsGroup = trackIsGroup[col];
        pfApi.id = pfTrackId;
        pfSlots = (0, utils_1.cleanArr)(pfApi.get('clip_slots'));
        pfPlaying = parseInt(pfApi.get('playing_slot_index').toString());
        pfFired = parseInt(pfApi.get('fired_slot_index').toString());
        pfArmed =
            !!parseInt(pfApi.get('can_be_armed').toString()) &&
                !!parseInt(pfApi.get('arm').toString());
        pfRowPos = 0;
        return 1;
    }
    if (pfRowPos >= pfRows.length) {
        pfSlots = null;
        pfColPos++;
        return 0;
    }
    var row = pfRows[pfRowPos++];
    if (row >= pfSlots.length)
        return 0;
    if (isVisible(col, row))
        return 0; // the observers own it, and record it
    readCellInto(pfApi, pfCell, pfSlots[row], pfIsGroup, row, pfPlaying, pfFired, pfArmed);
    var key = cellKey(col, row);
    var sig = cellSig(pfTrackId, pfCell, pfIsGroup);
    if (pfSent[key] !== sig) {
        pfSent[key] = sig;
        pfBuf.push(cellEntry({ t: col, sc: row }, pfCell, pfIsGroup));
        prefetch.noteSent();
    }
    return 1;
}
function prefetchFlush(done) {
    if (pfBuf.length === 0)
        return;
    var now = Date.now();
    if (!done && now - pfLastFlush < sweep_1.FLUSH_MS)
        return;
    pfLastFlush = now;
    (0, utils_1.osc)('/clips/prefetch', pfBuf);
    pfBuf = [];
}
function prefetchStats() {
    return prefetch.stats;
}
exports.prefetchStats = prefetchStats;
// ---------------------------------------------------------------------------
// Incoming: clipView
// ---------------------------------------------------------------------------
function setupWindow(left, top, right, bottom) {
    ensureApis();
    leftTrack = left;
    topScene = top;
    rightTrack = right;
    bottomScene = bottom;
    // Guard: prevent watcher callbacks from running teardown+applyWindow during setup
    settingUp = true;
    // Set up watchers on first activation
    if (!sceneCountWatcher) {
        sceneCountWatcher = new LiveAPI(onSceneCountChange, 'live_set');
        sceneCountWatcher.property = 'scenes';
    }
    if (!selectedSceneApi) {
        selectedSceneApi = new LiveAPI(onSelectedSceneChange, 'live_set view selected_scene');
        selectedSceneApi.mode = 1;
        selectedSceneApi.property = 'id';
    }
    // Transport observer (created before applyWindow seeds track-play observers, so
    // transportPlaying is current when ensureProgressRunning is first reached). The
    // initial subscription fires onTransportChange with the live value.
    if (!transportApi) {
        transportApi = new LiveAPI(onTransportChange, 'live_set');
        transportApi.property = 'is_playing';
    }
    settingUp = false;
    totalScenes = querySceneCount();
    // Page is (re)active — allow progress polling again. applyWindow →
    // createTrackPlayObservers will kick it off for any playing tracks.
    progressPaused = false;
    applyWindow();
}
function doRefresh(c) {
    (0, utils_1.setOscSink)(c.osc);
    ctx = c;
    // A (re)connected app has cleared its cache, so the whole grid and the scene
    // list go again.
    lastScenesJson = '';
    lastSceneTrigJson = '';
    lastStopAllPending = -1;
    restartPrefetch();
    if (leftTrack < 0)
        return;
    setupWindow(leftTrack, topScene, rightTrack, bottomScene);
}
exports.init = doRefresh;
function requestClipsScenes() {
    sendSceneInfo(true);
}
function clipView(jsonStr) {
    var parsed = JSON.parse(jsonStr.toString());
    var left = parseInt(parsed[0].toString());
    var top = parseInt(parsed[1].toString());
    var right = parseInt(parsed[2].toString());
    var bottom = parseInt(parsed[3].toString());
    if (left === right || top === bottom) {
        // Zero-size window — the clips page is hidden. Keep observers alive (so
        // actions still work on return) but pause progress streaming so we don't
        // poll/send while off-screen.
        progressPaused = true;
        if (progressTask)
            progressTask.cancel();
        progressRunning = false;
        if (viewTask) {
            viewTask.cancel();
            viewTask.freepeer();
            viewTask = null;
        }
        return;
    }
    if (viewTask) {
        viewTask.cancel();
        viewTask.freepeer();
    }
    viewTask = new Task(function () {
        setupWindow(left, top, right, bottom);
    });
    viewTask.schedule(VIEW_DEBOUNCE_MS);
}
// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
function clipLaunch(jsonStr) {
    ensureApis();
    var parsed = JSON.parse(jsonStr.toString());
    var trackIdx = parseInt(parsed[0].toString());
    var sceneIdx = parseInt(parsed[1].toString());
    if (!isClipCol(trackIdx))
        return;
    if (sceneIdx < 0 || sceneIdx >= totalScenes)
        return;
    var selectOnLaunch = shouldSelectOnLaunch();
    scratchApi.path = trackPaths[trackIdx] + ' clip_slots ' + sceneIdx;
    scratchApi.call('fire');
    if (selectOnLaunch)
        selectClipSlot(trackIdx, sceneIdx);
}
function clipRecord(jsonStr) {
    ensureApis();
    var parsed = JSON.parse(jsonStr.toString());
    var trackIdx = parseInt(parsed[0].toString());
    var sceneIdx = parseInt(parsed[1].toString());
    if (!isClipCol(trackIdx))
        return;
    if (sceneIdx < 0 || sceneIdx >= totalScenes)
        return;
    var selectOnLaunch = shouldSelectOnLaunch();
    scratchApi.path = trackPaths[trackIdx] + ' clip_slots ' + sceneIdx;
    scratchApi.call('fire');
    if (selectOnLaunch)
        selectClipSlot(trackIdx, sceneIdx);
}
function clipDelete(jsonStr) {
    ensureApis();
    var parsed = JSON.parse(jsonStr.toString());
    var trackIdx = parseInt(parsed[0].toString());
    var sceneIdx = parseInt(parsed[1].toString());
    if (!isClipCol(trackIdx))
        return;
    if (sceneIdx < 0 || sceneIdx >= totalScenes)
        return;
    scratchApi.path = trackPaths[trackIdx] + ' clip_slots ' + sceneIdx;
    scratchApi.call('delete_clip');
}
function clipSetStopButton(jsonStr) {
    ensureApis();
    var parsed = JSON.parse(jsonStr.toString());
    var trackIdx = parseInt(parsed[0].toString());
    var sceneIdx = parseInt(parsed[1].toString());
    var val = parseInt(parsed[2].toString());
    if (!isClipCol(trackIdx))
        return;
    if (sceneIdx < 0 || sceneIdx >= totalScenes)
        return;
    scratchApi.path = trackPaths[trackIdx] + ' clip_slots ' + sceneIdx;
    scratchApi.set('has_stop_button', val ? 1 : 0);
}
// Activate (1) or deactivate (0) a clip. The muted observer reports it back.
function clipActive(jsonStr) {
    ensureApis();
    var parsed = JSON.parse(jsonStr.toString());
    var trackIdx = parseInt(parsed[0].toString());
    var sceneIdx = parseInt(parsed[1].toString());
    var val = parseInt(parsed[2].toString());
    if (!isClipCol(trackIdx))
        return;
    if (sceneIdx < 0 || sceneIdx >= totalScenes)
        return;
    var slotPath = trackPaths[trackIdx] + ' clip_slots ' + sceneIdx;
    scratchApi.path = slotPath;
    if (!parseInt(scratchApi.get('has_clip').toString()))
        return;
    scratchApi.path = slotPath + ' clip';
    scratchApi.set('muted', val ? 0 : 1);
}
function clipStop(trackIdx) {
    ensureApis();
    var idx = parseInt(trackIdx.toString());
    if (!isClipCol(idx))
        return;
    scratchApi.path = trackPaths[idx];
    scratchApi.call('stop_all_clips');
}
function stopAll() {
    ensureApis();
    scratchApi.path = 'live_set';
    scratchApi.call('stop_all_clips');
}
function sceneLaunch(sceneIdx) {
    ensureApis();
    var idx = parseInt(sceneIdx.toString());
    if (idx < 0 || idx >= totalScenes)
        return;
    var selectOnLaunch = shouldSelectOnLaunch();
    scratchApi.path = 'live_set scenes ' + idx;
    scratchApi.call('fire');
    if (selectOnLaunch) {
        viewApi.set('selected_scene', ['id', parseInt(scratchApi.id.toString())]);
    }
}
function sceneRename(jsonStr) {
    ensureApis();
    var parsed = JSON.parse(jsonStr.toString());
    var idx = parseInt(parsed[0].toString());
    var name = parsed[1].toString();
    if (idx < 0 || idx >= totalScenes)
        return;
    scratchApi.path = 'live_set scenes ' + idx;
    scratchApi.set('name', name);
}
function clipColor(jsonStr) {
    ensureApis();
    var parsed = JSON.parse(jsonStr.toString());
    var trackIdx = parseInt(parsed[0].toString());
    var sceneIdx = parseInt(parsed[1].toString());
    var hexStr = parsed[2].toString();
    if (!isClipCol(trackIdx))
        return;
    if (sceneIdx < 0 || sceneIdx >= totalScenes)
        return;
    // Pre-validate on the slot to avoid v8's noisy 'invalid path' warning when
    // the slot is empty (race with the app's view state).
    var slotPath = trackPaths[trackIdx] + ' clip_slots ' + sceneIdx;
    scratchApi.path = slotPath;
    if (!parseInt(scratchApi.get('has_clip').toString()))
        return;
    // The app's "No Color" sends ''. A clip in Live always has a color, so the
    // nearest thing is what Live gives a new clip: its track's color.
    var color = parseInt(hexStr, 16);
    if (isNaN(color)) {
        scratchApi.path = trackPaths[trackIdx];
        color = parseInt(scratchApi.get('color').toString());
    }
    scratchApi.path = slotPath + ' clip';
    scratchApi.set('color', color);
}
function sceneColor(jsonStr) {
    ensureApis();
    var parsed = JSON.parse(jsonStr.toString());
    var idx = parseInt(parsed[0].toString());
    var hexStr = parsed[1].toString();
    if (idx < 0 || idx >= totalScenes)
        return;
    scratchApi.path = 'live_set scenes ' + idx;
    // The app's "No Color" sends ''. A scene CAN have no color: color_index -1.
    // (parseInt('') is NaN, which Live silently ignored.)
    if (hexStr === '') {
        scratchApi.set('color_index', -1);
    }
    else {
        scratchApi.set('color', parseInt(hexStr, 16));
    }
}
function clipsUpdate(jsonStr) {
    ensureApis();
    var updates = JSON.parse(jsonStr.toString());
    if (!Array.isArray(updates))
        updates = [updates];
    for (var i = 0; i < updates.length; i++) {
        var u = updates[i];
        var trackIdx = parseInt(u.t.toString());
        var sceneIdx = parseInt(u.sc.toString());
        if (!isClipCol(trackIdx))
            continue;
        if (sceneIdx < 0 || sceneIdx >= totalScenes)
            continue;
        // Pre-validate on the slot to avoid v8's noisy 'invalid path' warning
        // and skip empty slots in one check.
        var slotPath = trackPaths[trackIdx] + ' clip_slots ' + sceneIdx;
        scratchApi.path = slotPath;
        if (!parseInt(scratchApi.get('has_clip').toString()))
            continue;
        scratchApi.path = slotPath + ' clip';
        if (u.n != null)
            scratchApi.set('name', u.n.toString());
    }
}
function captureScene() {
    ensureApis();
    scratchApi.path = 'live_set';
    scratchApi.call('capture_and_insert_scene');
}
var routes = [
    { prefix: '/requestClipsScenes', parse: 'bare', fn: requestClipsScenes },
    { prefix: '/clipView', parse: 'val', fn: clipView },
    { prefix: '/clipLaunch', parse: 'val', fn: clipLaunch },
    { prefix: '/clipRecord', parse: 'val', fn: clipRecord },
    { prefix: '/clipDelete', parse: 'val', fn: clipDelete },
    { prefix: '/clipSetStopButton', parse: 'val', fn: clipSetStopButton },
    { prefix: '/clipActive', parse: 'val', fn: clipActive },
    { prefix: '/clipStop', parse: 'val', fn: clipStop },
    { prefix: '/clipColor', parse: 'val', fn: clipColor },
    { prefix: '/clips/update', parse: 'val', fn: clipsUpdate },
    { prefix: '/sceneLaunch', parse: 'val', fn: sceneLaunch },
    { prefix: '/sceneRename', parse: 'val', fn: sceneRename },
    { prefix: '/sceneColor', parse: 'val', fn: sceneColor },
    { prefix: '/stopAll', parse: 'bare', fn: stopAll },
    { prefix: '/captureScene', parse: 'bare', fn: captureScene },
];
exports.routes = routes;
log('reloaded k4-clipView');
