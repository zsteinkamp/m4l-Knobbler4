import {
  cleanArr,
  clientHasCap,
  colorToString,
  fixFloat,
  getVisibleTracksList,
  logFactory,
  setOscSink,
  meterVal,
  osc,
  pauseUnpause,
  PauseState,
  TrackInfo,
} from './utils'
import { detach, obsById, reArm } from './liveApi'
import config from './k4-config'
import {
  noFn,
  MAX_SENDS,
  PAUSE_MS,
  METER_FLUSH_MS,
  TYPE_TRACK,
  TYPE_RETURN,
  TYPE_MAIN,
  TYPE_CHAIN,
  DEFAULT_COLOR,
  isMixerPageName,
} from './consts'
import {
  CAPABILITY_PREFETCH,
  FLUSH_MS,
  createSweep,
  maxScheduler,
  nearestFirst,
} from './sweep'
import {
  handleExclusiveArm,
  toggleXFade as toggleXFadeShared,
  enableArm,
  disableArm,
  disableTrackInput,
  getRecordStatus,
  setParamValue,
  resetParamValue,
  effectiveMute,
  toggleMute as toggleMuteShared,
  toggleSolo as toggleSoloShared,
  xfadeAB,
} from './mixerUtils'

const log = logFactory(config)

// Orchestrator context (set in init) — used to reach the sidebar mixer.
let ctx: AppContext = null

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type StripObservers = {
  trackId: number
  trackApi: LiveAPI
  colorApi: LiveAPI
  muteApi: LiveAPI
  mutedViaSoloApi: LiveAPI
  soloApi: LiveAPI
  armApi: LiveAPI
  devicesApi: LiveAPI
  meterLeftApi: LiveAPI
  meterRightApi: LiveAPI
  meterLevelApi: LiveAPI
  mixerApi: LiveAPI
  volApi: LiveAPI
  volAutoApi: LiveAPI
  // Chains only: volume/pan `state`, to notice a macro taking them over.
  volStateApi: LiveAPI
  panStateApi: LiveAPI
  panApi: LiveAPI
  sendApis: LiveAPI[]
  pause: Record<string, PauseState>
  stripIndex: number
  canBeArmed: boolean
  hasOutput: boolean
  isMain: boolean
  // A rack chain Live shows in its mixer (TYPE_CHAIN in the track list). It
  // has mute/solo/volume/pan like a track but no arm, meters or crossfade, and
  // its sends go to the rack's return chains, so the mixer gives it none.
  isChain: boolean
  initialized: boolean
}

// A parameter a macro (or a Max device) controls: Live greys it out with a
// green dot and refuses direct changes. Only a rack chain's mixer can be
// macro-mapped; a track's never is.
function paramLocked(api: LiveAPI): number {
  return parseInt(api.get('is_enabled').toString()) ? 0 : 1
}

function isChainApi(api: LiveAPI): boolean {
  return /Chain$/.test(String(api.type))
}

// A chain's solo is exclusive among its rack's chains (when Live's Exclusive
// Solo is on), not among the set's tracks.
function toggleChainSolo(chainApi: LiveAPI) {
  const chainId = parseInt(chainApi.id.toString())
  const next = parseInt(chainApi.get('solo').toString()) ? 0 : 1
  if (next) {
    scratchApi.path = 'live_set'
    if (parseInt(scratchApi.get('exclusive_solo').toString()) === 1) {
      scratchApi.id = chainId
      scratchApi.id = parseInt(scratchApi.get('canonical_parent')[1] as any)
      const siblings = cleanArr(scratchApi.get('chains')).concat(
        cleanArr(scratchApi.get('return_chains'))
      )
      for (let i = 0; i < siblings.length; i++) {
        if (siblings[i] === chainId) continue
        scratchApi.id = siblings[i]
        scratchApi.set('solo', 0)
      }
    }
  }
  chainApi.set('solo', next)
  return next
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// Module-level scratchpads for one-off lookups (reuse via .path is fastest)
// Lazily initialized to avoid "Live API is not initialized" at load time
let scratchApi: LiveAPI = null
function ensureApis() {
  if (!scratchApi) scratchApi = new LiveAPI(noFn, 'live_set')
}

const DEFAULT_VISIBLE_COUNT = 18
const MAX_STRIP_IDX = 128
// Small coalescing window for /mixerView. The app already debounces (~100ms
// after scroll settles), so the device just needs to merge any back-to-back
// requests rather than ride out a whole scroll gesture.
const MIXERVIEW_DEBOUNCE_MS = 40

// Pre-computed OSC address strings for mixer strips
const SA_VOL: string[] = []
const SA_VOLSTR: string[] = []
const SA_VOLAUTO: string[] = []
const SA_VOLLOCK: string[] = []
const SA_PANLOCK: string[] = []
const SA_PAN: string[] = []
const SA_PANSTR: string[] = []
const SA_MUTE: string[] = []
const SA_SOLO: string[] = []
const SA_ARM: string[] = []
const SA_INPUT: string[] = []
const SA_HASOUTPUT: string[] = []
const SA_XFADEA: string[] = []
const SA_XFADEB: string[] = []
const SA_XFADEASSIGN: string[] = []
const SA_NAME: string[] = []
const SA_COLOR: string[] = []
const SA_TYPE: string[] = []
const SA_SEND: string[][] = []
for (let _i = 0; _i < MAX_STRIP_IDX; _i++) {
  const _p = '/mixer/' + _i + '/'
  SA_VOL[_i] = _p + 'vol'
  SA_VOLSTR[_i] = _p + 'volStr'
  SA_VOLAUTO[_i] = _p + 'volAuto'
  SA_VOLLOCK[_i] = _p + 'volLock'
  SA_PANLOCK[_i] = _p + 'panLock'
  SA_PAN[_i] = _p + 'pan'
  SA_PANSTR[_i] = _p + 'panStr'
  SA_MUTE[_i] = _p + 'mute'
  SA_SOLO[_i] = _p + 'solo'
  SA_ARM[_i] = _p + 'recordArm'
  SA_INPUT[_i] = _p + 'inputEnabled'
  SA_HASOUTPUT[_i] = _p + 'hasOutput'
  SA_XFADEA[_i] = _p + 'xFadeA'
  SA_XFADEB[_i] = _p + 'xFadeB'
  SA_XFADEASSIGN[_i] = _p + 'xFadeAssign'
  SA_NAME[_i] = _p + 'name'
  SA_COLOR[_i] = _p + 'color'
  SA_TYPE[_i] = _p + 'type'
  SA_SEND[_i] = []
  for (let _j = 0; _j < MAX_SENDS; _j++) {
    SA_SEND[_i][_j] = _p + 'send' + (_j + 1)
  }
}
// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let trackList: TrackInfo[] = []
let leftIndex = -1
let visibleCount = 0

// Observers keyed by track ID — kept WARM across scrolls (not torn down the
// instant a strip leaves the viewport), so scroll-back is instant with low GC
// churn (commit 94e86ea). Bounded to a WARM_MARGIN buffer around the viewport
// (applyWindow evicts strips outside it) so multiplayer — N instances on one
// Live set — can't climb toward Live's observer ceiling and freeze change
// notifications. Mirrors the clip-view bound (see k4-clipView applyWindow).
const WARM_MARGIN = 0.5 // keep this fraction of the viewport warm on each side
let observersByTrackId: Record<number, StripObservers> = {}

// Free pool of parked strip-observer objects (stripIndex = -1, meters disabled).
// On scroll, strips leaving the warm window are parked here and RE-POINTED to
// newly-warm tracks instead of being torn down — teardown leaks ~6 symbols per
// observer, re-point is free (see CLAUDE.md). Real teardown happens only on a
// full rebuild. The cap bounds the pool; overflow (rare) is torn down.
let stripPool: StripObservers[] = []
const POOL_CAP = 64

// Track IDs for which sendStripState has been called in the current visible window.
// Rebuilt each applyWindow so strips leaving the visible range get state re-sent
// if they scroll back in (observer callbacks don't fire while !isVisible).
let visibleStateSet: Record<number, boolean> = {}

let metersEnabled = true
let onMixerPage = false
let meterBuffer: number[] = []
let meterDirty = false
let meterFlushTask: MaxTask = null
let mixerViewTask: MaxTask = null

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isVisible(strip: StripObservers): boolean {
  return (
    strip.stripIndex >= leftIndex && strip.stripIndex < leftIndex + visibleCount
  )
}

function stripPause(strip: StripObservers, key: string) {
  if (!strip.pause[key]) {
    strip.pause[key] = { paused: false, task: null }
  }
  pauseUnpause(strip.pause[key], PAUSE_MS)
}

function sendSoloCount() {
  ensureApis()
  let count = 0
  scratchApi.path = 'live_set'
  const tracks = cleanArr(scratchApi.get('tracks'))
  const returns = cleanArr(scratchApi.get('return_tracks'))
  const all = tracks.concat(returns)
  for (let i = 0; i < all.length; i++) {
    scratchApi.id = all[i]
    if (parseInt(scratchApi.get('solo').toString())) {
      count++
    }
  }
  osc('/mixer/soloCount', count)
}

function sendReturnTrackColors() {
  const returns = trackList.filter(function (t) {
    return t.type === TYPE_RETURN
  })
  const colors: string[] = []
  for (let i = 0; i < MAX_SENDS; i++) {
    if (returns[i]) {
      colors.push('#' + returns[i].color)
    } else {
      colors.push('#' + DEFAULT_COLOR)
    }
  }
  osc('/mixer/returnTrackColors', colors)
}

// ---------------------------------------------------------------------------
// Meter Observers
// ---------------------------------------------------------------------------

// Create the 3 meter observers once. output_meter_* are Track properties — bound
// by track id. Created lazily, re-pointed with the strip, and toggled on/off via
// setMetersActive rather than torn down (teardown leaks symbols — see the
// observer-lifecycle section in CLAUDE.md). The stripIndex < 0 guard skips parked
// strips, whose buffer slot is invalid.
function ensureMeterApis(strip: StripObservers) {
  if (strip.meterLeftApi) return
  strip.meterLeftApi = obsById(
    strip.trackId,
    function (args: any[]) {
      if (strip.stripIndex < 0 || args[0] !== 'output_meter_left') return
      const v = meterVal(args[1])
      const off = strip.stripIndex * 3
      if (v !== meterBuffer[off]) {
        meterBuffer[off] = v
        meterDirty = true
      }
    },
    'output_meter_left'
  )

  strip.meterRightApi = obsById(
    strip.trackId,
    function (args: any[]) {
      if (strip.stripIndex < 0 || args[0] !== 'output_meter_right') return
      const v = meterVal(args[1])
      const off = strip.stripIndex * 3 + 1
      if (v !== meterBuffer[off]) {
        meterBuffer[off] = v
        meterDirty = true
      }
    },
    'output_meter_right'
  )

  strip.meterLevelApi = obsById(
    strip.trackId,
    function (args: any[]) {
      if (strip.stripIndex < 0 || args[0] !== 'output_meter_level') return
      const v = meterVal(args[1])
      const off = strip.stripIndex * 3 + 2
      if (v !== meterBuffer[off]) {
        meterBuffer[off] = v
        meterDirty = true
      }
    },
    'output_meter_level'
  )
}

// Subscribe/unsubscribe the meter observers without tearing them down (property
// '' unsubscribes — free; teardown leaks). Keeps meters live only for visible
// strips while the objects stay pooled.
function setMetersActive(strip: StripObservers, active: boolean) {
  if (!strip.meterLeftApi) return
  strip.meterLeftApi.property = active ? 'output_meter_left' : ''
  strip.meterRightApi.property = active ? 'output_meter_right' : ''
  strip.meterLevelApi.property = active ? 'output_meter_level' : ''
}

function teardownMeterObservers(strip: StripObservers) {
  if (strip.meterLeftApi) {
    detach(strip.meterLeftApi)
    strip.meterLeftApi = null
  }
  if (strip.meterRightApi) {
    detach(strip.meterRightApi)
    strip.meterRightApi = null
  }
  if (strip.meterLevelApi) {
    detach(strip.meterLevelApi)
    strip.meterLevelApi = null
  }
  // Zero out this strip's slots in the buffer
  const baseOffset = strip.stripIndex * 3
  if (baseOffset >= 0 && baseOffset + 2 < meterBuffer.length) {
    meterBuffer[baseOffset] = 0
    meterBuffer[baseOffset + 1] = 0
    meterBuffer[baseOffset + 2] = 0
  }
}

// ---------------------------------------------------------------------------
// Meter Flush Timer
// ---------------------------------------------------------------------------

function flushMeters() {
  if (!meterDirty) return
  meterDirty = false
  osc('/mixer/meters', meterBuffer)
}

function startMeterFlush() {
  if (meterFlushTask) return
  meterFlushTask = new Task(function () {
    flushMeters()
    meterFlushTask.schedule(METER_FLUSH_MS)
  }) as MaxTask
  meterFlushTask.schedule(METER_FLUSH_MS)
}

function stopMeterFlush() {
  if (!meterFlushTask) return
  meterFlushTask.cancel()
  meterFlushTask.freepeer()
  meterFlushTask = null
}

// ---------------------------------------------------------------------------
// Observer Creation / Teardown
// ---------------------------------------------------------------------------

// Whether the track currently produces audio output (audio track, or a MIDI
// track with an instrument) and so HAS output_meter_* properties. Master has no
// has_audio_output property and always outputs audio. has_audio_output isn't
// observable, but `devices` is — see onDevicesChange.
function readHasOutput(strip: StripObservers): boolean {
  if (strip.isMain) return true
  return !!parseInt(strip.trackApi.get('has_audio_output').toString())
}

// The track's devices list changed (e.g. an instrument added to / removed from a
// MIDI track) — its audio output may have appeared or disappeared. Re-read and,
// if it flipped, update the app's meter flag and (de)activate the meter
// observers so we never bind output_meter_* on a pure-MIDI track.
function onDevicesChange(strip: StripObservers) {
  if (!strip.initialized) return
  const has = readHasOutput(strip)
  if (has === strip.hasOutput) return
  strip.hasOutput = has
  if (!isVisible(strip)) return
  osc(SA_HASOUTPUT[strip.stripIndex], has ? 1 : 0)
  if (metersEnabled && has && !strip.isChain) {
    ensureMeterApis(strip)
    setMetersActive(strip, true)
  } else {
    setMetersActive(strip, false)
  }
}

function createStripObservers(
  trackId: number,
  stripIdx: number
): StripObservers {
  const strip: StripObservers = {
    trackId: trackId,
    trackApi: null,
    colorApi: null,
    muteApi: null,
    mutedViaSoloApi: null,
    soloApi: null,
    armApi: null,
    devicesApi: null,
    meterLeftApi: null,
    meterRightApi: null,
    meterLevelApi: null,
    mixerApi: null,
    volApi: null,
    volAutoApi: null,
    volStateApi: null,
    panStateApi: null,
    panApi: null,
    sendApis: [],
    pause: {},
    stripIndex: stripIdx,
    canBeArmed: false,
    hasOutput: false,
    isMain: false,
    isChain: false,
    initialized: false,
  }

  // Resolve the track + its mixer children by id up front (id-list reads don't
  // intern), then bind every observer by .id instead of by path string — so the
  // whole strip costs 0 symbols. trackPath is read only for the isMain check
  // (reads don't intern; we never assign it to a .path). See obsById.
  scratchApi.id = trackId
  const trackPath = scratchApi.unquotedpath
  strip.isMain = trackPath.indexOf('master_track') > -1
  strip.isChain = isChainApi(scratchApi)
  strip.canBeArmed =
    !strip.isMain &&
    !strip.isChain &&
    !!parseInt(scratchApi.get('can_be_armed').toString())
  const mixerId = cleanArr(scratchApi.get('mixer_device'))[0]
  scratchApi.id = mixerId
  const volId = cleanArr(scratchApi.get('volume'))[0]
  const panId = cleanArr(scratchApi.get('panning'))[0]
  const sendIds = strip.isChain ? [] : cleanArr(scratchApi.get('sends'))

  // Color API — separate observer for track color changes
  strip.colorApi = obsById(
    trackId,
    function (args: any[]) {
      if (args[0] === 'color') {
        const newColor = colorToString(args[1].toString())
        for (let j = 0; j < trackList.length; j++) {
          if (trackList[j].id === strip.trackId) {
            trackList[j].color = newColor
            break
          }
        }
      }
    },
    'color'
  )

  // Track API — used for querying properties (no observer)
  strip.trackApi = obsById(trackId, noFn)

  // Mute, solo, arm — separate observers (master track lacks these)
  if (!strip.isMain) {
    strip.muteApi = obsById(
      trackId,
      function (args: any[]) {
        if (args[0] === 'mute' && strip.initialized && isVisible(strip)) {
          emitEffectiveMute(strip)
        }
      },
      'mute'
    )

    // muted_via_solo also lights the mute indicator so the user sees that
    // soloing another track has effectively muted this one.
    strip.mutedViaSoloApi = obsById(
      trackId,
      function (args: any[]) {
        if (
          args[0] === 'muted_via_solo' &&
          strip.initialized &&
          isVisible(strip)
        ) {
          emitEffectiveMute(strip)
        }
      },
      'muted_via_solo'
    )

    strip.soloApi = obsById(
      trackId,
      function (args: any[]) {
        if (args[0] === 'solo' && strip.initialized && isVisible(strip)) {
          osc(SA_SOLO[strip.stripIndex], parseInt(args[1].toString()))
          sendSoloCount()
        }
      },
      'solo'
    )
  }

  if (strip.canBeArmed) {
    strip.armApi = obsById(
      trackId,
      function (args: any[]) {
        if (args[0] === 'arm' && strip.initialized && isVisible(strip)) {
          osc(SA_ARM[strip.stripIndex], parseInt(args[1].toString()))
        }
      },
      'arm'
    )
  }

  // Gate meters on REAL audio output: a MIDI-output track has no output_meter_*
  // property, and binding a meter observer on it logs a [v8] "Tracks with MIDI
  // output have no 'output_meter_left' property" warning (and makes the app draw
  // a dead meter). Only meters are gated — vol/pan/send sliders stay live. The
  // `devices` observer keeps hasOutput live if the track gains/loses an
  // instrument while visible (has_audio_output itself isn't observable).
  strip.hasOutput = readHasOutput(strip)
  if (!strip.isMain) {
    strip.devicesApi = obsById(
      trackId,
      function (args: any[]) {
        if (args[0] === 'devices') onDevicesChange(strip)
      },
      'devices'
    )
  }

  // Meter observers are managed separately by applyWindow (visible tracks only)

  // Mixer device — observe crossfade_assign (master track lacks this)
  strip.mixerApi = obsById(mixerId, function (args: any[]) {
    if (
      args[0] === 'crossfade_assign' &&
      strip.initialized &&
      isVisible(strip)
    ) {
      const xVal = parseInt(args[1].toString())
      osc(SA_XFADEA[strip.stripIndex], xVal === 0 ? 1 : 0)
      osc(SA_XFADEB[strip.stripIndex], xVal === 2 ? 1 : 0)
    }
  })
  if (!strip.isMain && !strip.isChain) {
    strip.mixerApi.property = 'crossfade_assign'
  }

  // Volume observer
  strip.volApi = obsById(
    volId,
    function (args: any[]) {
      if (args[0] !== 'value' || !strip.initialized || !isVisible(strip)) return
      if (!strip.pause['vol'] || !strip.pause['vol'].paused) {
        const fVal = parseFloat(args[1]) || 0
        osc(SA_VOL[strip.stripIndex], fVal)
        const str = strip.volApi.call('str_for_value', fixFloat(fVal)) as any
        osc(SA_VOLSTR[strip.stripIndex], str ? str.toString() : '')
      }
    },
    'value'
  )

  // Volume automation state observer
  strip.volAutoApi = obsById(
    volId,
    function (args: any[]) {
      if (
        args[0] === 'automation_state' &&
        strip.initialized &&
        isVisible(strip)
      ) {
        osc(SA_VOLAUTO[strip.stripIndex], parseInt(args[1].toString()))
      }
    },
    'automation_state'
  )

  // Pan observer
  strip.panApi = obsById(
    panId,
    function (args: any[]) {
      if (args[0] !== 'value' || !strip.initialized || !isVisible(strip)) return
      if (!strip.pause['pan'] || !strip.pause['pan'].paused) {
        const fVal = parseFloat(args[1]) || 0
        osc(SA_PAN[strip.stripIndex], fVal)
        const str = strip.panApi.call('str_for_value', fixFloat(fVal)) as any
        osc(SA_PANSTR[strip.stripIndex], str ? str.toString() : '')
      }
    },
    'value'
  )

  // Macro locks (chains only). Live reports a parameter's lock through
  // is_enabled, which isn't observable; `state` is, and changes with it.
  if (strip.isChain) {
    strip.volStateApi = obsById(
      volId,
      function (args: any[]) {
        if (args[0] !== 'state' || !strip.initialized || !isVisible(strip))
          return
        osc(SA_VOLLOCK[strip.stripIndex], paramLocked(strip.volApi))
      },
      'state'
    )
    strip.panStateApi = obsById(
      panId,
      function (args: any[]) {
        if (args[0] !== 'state' || !strip.initialized || !isVisible(strip))
          return
        osc(SA_PANLOCK[strip.stripIndex], paramLocked(strip.panApi))
      },
      'state'
    )
  }

  // Send observers
  const numSends = Math.min(sendIds.length, MAX_SENDS)
  for (let i = 0; i < numSends; i++) {
    const sendIdx = i
    const sendApi = obsById(
      sendIds[i],
      function (args: IdObserverArg) {
        if (args[0] !== 'value' || !strip.initialized || !isVisible(strip))
          return
        if (!strip.pause['send'] || !strip.pause['send'].paused) {
          osc(SA_SEND[strip.stripIndex][sendIdx], args[1] || 0)
        }
      },
      'value'
    )
    strip.sendApis.push(sendApi)
  }

  strip.initialized = true
  return strip
}

// Re-point a type-compatible parked/freed strip to a new track. The caller
// guarantees compatibility (same isMain / canBeArmed / send count), so the
// observer SET already matches — we only re-point ids + re-arm properties, no
// create or teardown. Child ids are passed in (resolved once by takeAndRepoint).
function repointStrip(
  strip: StripObservers,
  trackId: number,
  stripIdx: number,
  mixerId: number,
  volId: number,
  panId: number,
  sendIds: number[]
) {
  strip.initialized = false // suppress emits while re-pointing fires callbacks
  strip.trackId = trackId
  strip.stripIndex = stripIdx

  reArm(strip.colorApi, trackId, 'color')
  strip.trackApi.id = trackId
  strip.hasOutput = readHasOutput(strip) // re-evaluate audio output for the new track
  if (strip.devicesApi) reArm(strip.devicesApi, trackId, 'devices')
  if (strip.muteApi) reArm(strip.muteApi, trackId, 'mute')
  if (strip.mutedViaSoloApi)
    reArm(strip.mutedViaSoloApi, trackId, 'muted_via_solo')
  if (strip.soloApi) reArm(strip.soloApi, trackId, 'solo')
  if (strip.armApi) reArm(strip.armApi, trackId, 'arm')
  strip.mixerApi.id = mixerId
  if (!strip.isMain && !strip.isChain) {
    strip.mixerApi.property = 'crossfade_assign'
  }
  reArm(strip.volApi, volId, 'value')
  reArm(strip.volAutoApi, volId, 'automation_state')
  if (strip.volStateApi) reArm(strip.volStateApi, volId, 'state')
  if (strip.panStateApi) reArm(strip.panStateApi, panId, 'state')
  reArm(strip.panApi, panId, 'value')
  for (let i = 0; i < strip.sendApis.length; i++) {
    reArm(strip.sendApis[i], sendIds[i], 'value')
  }
  // Meters travel with the strip. UNSUBSCRIBE BEFORE re-pointing: applyWindow
  // reuses a strip leaving the warm window while its meters are still active
  // (it parks only the leftovers, after this runs), and setting .id on a still
  // -subscribed output_meter_* observer whose new track is MIDI-only logs
  // "Tracks with MIDI output have no 'output_meter_left' property". The caller's
  // meter pass re-activates afterwards, gated on hasOutput.
  if (strip.meterLeftApi) {
    setMetersActive(strip, false)
    strip.meterLeftApi.id = trackId
    strip.meterRightApi.id = trackId
    strip.meterLevelApi.id = trackId
  }

  strip.initialized = true
}

// Provide a strip for `trackId` at `stripIdx`: re-point a compatible free strip
// if one exists (no leak), else create a fresh one (create is free; only
// teardown leaks). Resolves the track's mixer-child ids once via id-list reads.
function takeAndRepoint(
  free: (StripObservers | null)[],
  trackId: number,
  stripIdx: number
): StripObservers {
  scratchApi.id = trackId
  const trackPath = scratchApi.unquotedpath
  const isMain = trackPath.indexOf('master_track') > -1
  const isChain = isChainApi(scratchApi)
  const canBeArmed =
    !isMain && !isChain && !!parseInt(scratchApi.get('can_be_armed').toString())
  const mixerId = cleanArr(scratchApi.get('mixer_device'))[0]
  scratchApi.id = mixerId
  const volId = cleanArr(scratchApi.get('volume'))[0]
  const panId = cleanArr(scratchApi.get('panning'))[0]
  const sendIds = isChain ? [] : cleanArr(scratchApi.get('sends'))

  for (let k = 0; k < free.length; k++) {
    const s = free[k]
    if (
      s &&
      s.isMain === isMain &&
      s.isChain === isChain &&
      s.canBeArmed === canBeArmed &&
      s.sendApis.length === sendIds.length
    ) {
      free[k] = null
      repointStrip(s, trackId, stripIdx, mixerId, volId, panId, sendIds)
      return s
    }
  }
  return createStripObservers(trackId, stripIdx)
}

// Park a strip in the pool: unsubscribe ALL its observers (property '' — free, no
// teardown leak) so they stop firing while idle and never fire on a since-deleted
// track (the invalidated-object crash detach() guards against). repointStrip
// re-subscribes on reuse. trackApi has no observer, so its stale id is harmless.
function parkStrip(strip: StripObservers) {
  strip.stripIndex = -1
  strip.initialized = false
  if (strip.colorApi) strip.colorApi.property = ''
  if (strip.muteApi) strip.muteApi.property = ''
  if (strip.mutedViaSoloApi) strip.mutedViaSoloApi.property = ''
  if (strip.soloApi) strip.soloApi.property = ''
  if (strip.armApi) strip.armApi.property = ''
  if (strip.devicesApi) strip.devicesApi.property = ''
  if (strip.mixerApi) strip.mixerApi.property = ''
  if (strip.volApi) strip.volApi.property = ''
  if (strip.volAutoApi) strip.volAutoApi.property = ''
  if (strip.volStateApi) strip.volStateApi.property = ''
  if (strip.panStateApi) strip.panStateApi.property = ''
  if (strip.panApi) strip.panApi.property = ''
  for (let i = 0; i < strip.sendApis.length; i++)
    strip.sendApis[i].property = ''
  setMetersActive(strip, false)
}

// Effective mute = mute || muted_via_solo (the user sees both as "muted").
// Master lacks both properties, so skip it.
function emitEffectiveMute(strip: StripObservers) {
  if (strip.isMain) return
  osc(SA_MUTE[strip.stripIndex], effectiveMute(strip.trackApi))
}

function teardownStripObservers(strip: StripObservers) {
  detach(strip.colorApi)
  detach(strip.muteApi)
  detach(strip.mutedViaSoloApi)
  detach(strip.soloApi)
  detach(strip.armApi)
  detach(strip.devicesApi)
  teardownMeterObservers(strip)
  detach(strip.mixerApi)
  detach(strip.volApi)
  detach(strip.volAutoApi)
  detach(strip.volStateApi)
  detach(strip.panStateApi)
  detach(strip.panApi)
  for (let i = 0; i < strip.sendApis.length; i++) {
    detach(strip.sendApis[i])
  }
  detach(strip.trackApi)
  // Cancel all pause tasks
  for (const key in strip.pause) {
    if (strip.pause[key].task) {
      strip.pause[key].task.cancel()
      strip.pause[key].task.freepeer()
    }
  }
}

function teardownAll() {
  stopMeterFlush()
  for (const trackIdStr in observersByTrackId) {
    teardownStripObservers(observersByTrackId[trackIdStr])
  }
  for (let k = 0; k < stripPool.length; k++) {
    teardownStripObservers(stripPool[k])
  }
  stripPool = []
  observersByTrackId = {}
  visibleStateSet = {}
  trackList = []
  meterBuffer = []
}

// ---------------------------------------------------------------------------
// Send Strip State
// ---------------------------------------------------------------------------

function sendStripState(n: number, strip: StripObservers) {
  let info: TrackInfo = null
  for (let i = 0; i < trackList.length; i++) {
    if (trackList[i].id === strip.trackId) {
      info = trackList[i]
      break
    }
  }

  osc(SA_NAME[n], info ? info.name : '')
  osc(SA_COLOR[n], info ? info.color : DEFAULT_COLOR)
  osc(SA_TYPE[n], info ? info.type : TYPE_TRACK)

  const st = readStripState(strip)
  osc(SA_VOL[n], st.v)
  osc(SA_VOLSTR[n], st.vs)
  osc(SA_VOLAUTO[n], st.va)
  osc(SA_PAN[n], st.p)
  osc(SA_PANSTR[n], st.ps)
  osc(SA_MUTE[n], st.m)
  osc(SA_SOLO[n], st.so)
  osc(SA_ARM[n], st.ra)
  osc(SA_INPUT[n], st.ie)
  osc(SA_HASOUTPUT[n], st.ho)
  osc(SA_VOLLOCK[n], st.vl)
  osc(SA_PANLOCK[n], st.pl)
  if (st.xa !== undefined) {
    osc(SA_XFADEA[n], st.xa)
    osc(SA_XFADEB[n], st.xb)
  }
  for (let i = 0; i < st.s.length; i++) {
    osc(SA_SEND[n][i], st.s[i])
  }
}

// A strip's values in wire form. This is both the record /mixer/prefetch
// carries and the source of sendStripState's per-address emits, so the two
// paths can't disagree about what a strip looks like. Keys are short because a
// large set sends hundreds of these. Master has no mute/solo/arm/crossfade.
type StripState = {
  i: number // strip index
  v: number // vol
  vs: string // volStr
  va: number // volAuto (automation_state)
  p: number // pan
  ps: string // panStr
  m: number // effective mute
  so: number // solo
  ra: number // recordArm
  ie: number // inputEnabled
  ho: number // hasOutput
  vl: number // volLock: a macro controls the volume (chains only)
  pl: number // panLock
  xa?: number // xFadeA (not on master)
  xb?: number // xFadeB (not on master)
  s: number[] // sends
}

function readStripState(strip: StripObservers): StripState {
  const volVal = parseFloat(strip.volApi.get('value').toString()) || 0
  const volStr = strip.volApi.call('str_for_value', fixFloat(volVal)) as any
  const panVal = parseFloat(strip.panApi.get('value').toString()) || 0
  const panStr = strip.panApi.call('str_for_value', fixFloat(panVal)) as any
  const st: StripState = {
    i: strip.stripIndex,
    v: volVal,
    vs: volStr ? volStr.toString() : '',
    va: parseInt(strip.volApi.get('automation_state').toString()),
    p: panVal,
    ps: panStr ? panStr.toString() : '',
    m: strip.isMain ? 0 : effectiveMute(strip.trackApi),
    so: strip.isMain ? 0 : parseInt(strip.trackApi.get('solo').toString()),
    ra: strip.canBeArmed ? parseInt(strip.trackApi.get('arm').toString()) : 0,
    // Input routing is the priciest read here (two JSON routing lists), and
    // it's only meaningful on a track that can be armed.
    ie:
      strip.canBeArmed && getRecordStatus(strip.trackApi).inputEnabled ? 1 : 0,
    ho: strip.hasOutput ? 1 : 0,
    // Sent for every strip, 0 for a track, so an index that showed a locked
    // chain doesn't leave the lock behind in the app's cache.
    vl: strip.isChain ? paramLocked(strip.volApi) : 0,
    pl: strip.isChain ? paramLocked(strip.panApi) : 0,
    s: [],
  }
  if (!strip.isMain && !strip.isChain) {
    const [aOn, bOn] = xfadeAB(strip.mixerApi)
    st.xa = aOn
    st.xb = bOn
  }
  for (let i = 0; i < strip.sendApis.length; i++) {
    st.s.push(parseFloat(strip.sendApis[i].get('value').toString()) || 0)
  }
  return st
}

// ---------------------------------------------------------------------------
// Cold strips (tracks with no observers)
// ---------------------------------------------------------------------------
// Observers only cover the warm window, so a command for any other strip used
// to be dropped. That was hidden while the app had no values for such a strip
// (MixerStrip refuses input until one arrives) — but with prefetch every strip
// shows real values, and a fader grabbed right after a scroll, before the
// debounced /mixerView lands, would move on screen while Live ignored it.
//
// So a command for an unobserved strip goes through ONE shared set of
// non-observing handles, re-pointed by id (free: no symbols, no observers),
// shaped like a strip so every command handler works on it unchanged. The
// prefetch sweep reads through the same handles.

let cold: StripObservers = null
const coldSendPool: LiveAPI[] = []

function plainApi(): LiveAPI {
  return new LiveAPI(noFn, '')
}

function bindCold(stripIdx: number): StripObservers {
  const info = trackList[stripIdx]
  if (!info) return null
  if (!cold) {
    cold = {
      trackId: 0,
      trackApi: plainApi(),
      colorApi: null,
      muteApi: null,
      mutedViaSoloApi: null,
      soloApi: null,
      armApi: null,
      devicesApi: null,
      meterLeftApi: null,
      meterRightApi: null,
      meterLevelApi: null,
      mixerApi: plainApi(),
      volApi: plainApi(),
      volAutoApi: null,
      volStateApi: null,
      panStateApi: null,
      panApi: plainApi(),
      sendApis: [],
      pause: {},
      stripIndex: -1,
      canBeArmed: false,
      hasOutput: false,
      isMain: false,
      isChain: false,
      initialized: true,
    }
  }
  cold.trackId = info.id
  cold.stripIndex = stripIdx
  cold.trackApi.id = info.id
  cold.isMain = info.type === TYPE_MAIN
  cold.isChain = info.type === TYPE_CHAIN
  cold.canBeArmed =
    !cold.isMain &&
    !cold.isChain &&
    !!parseInt(cold.trackApi.get('can_be_armed').toString())
  cold.hasOutput = readHasOutput(cold)
  cold.mixerApi.id = cleanArr(cold.trackApi.get('mixer_device'))[0]
  cold.volApi.id = cleanArr(cold.mixerApi.get('volume'))[0]
  cold.panApi.id = cleanArr(cold.mixerApi.get('panning'))[0]
  const sendIds = cold.isChain ? [] : cleanArr(cold.mixerApi.get('sends'))
  const numSends = Math.min(sendIds.length, MAX_SENDS)
  while (coldSendPool.length < numSends) coldSendPool.push(plainApi())
  cold.sendApis = coldSendPool.slice(0, numSends)
  for (let i = 0; i < numSends; i++) cold.sendApis[i].id = sendIds[i]
  return cold
}

// Whether this strip's observers will report a change on their own. They only
// emit for VISIBLE strips, so a command on any other strip has to echo its
// result itself or the app never hears it.
function isObserved(strip: StripObservers): boolean {
  return strip !== cold && isVisible(strip)
}

// ---------------------------------------------------------------------------
// Window Management
// ---------------------------------------------------------------------------

function applyWindow() {
  if (leftIndex < 0 || visibleCount <= 0) {
    return
  }

  const visRight = Math.min(leftIndex + visibleCount, trackList.length)

  // Resize meter buffer if track count changed
  const requiredLen = trackList.length * 3
  if (meterBuffer.length !== requiredLen) {
    const wasRunning = !!meterFlushTask
    if (wasRunning) stopMeterFlush()
    const newBuf: number[] = []
    for (let i = 0; i < requiredLen; i++) newBuf.push(0)
    meterBuffer = newBuf
    if (wasRunning && metersEnabled) startMeterFlush()
  }

  // --- Warm-window reconcile (pool + re-point; no teardown on scroll) ---
  // The warm window is the viewport plus a WARM_MARGIN buffer each side. Strips
  // leaving it are PARKED (not torn down — teardown leaks) and reused by
  // re-pointing onto strips entering it. On steady scrolling the window size is
  // constant, so every step is pure re-pointing: zero teardown, zero leak.
  const margin = Math.ceil(visibleCount * WARM_MARGIN)
  const warmLeft = Math.max(0, leftIndex - margin)
  const warmRight = Math.min(trackList.length, visRight + margin)

  // Target: trackId -> stripIndex for the warm window.
  const targetIdx: Record<number, number> = {}
  for (let i = warmLeft; i < warmRight; i++) targetIdx[trackList[i].id] = i

  // Residents still in target keep their observers (refresh stripIndex); the rest
  // become reuse candidates, joined by the parked pool.
  const free: (StripObservers | null)[] = []
  for (const tidStr in observersByTrackId) {
    const tid = +tidStr
    if (targetIdx[tid] !== undefined) {
      observersByTrackId[tid].stripIndex = targetIdx[tid]
    } else {
      free.push(observersByTrackId[tid])
      delete observersByTrackId[tid]
    }
  }
  for (let k = 0; k < stripPool.length; k++) free.push(stripPool[k])

  // Fill missing targets by re-pointing a compatible free strip, else creating.
  for (let i = warmLeft; i < warmRight; i++) {
    const tid = trackList[i].id
    if (observersByTrackId[tid]) continue
    observersByTrackId[tid] = takeAndRepoint(free, tid, i)
  }

  // Leftover free strips: park them (disable meters; stripIndex -1 so they never
  // emit). Cap the pool; only the overflow (rare) is torn down.
  stripPool = []
  for (let k = 0; k < free.length; k++) {
    const s = free[k]
    if (!s) continue
    parkStrip(s)
    if (stripPool.length < POOL_CAP) stripPool.push(s)
    else teardownStripObservers(s)
  }

  // Meters: live only for visible strips, toggled (not torn down) so the objects
  // stay pooled and re-pointable.
  if (metersEnabled) {
    for (const tidStr in observersByTrackId) {
      const strip = observersByTrackId[tidStr]
      if (isVisible(strip) && strip.hasOutput && !strip.isChain) {
        ensureMeterApis(strip)
        setMetersActive(strip, true)
      } else {
        setMetersActive(strip, false)
      }
    }
    if (onMixerPage && !meterFlushTask) startMeterFlush()
  }

  // Send state for strips that are newly visible (weren't in the previous visible set).
  // This catches both newly created strips and existing strips scrolling into view.
  const newVisibleSet: Record<number, boolean> = {}
  for (let i = leftIndex; i < visRight; i++) {
    const tid = trackList[i].id
    const strip = observersByTrackId[tid]
    if (strip) {
      newVisibleSet[tid] = true
      if (!visibleStateSet[tid]) {
        sendStripState(i, strip)
      }
    }
    // The observers own this strip now, and they send per-address deltas rather
    // than a whole record the sweep could compare against — so forget what the
    // sweep last sent, and let it re-send the strip once it leaves. The clip
    // grid records its observers' sends instead (they send whole cells); here
    // mirroring would mean reading every strip on each window change, which
    // costs more than re-sending the handful that were on screen.
    delete pfSent[i]
  }
  visibleStateSet = newVisibleSet
  sendSoloCount()
}

// ---------------------------------------------------------------------------
// Background prefetch (off-screen strips)
// ---------------------------------------------------------------------------
// Reads every strip outside the visible window through the cold handles and
// sends it as /mixer/prefetch, so the app's per-address cache is warm before a
// strip scrolls into view. Scheduling and the CPU bounds live in sweep.ts.

let pfQueue: number[] = []
let pfPos = 0
let pfBuf: StripState[] = []
let pfLastFlush = 0
// What the sweep last sent per strip index (track id + record JSON). A strip is
// only sent when it differs, so a repeat pass over a static set sends nothing.
let pfSent: Record<number, string> = {}

const prefetch = createSweep(
  {
    begin: prefetchBegin,
    step: prefetchStep,
    flush: prefetchFlush,
    repeat: function () {
      return !!ctx && ctx.clientAlive()
    },
  },
  maxScheduler()
)

// The app's cache is known to be invalid (connect, refresh, a track-list
// change): forget what was sent and start a full pass now.
function restartPrefetch() {
  pfSent = {}
  pfBuf = []
  prefetch.start()
}

function prefetchBegin(): boolean {
  if (!clientHasCap(CAPABILITY_PREFETCH) || trackList.length === 0) return false
  pfQueue = nearestFirst(trackList.length, leftIndex, leftIndex + visibleCount)
  pfPos = 0
  return true
}

function prefetchStep(): number {
  if (pfPos >= pfQueue.length) return -1
  const i = pfQueue[pfPos++]
  if (i >= trackList.length) return 0
  if (i >= leftIndex && i < leftIndex + visibleCount) {
    delete pfSent[i] // the observers own it
    return 0
  }
  const st = readStripState(bindCold(i))
  const sig = trackList[i].id + ':' + JSON.stringify(st)
  if (pfSent[i] !== sig) {
    pfSent[i] = sig
    pfBuf.push(st)
    prefetch.noteSent()
  }
  return 1
}

function prefetchFlush(done: boolean) {
  if (pfBuf.length === 0) return
  const now = Date.now()
  if (!done && now - pfLastFlush < FLUSH_MS) return
  pfLastFlush = now
  osc('/mixer/prefetch', pfBuf)
  pfBuf = []
}

function prefetchStats() {
  return prefetch.stats
}

// ---------------------------------------------------------------------------
// Refresh — called on /btnRefresh to invalidate stale observers
// ---------------------------------------------------------------------------

function mixerRefresh() {
  teardownAll()
  sendMetersState()
  osc('/sendMixerView', 1)
}

// ---------------------------------------------------------------------------
// Incoming: mixerView
// ---------------------------------------------------------------------------

function setupWindow(left: number, count: number) {
  ensureApis()
  leftIndex = left
  visibleCount = count
  applyWindow()
}

function mixerView() {
  const parsed = JSON.parse(arguments[0].toString())
  const left = parseInt(parsed[0].toString())
  const count = parseInt(parsed[1].toString())

  if (count === 0) {
    if (mixerViewTask) {
      mixerViewTask.cancel()
      mixerViewTask.freepeer()
      mixerViewTask = null
    }
    // Don't teardown observers — keep them alive so sliders work immediately
    // when the user returns to the mixer page. Only stop meters.
    stopMeterFlush()
    return
  }

  if (mixerViewTask) {
    mixerViewTask.cancel()
    mixerViewTask.freepeer()
  }
  mixerViewTask = new Task(function () {
    setupWindow(left, count)
  }) as MaxTask
  mixerViewTask.schedule(MIXERVIEW_DEBOUNCE_MS)
}

function mixerMeters(val: number) {
  const enabled = !!parseInt(val.toString())
  if (enabled === metersEnabled) return
  metersEnabled = enabled
  ctx.settings.set('metersEnabled', metersEnabled ? 1 : 0)
  sendMetersState()

  if (metersEnabled) {
    // Activate meters for visible tracks only (create lazily, then subscribe).
    const visRight = Math.min(leftIndex + visibleCount, trackList.length)
    for (let i = leftIndex; i < visRight; i++) {
      const tid = trackList[i].id
      const strip = observersByTrackId[tid]
      if (strip && strip.hasOutput) {
        ensureMeterApis(strip)
        setMetersActive(strip, true)
      }
    }
    if (onMixerPage && visibleCount > 0) startMeterFlush()
  } else {
    stopMeterFlush()
    // Disable (not teardown — teardown leaks) all meter observers.
    for (const trackIdStr in observersByTrackId) {
      setMetersActive(observersByTrackId[trackIdStr], false)
    }
    for (let k = 0; k < stripPool.length; k++) {
      setMetersActive(stripPool[k], false)
    }
  }
}

function sendMetersState() {
  osc('/mixerMeters', metersEnabled ? 1 : 0)
  const chk = patcher.getnamed('chkMeters')
  if (chk) chk.message('set', metersEnabled ? 1 : 0)
  // Direct call now that sidebarMixer is folded into the same [v8].
  ctx.sidebar.sidebarMeters(metersEnabled ? 1 : 0)
}

function page(pageNameArg: string) {
  const pageName = pageNameArg.toString()
  const wasMixerPage = onMixerPage
  onMixerPage = isMixerPageName(pageName)

  if (onMixerPage && !wasMixerPage) {
    if (metersEnabled && visibleCount > 0) startMeterFlush()
  } else if (!onMixerPage && wasMixerPage) {
    stopMeterFlush()
  }
}

function init(c: AppContext) {
  setOscSink(c.osc)
  ctx = c
  ensureApis()
  // Default meters ON when this device instance has never saved the setting;
  // respect an explicit saved value (including 0 = off) otherwise.
  const storedMeters = ctx.settings.get('metersEnabled')
  metersEnabled = storedMeters == null ? true : !!storedMeters
  sendMetersState()
  // Force visible strips to re-send on the /syn re-push. Their state was first
  // pushed at LOAD while output was still gated (node sender not yet ready), so
  // it was dropped; the visibleStateSet cache would otherwise mark them "sent"
  // and skip them here, leaving the initial strips dead until scrolled away and
  // back. Clearing it makes applyWindow re-emit state for the visible window.
  visibleStateSet = {}
  // A (re)connected app has cleared its cache, so every strip goes again.
  restartPrefetch()
  setupWindow(0, DEFAULT_VISIBLE_COUNT)
}

// ---------------------------------------------------------------------------
// Helpers: resolve strip from incoming index
// ---------------------------------------------------------------------------

// Any strip in the track list: its observer set if it has one, else the cold
// handles bound to it (see bindCold). Used to be visible strips only, which
// silently dropped a command sent before the app's /mixerView caught up.
function getStrip(stripIdx: number): StripObservers {
  if (!(stripIdx >= 0 && stripIdx < trackList.length)) return null
  const warm = observersByTrackId[trackList[stripIdx].id]
  if (warm && warm.stripIndex === stripIdx) return warm
  return bindCold(stripIdx)
}

// ---------------------------------------------------------------------------
// Incoming Commands (App -> Device)
// ---------------------------------------------------------------------------

function vol(stripIdx: number, val: number) {
  const strip = getStrip(stripIdx)
  if (!strip) return
  stripPause(strip, 'vol')
  osc(SA_VOLSTR[strip.stripIndex], setParamValue(strip.volApi, val))
}

function pan(stripIdx: number, val: number) {
  const strip = getStrip(stripIdx)
  if (!strip) return
  stripPause(strip, 'pan')
  osc(SA_PANSTR[strip.stripIndex], setParamValue(strip.panApi, val))
}

function volDefault(stripIdx: number) {
  const strip = getStrip(stripIdx)
  if (!strip) return
  const res = resetParamValue(strip.volApi)
  if (!res) return
  osc(SA_VOL[strip.stripIndex], res.value)
  osc(SA_VOLSTR[strip.stripIndex], res.str)
}

function panDefault(stripIdx: number) {
  const strip = getStrip(stripIdx)
  if (!strip) return
  const res = resetParamValue(strip.panApi)
  if (!res) return
  if (!isObserved(strip)) osc(SA_PAN[strip.stripIndex], res.value)
  osc(SA_PANSTR[strip.stripIndex], res.str)
}

// Send handlers — send1 through send12
function handleSend(stripIdx: number, sendNum: number, val: number) {
  if (val === undefined) return
  const strip = getStrip(stripIdx)
  if (!strip) return
  const idx = sendNum - 1
  if (idx < 0 || idx >= strip.sendApis.length) return
  stripPause(strip, 'send')
  strip.sendApis[idx].set('value', parseFloat(val.toString()))
}

function handleSendDefault(stripIdx: number, sendNum: number) {
  const strip = getStrip(stripIdx)
  if (!strip) return
  const idx = sendNum - 1
  if (idx < 0 || idx >= strip.sendApis.length) return
  const def = parseFloat(strip.sendApis[idx].get('default_value').toString())
  strip.sendApis[idx].set('value', def)
  if (!isObserved(strip)) osc(SA_SEND[strip.stripIndex][idx], def)
}

function toggleMute(stripIdx: number) {
  const strip = getStrip(stripIdx)
  if (!strip) return
  toggleMuteShared(strip.trackApi)
  emitEffectiveMute(strip)
}

function toggleSolo(stripIdx: number) {
  const strip = getStrip(stripIdx)
  if (!strip) return
  const newState = strip.isChain
    ? toggleChainSolo(strip.trackApi)
    : toggleSoloShared(strip.trackApi, scratchApi)
  osc(SA_SOLO[strip.stripIndex], newState)
  sendSoloCount()
}

function enableRecord(stripIdx: number) {
  const strip = getStrip(stripIdx)
  if (!strip || !strip.canBeArmed) return
  enableArm(strip.trackApi, scratchApi)
  sendRecordStatusForStrip(strip)
}

function disableRecord(stripIdx: number) {
  const strip = getStrip(stripIdx)
  if (!strip || !strip.canBeArmed) return
  disableArm(strip.trackApi)
  sendRecordStatusForStrip(strip)
}

function disableInput(stripIdx: number) {
  const strip = getStrip(stripIdx)
  if (!strip || strip.isChain) return
  disableTrackInput(strip.trackApi)
  sendRecordStatusForStrip(strip)
}

function sendRecordStatusForStrip(strip: StripObservers) {
  const n = strip.stripIndex
  const status = getRecordStatus(strip.trackApi)
  osc(SA_ARM[n], strip.canBeArmed ? status.armStatus : 0)
  osc(SA_INPUT[n], status.inputEnabled ? 1 : 0)
}

function toggleXFadeA(stripIdx: number) {
  const strip = getStrip(stripIdx)
  if (!strip || strip.isChain) return
  toggleXFadeShared(strip.mixerApi, 0)
  emitXFadeIfUnobserved(strip)
}

function toggleXFadeB(stripIdx: number) {
  const strip = getStrip(stripIdx)
  if (!strip || strip.isChain) return
  toggleXFadeShared(strip.mixerApi, 2)
  emitXFadeIfUnobserved(strip)
}

function emitXFadeIfUnobserved(strip: StripObservers) {
  if (strip.isMain || isObserved(strip)) return
  const [aOn, bOn] = xfadeAB(strip.mixerApi)
  osc(SA_XFADEA[strip.stripIndex], aOn)
  osc(SA_XFADEB[strip.stripIndex], bOn)
}

// ---------------------------------------------------------------------------
// anything() dispatcher — receives (subCmd, stripIdx, val) from router
// ---------------------------------------------------------------------------

// anything() dispatcher — Max calls this with messagename = subCmd,
// arguments = [stripIdx, val] (from router outlet)
// Parse /mixer/{stripIdx}/{subCmd} and dispatch. NaN stripIdx (e.g. the
// single-track /mixer/vol) is left for k4-mixerSends (still in the router).
function mixerCmd(address: string, val: any) {
  const parts = address.split('/') // ['', 'mixer', '3', 'vol']
  const stripIdx = parseInt(parts[2])
  if (isNaN(stripIdx)) return
  dispatchMixerSub(parts[3], stripIdx, val)
}

// /mixer/{strip}/{subCmd}. The sendN / sendDefaultN families carry the send
// number in the address, so they are parsed rather than enumerated (this used to
// be 24 one-line wrappers feeding a 34-branch if-chain).
const SEND_RE = /^send(Default)?(\d+)$/

function dispatchMixerSub(subCmd: string, stripIdx: number, val: any) {
  const m = SEND_RE.exec(subCmd)
  if (m) {
    const sendNum = parseInt(m[2])
    if (m[1]) handleSendDefault(stripIdx, sendNum)
    else handleSend(stripIdx, sendNum, val)
    return
  }
  // hasOwnProperty, not a bare lookup: subCmd comes off the wire, and a plain
  // object would happily hand back Object.prototype members for 'toString' etc.
  if (!Object.prototype.hasOwnProperty.call(MIXER_SUBS, subCmd)) return
  MIXER_SUBS[subCmd](stripIdx, val)
}

// Simple per-strip commands. `val` is ignored by the ones that don't take one.
const MIXER_SUBS: Record<string, (stripIdx: number, val: any) => void> = {
  vol: vol,
  pan: pan,
  volDefault: volDefault,
  panDefault: panDefault,
  toggleMute: toggleMute,
  toggleSolo: toggleSolo,
  enableRecord: enableRecord,
  disableRecord: disableRecord,
  disableInput: disableInput,
  toggleXFadeA: toggleXFadeA,
  toggleXFadeB: toggleXFadeB,
}

function visibleTracks() {
  trackList = getVisibleTracksList()
  if (!trackList || trackList.length === 0) return
  // Strip indices may have shifted, so everything the app cached off-screen is
  // suspect — re-send it all.
  restartPrefetch()
  // Clamp leftIndex if track list shrank
  if (leftIndex >= trackList.length) {
    leftIndex = Math.max(0, trackList.length - visibleCount)
  }
  sendReturnTrackColors()
  if (visibleCount > 0) {
    applyWindow()
  }
}

const routes: Route[] = [
  { prefix: '/mixerView', parse: 'val', fn: mixerView },
  { prefix: '/mixerMeters', parse: 'val', fn: mixerMeters },
  { prefix: '/mixer/', parse: 'custom', fn: mixerCmd, coalesce: true },
]

log('reloaded k4-multiMixer')

export { routes, init, visibleTracks, page, prefetchStats }
