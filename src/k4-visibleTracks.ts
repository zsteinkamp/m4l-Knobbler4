import {
  cleanArr,
  clientHasCap,
  colorToString,
  dequote,
  logFactory,
  osc,
  parseIdValue,
  setOscSink,
  setVisibleTracks,
  truncate,
  TrackInfo,
} from './utils'
import { apiId, apiValid, disableObs, obsById, reArm } from './liveApi'
import config from './k4-config'
import {
  noFn,
  TYPE_TRACK,
  TYPE_RETURN,
  TYPE_MAIN,
  TYPE_GROUP,
  TYPE_CHAIN,
  MAX_NAME_LEN,
  CAPABILITY_MIXER_CHAINS,
} from './consts'

const log = logFactory(config)

// Orchestrator context (set in init) — its notifyVisibleTracks() fans a
// track-list change out to the consumers (clip/mixer) + the notify outlet.
let ctx: AppContext = null

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let scratchApi: LiveAPI = null
let visibleTracksWatcher: LiveAPI = null
let returnTracksWatcher: LiveAPI = null

let trackList: TrackInfo[] = []
// In Live a track must be SELECTED to rename or recolor it, so a single pair of
// path-following observers on the selected track catches every user edit — no
// need for per-track observers (which would also push N instances toward Live's
// observer ceiling in multiplayer). The visible_tracks / return_tracks watchers
// cover list membership and folding.
let selTrackNameApi: LiveAPI = null
let selTrackColorApi: LiveAPI = null
let selTrackDevicesApi: LiveAPI = null
let trackUpdateDebounceTask: MaxTask = null

function ensureApis() {
  if (!scratchApi) scratchApi = new LiveAPI(noFn, 'live_set')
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
let chainApi: LiveAPI = null
function chainReader(id: number): LiveAPI {
  if (!chainApi) chainApi = new LiveAPI(noFn, '')
  chainApi.id = id
  return chainApi
}

// The rack a track or chain unfolds: its first device that can show chains.
function showableRack(ownerId: number): number {
  const devices = cleanArr(chainReader(ownerId).get('devices'))
  for (let i = 0; i < devices.length; i++) {
    const api = chainReader(devices[i])
    if (api.type === 'RackDevice' && +api.get('can_show_chains')) {
      return devices[i]
    }
  }
  return 0
}

// Watches collected while building, bound by rebindWatches: [id, property].
let watchList: [number, string][] = []

function appendChains(ret: TrackInfo[], ownerId: number, rackId: number) {
  watchList.push([rackId, 'chains'], [rackId, 'return_chains'])
  const rack = chainReader(rackId)
  const ids = cleanArr(rack.get('chains')).concat(
    cleanArr(rack.get('return_chains'))
  )
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]
    const api = chainReader(id)
    const entry: TrackInfo = {
      id: id,
      type: TYPE_CHAIN,
      name: truncate(dequote(api.get('name').toString()), MAX_NAME_LEN),
      color: colorToString(api.get('color').toString()),
      path: api.unquotedpath,
      parentId: ownerId,
    }
    ret.push(entry)
    watchList.push([id, 'name'], [id, 'color'], [id, 'devices'])
    const nested = showableRack(id)
    if (nested) {
      entry.canShowChains = true
      watchList.push([nested, 'is_showing_chains'])
      if (+chainReader(nested).get('is_showing_chains')) {
        appendChains(ret, id, nested)
      }
    }
  }
}

function buildTrackList(): TrackInfo[] {
  const ret: TrackInfo[] = []
  const withChains = clientHasCap(CAPABILITY_MIXER_CHAINS)
  watchList = []

  // visible tracks (respects group folding)
  scratchApi.path = 'live_set'
  const trackIds = cleanArr(scratchApi.get('visible_tracks'))
  for (const id of trackIds) {
    scratchApi.id = id
    const isFoldable = parseInt(scratchApi.get('is_foldable').toString())
    const parentId = cleanArr(scratchApi.get('group_track'))[0] || 0
    const entry: TrackInfo = {
      id: id,
      type: isFoldable ? TYPE_GROUP : TYPE_TRACK,
      name: truncate(scratchApi.get('name').toString(), MAX_NAME_LEN),
      color: colorToString(scratchApi.get('color').toString()),
      path: scratchApi.unquotedpath,
      parentId: parentId,
    }
    ret.push(entry)
    if (withChains && !isFoldable && +scratchApi.get('can_show_chains')) {
      entry.canShowChains = true
      watchList.push([id, 'is_showing_chains'])
      if (+scratchApi.get('is_showing_chains')) {
        const rackId = showableRack(id)
        if (rackId) appendChains(ret, id, rackId)
      }
    }
  }

  // return tracks
  scratchApi.path = 'live_set'
  const returnIds = cleanArr(scratchApi.get('return_tracks'))
  for (const id of returnIds) {
    scratchApi.id = id
    ret.push({
      id: id,
      type: TYPE_RETURN,
      name: truncate(scratchApi.get('name').toString(), MAX_NAME_LEN),
      color: colorToString(scratchApi.get('color').toString()),
      path: scratchApi.unquotedpath,
      parentId: 0,
    })
  }

  // master track
  scratchApi.path = 'live_set'
  const mainId = cleanArr(scratchApi.get('master_track'))[0]
  scratchApi.id = mainId
  ret.push({
    id: mainId,
    type: TYPE_MAIN,
    name: truncate(scratchApi.get('name').toString(), MAX_NAME_LEN),
    color: colorToString(scratchApi.get('color').toString()),
    path: scratchApi.unquotedpath,
    parentId: 0,
  })

  return ret
}

// ---------------------------------------------------------------------------
// Send
// ---------------------------------------------------------------------------

function sendVisibleTracks() {
  // Send to app via chunked OSC
  const items = trackList.map(function (t) {
    return [
      t.type,
      t.id,
      t.name,
      t.color,
      null,
      null,
      t.parentId,
      t.canShowChains ? 1 : 0,
    ]
  })
  osc('/visibleTracks', items)

  // Write to shared dict, then notify mixer/clips
  setVisibleTracks(trackList)
  ctx.notifyVisibleTracks()
}

// ---------------------------------------------------------------------------
// Selected-track name/color observers
// ---------------------------------------------------------------------------

function findTrack(id: number): TrackInfo | null {
  for (let i = 0; i < trackList.length; i++) {
    if (trackList[i].id === id) return trackList[i]
  }
  return null
}

// Fires on name edits of the selected track AND on selection changes (the
// path-following observer re-resolves). The change guard makes a mere selection
// change a no-op; only a real rename re-sends.
function onSelTrackNameChange(args: any[]) {
  if (args[0] !== 'name') return
  const t = findTrack(apiId(selTrackNameApi))
  if (!t) return
  const newName = truncate(dequote(args[1].toString()), MAX_NAME_LEN)
  if (t.name === newName) return
  t.name = newName
  scheduleTrackUpdate()
}

function onSelTrackColorChange(args: any[]) {
  if (args[0] !== 'color') return
  const t = findTrack(apiId(selTrackColorApi))
  if (!t) return
  const newColor = colorToString(args[1].toString())
  if (t.color === newColor) return
  t.color = newColor
  scheduleTrackUpdate()
}

function scheduleTrackUpdate() {
  if (!trackUpdateDebounceTask) {
    trackUpdateDebounceTask = new Task(function () {
      sendVisibleTracks()
    }) as MaxTask
  }
  trackUpdateDebounceTask.cancel()
  trackUpdateDebounceTask.schedule(50)
}

// ---------------------------------------------------------------------------
// Watchers
// ---------------------------------------------------------------------------

function rebuild() {
  ensureApis()
  trackList = buildTrackList()
  rebindWatches()
  sendVisibleTracks()
}

function onVisibleTracksChange(args: any[]) {
  if (args[0] !== 'visible_tracks') return
  rebuild()
}

function onReturnTracksChange(args: any[]) {
  if (args[0] !== 'return_tracks') return
  rebuild()
}

// Chain watches: owners' is_showing_chains, shown racks' chains and
// return_chains, and each listed chain's name, color and devices (a rack added
// to a chain makes it unfoldable). One pool, grow-only, re-pointed by id and
// parked, never torn down (teardown leaks symbols; see CLAUDE.md). Any real
// change rebuilds the list; re-pointing fires each callback once with the
// current value, which `binding` ignores.
const chainWatches: LiveAPI[] = []
let binding = false

let rebuildTask: MaxTask = null
function scheduleRebuild() {
  if (binding) return
  if (!rebuildTask) {
    rebuildTask = new Task(function () {
      rebuild()
    }) as MaxTask
  }
  rebuildTask.cancel()
  rebuildTask.schedule(50)
}

function onChainWatch(args: any[]) {
  if (binding || args[0] === 'id') return
  scheduleRebuild()
}

function rebindWatches() {
  binding = true
  for (let i = chainWatches.length; i < watchList.length; i++) {
    chainWatches.push(obsById(0, onChainWatch))
  }
  for (let i = 0; i < chainWatches.length; i++) {
    if (i < watchList.length) {
      reArm(chainWatches[i], watchList[i][0], watchList[i][1])
    } else {
      disableObs(chainWatches[i])
    }
  }
  binding = false
}

// A rack added to or removed from the selected track makes it (un)foldable.
// Fires on every selection change too, so it rebuilds only when the track's
// can_show_chains disagrees with the list.
function onSelTrackDevicesChange(args: any[]) {
  if (args[0] !== 'devices') return
  if (!clientHasCap(CAPABILITY_MIXER_CHAINS)) return
  const t = findTrack(apiId(selTrackDevicesApi))
  if (!t || t.type !== TYPE_TRACK) return
  const can = !!+selTrackDevicesApi.get('can_show_chains')
  if (can !== !!t.canShowChains) scheduleRebuild()
}

// /toggleChains <id>: show or hide a track's or chain's rack chains in Live's
// mixer, which the watches turn into a new list.
function toggleChains(val: any) {
  ensureApis()
  const id = parseInt(val)
  if (!id) return
  scratchApi.id = id
  if (!apiValid(scratchApi)) return
  let target = 0
  if (scratchApi.type === 'Track') {
    if (+scratchApi.get('can_show_chains')) target = id
  } else if (/Chain$/.test(scratchApi.type)) {
    target = showableRack(id)
  }
  if (!target) return
  scratchApi.id = target
  scratchApi.set(
    'is_showing_chains',
    +scratchApi.get('is_showing_chains') ? 0 : 1
  )
}

// ---------------------------------------------------------------------------
// Incoming Messages
// ---------------------------------------------------------------------------

// Rebuilt every time: it's asked once per connect, and the app's capabilities
// (whether to list chains) arrive with that connect.
function requestVisibleTracks() {
  rebuild()
}

// ---------------------------------------------------------------------------
// Nav panel edits
// ---------------------------------------------------------------------------
// The selected-track observers above only follow the SELECTED track, and the
// nav panel can rename or recolor any row, so these update the cached entry
// themselves and resend through the same debounce.

function pointAtTrack(id: number): boolean {
  ensureApis()
  scratchApi.id = id
  return apiValid(scratchApi) && scratchApi.type === 'Track'
}

// /nav/renameTrack '[trackId, name]'
function renameTrack(jsonStr: string) {
  const edit = parseIdValue(jsonStr)
  if (!edit || !pointAtTrack(edit.id)) return
  scratchApi.set('name', edit.value.toString())
  const t = findTrack(edit.id)
  if (!t) return
  t.name = truncate(dequote(scratchApi.get('name').toString()), MAX_NAME_LEN)
  scheduleTrackUpdate()
}

// /nav/colorTrack '[trackId, "RRGGBB"]'. Live snaps to the nearest color in its
// chooser, so the cache takes the color read back, not the one requested.
function colorTrack(jsonStr: string) {
  const edit = parseIdValue(jsonStr)
  if (!edit || !pointAtTrack(edit.id)) return
  scratchApi.set('color', parseInt(edit.value.toString(), 16))
  const t = findTrack(edit.id)
  if (!t) return
  t.color = colorToString(scratchApi.get('color').toString())
  scheduleTrackUpdate()
}

function init(c: AppContext) {
  setOscSink(c.osc)
  ctx = c
  ensureApis()

  if (!visibleTracksWatcher) {
    visibleTracksWatcher = new LiveAPI(onVisibleTracksChange, 'live_set')
    visibleTracksWatcher.property = 'visible_tracks'
  }
  if (!returnTracksWatcher) {
    returnTracksWatcher = new LiveAPI(onReturnTracksChange, 'live_set')
    returnTracksWatcher.property = 'return_tracks'
  }
  if (!selTrackNameApi) {
    selTrackNameApi = new LiveAPI(
      onSelTrackNameChange,
      'live_set view selected_track'
    )
    selTrackNameApi.mode = 1
    selTrackNameApi.property = 'name'
  }
  if (!selTrackColorApi) {
    selTrackColorApi = new LiveAPI(
      onSelTrackColorChange,
      'live_set view selected_track'
    )
    selTrackColorApi.mode = 1
    selTrackColorApi.property = 'color'
  }

  if (!selTrackDevicesApi) {
    selTrackDevicesApi = new LiveAPI(
      onSelTrackDevicesChange,
      'live_set view selected_track'
    )
    selTrackDevicesApi.mode = 1
    selTrackDevicesApi.property = 'devices'
  }

  rebuild()
}

const routes: Route[] = [
  { prefix: '/requestVisibleTracks', parse: 'bare', fn: requestVisibleTracks },
  { prefix: '/nav/renameTrack', parse: 'val', fn: renameTrack },
  { prefix: '/nav/colorTrack', parse: 'val', fn: colorTrack },
  { prefix: '/toggleChains', parse: 'val', fn: toggleChains },
]

log('reloaded k4-visibleTracks')

export { routes, init }
