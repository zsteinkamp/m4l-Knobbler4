// [v8 k4-bluhand] entry node. Single object in the patcher that owns all
// bluhand behavior: device/parameter observers, transport + name/color
// observers, the 16 parameter slots (k4-bluhandSlots), and bank navigation.
// Bank-layout computation lives in k4-bluhandBanks; per-slot parameter control
// lives in k4-bluhandSlots.

import {
  cleanArr,
  dequote,
  isDeviceSupported,
  clientHasCap,
  logFactory,
  setOscSink,
  osc,
} from './utils'
import {
  apiId,
  apiValid,
  disableObs,
  ensureObs,
  isChain,
  isDevice,
  isTrack,
  obsById,
  repointId,
  repointPath,
} from './liveApi'
import config from './k4-config'
import { noFn } from './consts'
import {
  conditionParamIds,
  conditionProps,
  getBankParamArr,
  sampleIdOf,
} from './k4-bluhandBanks'
import { usesSample } from './k4-controls'
import { allControls, SLOTS_PER_BANK } from './k4-bluhandXY'
import * as Slots from './k4-bluhandSlots'

const log = logFactory(config)

// Orchestrator context (set in init) — used for the cross-module bkMap call.
let ctx: AppContext = null

const state = {
  headerTrackId: 0,
  onOffWatcher: null as LiveAPI,
  // Its automation and its `state` (a macro taking it over), for /bOnOffAuto.
  onOffAutoApi: null as LiveAPI,
  onOffStateApi: null as LiveAPI,
  onOffBound: false,
  paramsWatcher: null as LiveAPI,
  variationsWatcher: null as LiveAPI,
  currDeviceId: 0 as number,
  // Full `parameters` id list of the current device, indexed exactly as
  // `<device> parameters N` is (element 0 = on/off). Handed to k4-bluhandSlots
  // so the 16 slots bind by id instead of building a path per (device, bank).
  allParamIds: [] as number[],
  currBank: 1,
  numBanks: 1,
  bankParamArr: [] as BluhandBank[],
  // Inputs of the last bank layout, so a conditional-slot change (Simpler's
  // Mode, Warp, L Sync, ...) can re-lay out without a full device change.
  layoutParamIds: [] as number[],
  layoutDeviceType: '',
  // Pooled observers for that state; re-pointed by id, never torn down.
  condPropObs: [] as LiveAPI[], // device properties (+ 'sample')
  condSampleObs: [] as LiveAPI[], // the sample's warping / warp_mode
  condParamObs: [] as LiveAPI[], // parameter values the slots read
  layoutSampleId: 0,
  // Selector controls (k4-controls), per device id, as Push keeps them: the
  // value index by selector name. Lives for the session; ids don't survive a
  // set reload, and a deleted device's entry is dropped by pruneSelectors.
  selectors: {} as Record<number, Record<string, number>>,
  cuePointsWatcher: null as LiveAPI,
  cuePointNames: [] as LiveAPI[], // pooled; only the first cuePointCount are live
  cuePointTimes: [] as LiveAPI[],
  cuePointCount: 0,
  // Auto XY (k4-bluhandXY): pads for every bank, in app slot numbering.
  autoXY: true,
  xyPairs: [] as number[],
  // Envelope controls (ADSR quartets), first slot of each, app numbering.
  autoEnv: false,
  envs: [] as number[],
  // Pin (/bPin): the device id bluhand is held on, or 0 to follow Knobbler's
  // focus. Not persisted: a device id doesn't survive reloading the set.
  pinnedId: 0,
}

// --- Bank display ----------------------------------------------------------

function sendBankNames() {
  // Ahead of /bBanks, so a bank page has its pads by the time the app moves to
  // it. Not slot-addressed, so it needs none of the bank translation /bvalN does.
  osc('/bEnvs', state.envs)
  osc('/bxyPairs', state.xyPairs)
  const currBankIdx = state.currBank - 1
  const banks = state.bankParamArr.map((bank, idx) => {
    return { name: bank.name, sel: idx === currBankIdx }
  })
  osc('/bBanks', banks)
}

const sendCurrBankTask = new Task(sendCurrBank)
function debounceSendCurrBank() {
  sendCurrBankTask.cancel()
  sendCurrBankTask.schedule(20)
}

function sendCurrBank() {
  const currBankIdx = Math.max(0, state.currBank - 1)
  if (!state.bankParamArr || !state.bankParamArr[currBankIdx]) {
    sendBankNames()
    return
  }
  const bluBank = state.bankParamArr[currBankIdx]
  osc('/bTxtCurrBank', bluBank.name)
  // Bind slots against the current device's parameter ids (captured by
  // onParameterChange, which is the one place that sees the device change).
  Slots.setDeviceParams(state.allParamIds)
  while (bluBank.paramIdxArr.length < Slots.NUM_BLU_SLOTS) {
    bluBank.paramIdxArr.push(-1)
  }
  Slots.setControlHost(state.layoutDeviceType, apiId(state.paramsWatcher))
  bluBank.paramIdxArr.forEach((entry, idx) => {
    if (typeof entry === 'string') Slots.setControl(idx + 1, entry)
    else Slots.setParamIdx(idx + 1, entry)
  })
  sendBankNames()
  schedulePrefetch()
}

// --- Bank prefetch (app capability bPre) ------------------------------------
// After the shown bank is bound, read every other bank once and send it as
// /bPrefetch, a bank at a time, so the app's other bank pages already hold
// real values: switching to one shows it at once while its slots rebind. Done
// once per device and layout; a plain bank switch changes neither, so it sends
// nothing more. The live bind always follows and corrects anything stale.
const CAPABILITY_BLUHAND_PREFETCH = 'bPre'
const PREFETCH_STEP_MS = 15
let prefetchKey = ''
let prefetchQueue: number[] = []
const prefetchTask = new Task(prefetchStep)

function schedulePrefetch() {
  if (!clientHasCap(CAPABILITY_BLUHAND_PREFETCH)) return
  const banks = state.bankParamArr || []
  const key =
    apiId(state.paramsWatcher) +
    '|' +
    JSON.stringify(banks.map((b) => b.paramIdxArr))
  if (key === prefetchKey) return
  prefetchKey = key
  const curr = state.currBank - 1
  prefetchQueue = []
  // Nearest banks first: the ones a swipe reaches next.
  for (let d = 1; d < banks.length; d++) {
    if (curr + d < banks.length) prefetchQueue.push(curr + d)
    if (curr - d >= 0) prefetchQueue.push(curr - d)
  }
  prefetchTask.cancel()
  if (prefetchQueue.length) prefetchTask.schedule(PREFETCH_STEP_MS)
}

function prefetchStep() {
  const banks = state.bankParamArr || []
  while (prefetchQueue.length) {
    const b = prefetchQueue.shift()
    // The shown bank is live already; a switch may have made this one live.
    if (b === state.currBank - 1 || !banks[b]) continue
    osc(
      '/bPrefetch',
      JSON.stringify({ bank: b, v: Slots.snapshotBank(banks[b].paramIdxArr) })
    )
    break
  }
  if (prefetchQueue.length) prefetchTask.schedule(PREFETCH_STEP_MS)
}

function gotoBank(idx: number) {
  if (idx > 0 && idx <= state.numBanks) {
    state.currBank = idx
  }
  sendCurrBank()
}
function bankNext() {
  if (state.currBank < state.numBanks) {
    state.currBank++
  }
  sendCurrBank()
}
function bankPrev() {
  if (state.currBank > 0) {
    state.currBank--
  }
  sendCurrBank()
}

// --- Slot message handlers (delegate to k4-bluhandSlots) -------------------

// new value over OSC for a bluhand slot
function val(slot: number, value: number) {
  Slots.val(slot, value)
}
// reset a bluhand slot to its parameter default (router msg renamed from
// 'default' since that is a reserved word and cannot be a [v8] function)
function bSetDefault(slot: number) {
  Slots.setDefault(slot)
}
// map the parameter currently shown in bluhand slot `bluSlot` onto knobbler
// slot `knobblerSlot`
function bkMap(bluSlot: number, knobblerSlot: number) {
  const paramId = Slots.getParamId(bluSlot)
  if (paramId) {
    ctx.knobbler.bkMap(knobblerSlot, paramId)
    return
  }
  // A control that isn't a parameter (Simpler's Start, ...). A selector has
  // no path: it only steers Bluhand's own layout.
  const path = Slots.getControlPath(bluSlot)
  if (path) ctx.knobbler.bkMapPath(knobblerSlot, path)
}

// --- Selected device parameter tracking ------------------------------------

const pcDebounce = new Task(onParameterChange)
function debouncedParameterChange(args: IdObserverArg) {
  if (args[0].toString() !== 'parameters') {
    return
  }
  pcDebounce.cancel()
  pcDebounce.schedule(20)
}

function onParameterChange() {
  const api = state.paramsWatcher
  // The focused device changed (in both lock modes) — let the plug-in-window
  // feature swap editor windows. Reported even for id 0 (focus landed on
  // something with no device) so the last window still closes.
  if (ctx) {
    ctx.pluginWindow.deviceChanged(apiId(api))
    ctx.rackChains.deviceChanged(apiId(api))
  }
  if (!apiValid(api)) {
    // The pinned device was deleted: let go and follow focus again.
    if (state.pinnedId) {
      setPin(0)
      return
    }
    // Focus landed somewhere with no device — clear the slot bindings too, or
    // sendCurrBank (from a later refresh) would re-bind the previous device's
    // parameters.
    state.allParamIds = []
    setDeviceKind('')
    bindOnOffAuto(0)
    return
  }
  const isSupported = isDeviceSupported(api)
  const deviceType = isSupported ? api.get('class_name').toString() : api.type
  setDeviceKind(
    isSupported ? dequote(api.get('class_display_name').toString()) : ''
  )
  let paramIds = isSupported ? cleanArr(api.get('parameters')) : []
  // Keep the UNSHIFTED list: bank layouts address parameters by their absolute
  // index in it, which is what Slots resolves to an id.
  state.allParamIds = paramIds.slice()

  if (paramIds.length === 0) {
    state.onOffWatcher && (state.onOffWatcher.id = 0)
    bindOnOffAuto(0)
  } else {
    const onOffParamId = paramIds.shift() // remove device on/off
    if (!state.onOffWatcher) {
      state.onOffWatcher = obsById(onOffParamId, updateDeviceOnOff, 'value')
    } else {
      state.onOffWatcher.id = onOffParamId
    }
    bindOnOffAuto(onOffParamId)
  }

  const canHaveChains =
    isDeviceSupported(api) && parseInt(api.get('can_have_chains'))
  if (canHaveChains) {
    // see if we should slice off some macros
    const numMacros = parseInt(api.get('visible_macro_count'))
    if (numMacros) {
      paramIds = paramIds.slice(0, numMacros)
      // put filler in the macros to look more like the even 2-row split that
      // Live shows — only when they fit two rows of 8. Live 13 threw a
      // RangeError on Array(8 - half): a count above 16 makes that negative and
      // an odd count makes it fractional. Each row is padded to 8 on its own.
      const halfMacros = Math.ceil(numMacros / 2)
      if (numMacros > 1 && halfMacros <= 8) {
        const filler = (n: number) => {
          const arr: number[] = []
          for (let i = 0; i < n; i++) arr.push(0)
          return arr
        }
        paramIds = [
          ...paramIds.slice(0, halfMacros),
          ...filler(8 - halfMacros),
          ...paramIds.slice(halfMacros, numMacros),
          ...filler(8 - (numMacros - halfMacros)),
        ]
      }
    }
  }

  const deviceId = apiId(state.paramsWatcher)
  if (deviceId !== state.currDeviceId) {
    // changed device, reset bank
    state.currBank = 1
    state.currDeviceId = deviceId
  }

  // Re-point the header track name/color at the new device's OWNING track. This
  // is the one place that knows the device actually changed (in both lock
  // modes), so the header follows the device, not Live's selected track.
  bindHeaderTrack(deviceId)

  if (!canHaveChains) {
    // null send variation stuff
    osc('/blu/variations', '')
  } else {
    // Push variation state from here (the reliable 'parameters' observer that
    // fires on every device selection) rather than relying solely on the
    // variation_count observer, which only exists on racks and fires
    // unreliably when selection follows into one.
    const varCount = +api.get('variation_count')
    const varSelected = +api.get('selected_variation_index')
    osc('/blu/variations', { count: varCount, selected: varSelected })
  }
  state.layoutParamIds = paramIds
  state.layoutDeviceType = deviceType
  layoutBanks()
  bindCondWatchers()
  debounceSendCurrBank()
}

function layoutBanks() {
  state.bankParamArr = getBankParamArr(
    state.layoutParamIds,
    state.layoutDeviceType,
    state.paramsWatcher,
    readSelector
  )
  state.numBanks = state.bankParamArr.length
  computeXYPairs()

  if (state.currBank > state.numBanks) {
    state.currBank = state.numBanks
  }
}

// --- Selectors (k4-controls) ---------------------------------------------
// Push-only switches like Simpler's Env. Type that pick what a bank shows.
// Kept per device for the session, as Push does.

const MAX_SELECTOR_DEVICES = 64

function selectorIndex(name: string, items: string[]): number {
  const own = state.selectors[apiId(state.paramsWatcher)]
  const k = own ? own[name] : undefined
  return k !== undefined && k >= 0 && k < items.length ? k : 0
}
function readSelector(name: string, items: string[]): string {
  return items[selectorIndex(name, items)]
}
function writeSelector(name: string, k: number) {
  const id = apiId(state.paramsWatcher)
  if (!id) return
  if (!state.selectors[id]) {
    const ids = Object.keys(state.selectors)
    if (ids.length >= MAX_SELECTOR_DEVICES) delete state.selectors[+ids[0]]
    state.selectors[id] = {}
  }
  state.selectors[id][name] = k
  // Re-lay out now: the bank on screen changes with it.
  relayoutTask.cancel()
  relayout(true)
}

// --- Conditional slots (Push's banks) ---------------------------------------
// Push's banks show different parameters depending on device state: Simpler's
// Mode, Multi Sample and warping (properties, k4-controls), or parameters like
// L Sync and Filter Type (k4-condSlots). Watch exactly those and re-lay out
// when one changes. A device without conditions leaves the pools unsubscribed.

function relayout(force: boolean) {
  if (!apiValid(state.paramsWatcher)) return
  const before = JSON.stringify(state.bankParamArr)
  layoutBanks()
  // A new sample re-points the sample observers, and every slot bound to one
  // of its controls.
  const sampleChanged = bindSampleWatchers()
  if (force || sampleChanged || JSON.stringify(state.bankParamArr) !== before) {
    debounceSendCurrBank()
  }
}
const relayoutTask = new Task(function () {
  relayout(false)
})
function onCondChange() {
  relayoutTask.cancel()
  relayoutTask.schedule(30)
}

// Returns whether the sample changed since the last bind.
function bindSampleWatchers(): boolean {
  const type = state.layoutDeviceType
  const sampleId = usesSample(type) ? sampleIdOf(state.paramsWatcher) : 0
  const changed = sampleId !== state.layoutSampleId
  state.layoutSampleId = sampleId
  const props = sampleId ? conditionProps(type).sample : []
  const n = Math.max(props.length, state.condSampleObs.length)
  for (let i = 0; i < n; i++) {
    const prop = props[i]
    if (prop) {
      const o = state.condSampleObs[i]
      if (o && apiId(o) === sampleId && String(o.property) === prop) continue
      state.condSampleObs[i] = ensureObs(o, sampleId, onCondChange, prop)
    } else {
      disableObs(state.condSampleObs[i])
    }
  }
  return changed
}

function bindCondWatchers() {
  const type = state.layoutDeviceType
  const deviceId = apiId(state.paramsWatcher)
  const props = conditionProps(type).device
  if (usesSample(type)) props.push('sample')
  const n = Math.max(props.length, state.condPropObs.length)
  for (let i = 0; i < n; i++) {
    if (deviceId && props[i]) {
      state.condPropObs[i] = ensureObs(
        state.condPropObs[i],
        deviceId,
        onCondChange,
        props[i]
      )
    } else {
      disableObs(state.condPropObs[i])
    }
  }
  state.layoutSampleId = -1 // force: the device changed
  bindSampleWatchers()
  const ids = conditionParamIds(type, state.paramsWatcher, state.layoutParamIds)
  const m = Math.max(ids.length, state.condParamObs.length)
  for (let i = 0; i < m; i++) {
    if (i < ids.length) {
      state.condParamObs[i] = ensureObs(
        state.condParamObs[i],
        ids[i],
        onCondChange,
        'value'
      )
    } else {
      disableObs(state.condParamObs[i])
    }
  }
}

// --- Auto XY ---------------------------------------------------------------

const AUTO_XY_KEY = 'autoXY'
const AUTO_ENV_KEY = 'autoEnv'

let nameApi: LiveAPI = null
function paramName(paramIdx: number | string): string {
  if (typeof paramIdx === 'string') return paramIdx // a k4-controls name
  const id = paramIdx > 0 ? state.allParamIds[paramIdx] || 0 : 0
  if (!id) return ''
  if (!nameApi) nameApi = new LiveAPI(noFn, '')
  nameApi.id = id // numeric: interns no symbol (CLAUDE.md)
  if (+nameApi.id === 0) return ''
  return dequote(nameApi.get('name').toString())
}

// Reads every bank's parameter names up front (one get per parameter), so
// the pads are known for all bank pages, not only the one on screen. Skipped
// while the feature is off.
function computeXYPairs() {
  if (!state.autoXY && !state.autoEnv) {
    state.xyPairs = []
    state.envs = []
    return
  }
  const controls = allControls(
    state.bankParamArr.map(function (bank) {
      const names: string[] = []
      for (let i = 0; i < SLOTS_PER_BANK; i++) {
        const idx = bank.paramIdxArr[i]
        names.push(idx === undefined ? '' : paramName(idx))
      }
      return names
    }),
    { pairs: state.autoXY, envs: state.autoEnv }
  )
  state.xyPairs = controls.pairs
  state.envs = controls.envs
}

// A parameter on the current bank was renamed. Re-pair after the burst
// settles (a rename can fire per keystroke-commit, and one rename may touch
// several slots), and send /bxyPairs only when the pairing actually changed.
// Only the bank on screen is observed, which covers renaming rack macros;
// other banks catch up on the next device/parameter change.
const renameTask = new Task(function () {
  if (!state.autoXY && !state.autoEnv) return
  const before = state.xyPairs.join(',') + '|' + state.envs.join(',')
  computeXYPairs()
  if (state.xyPairs.join(',') + '|' + state.envs.join(',') !== before) {
    osc('/bEnvs', state.envs)
    osc('/bxyPairs', state.xyPairs)
  }
})
function onParamRename() {
  renameTask.cancel()
  renameTask.schedule(50)
}

// /autoXY <0|1> from the app; persisted per device instance, on by default.
function setAutoXY(val: number) {
  const next = !!+val
  if (next !== state.autoXY) {
    state.autoXY = next
    if (ctx) ctx.settings.set(AUTO_XY_KEY, next ? 1 : 0)
    computeXYPairs()
  }
  osc('/autoXY', state.autoXY ? 1 : 0)
  sendBankNames()
}

// /autoEnv <0|1> from the app: envelope controls, the same way as Auto XY.
function setAutoEnv(val: number) {
  const next = !!+val
  if (next !== state.autoEnv) {
    state.autoEnv = next
    if (ctx) ctx.settings.set(AUTO_ENV_KEY, next ? 1 : 0)
    computeXYPairs()
  }
  osc('/autoEnv', state.autoEnv ? 1 : 0)
  sendBankNames()
}

function toggleOnOff() {
  if (!apiValid(state.onOffWatcher)) {
    return
  }
  const currVal = parseInt(state.onOffWatcher.get('value'))
  state.onOffWatcher.set('value', currVal ? 0 : 1)
}

function updateDeviceOnOff(iargs: IArguments) {
  const args = arrayfromargs(iargs)
  if (args[0] === 'value') {
    osc('/bOnOff', parseInt(args[1]))
  }
}

// Same encoding as /bparamNauto: bits 0-1 the automation state, bit 2 (value 4)
// when a macro controls it. 0 when there is no device.
function emitOnOffAuto() {
  const api = state.onOffBound ? state.onOffWatcher : null
  osc(
    '/bOnOffAuto',
    api
      ? parseInt(api.get('automation_state')) +
          (parseInt(api.get('is_enabled')) ? 0 : 4)
      : 0
  )
}

function bindOnOffAuto(paramId: number) {
  state.onOffBound = !!paramId
  if (!paramId) {
    if (state.onOffAutoApi) state.onOffAutoApi.id = 0
    if (state.onOffStateApi) state.onOffStateApi.id = 0
    emitOnOffAuto()
    return
  }
  // Attaching fires each callback with the current value.
  state.onOffAutoApi = ensureObs(
    state.onOffAutoApi,
    paramId,
    onOnOffAuto,
    'automation_state'
  )
  state.onOffStateApi = ensureObs(
    state.onOffStateApi,
    paramId,
    onOnOffAuto,
    'state'
  )
}

function onOnOffAuto(iargs: IArguments) {
  const prop = arrayfromargs(iargs)[0]
  if (prop === 'automation_state' || prop === 'state') emitOnOffAuto()
}

// --- Variations ------------------------------------------------------------

function onVariationChange() {
  const api = getSelectedDeviceApi()
  if (!apiValid(api)) {
    return
  }
  if (!+api.get('can_have_chains')) {
    // only applies to racks
    return
  }
  const varCount = +api.get('variation_count')
  const varSelected = +api.get('selected_variation_index')
  osc('/blu/variations', { count: varCount, selected: varSelected })
}

function variationNew() {
  const api = getSelectedDeviceApi()
  if (!apiValid(api)) {
    return
  }
  if (!+api.get('can_have_chains')) {
    return
  }
  api.call('store_variation')
  const numVariations = +api.get('variation_count') || 1
  api.set('selected_variation_index', numVariations - 1)
  onVariationChange()
}
function variationDelete(idx: number) {
  const api = getSelectedDeviceApi()
  if (!apiValid(api)) {
    return
  }
  if (!+api.get('can_have_chains')) {
    return
  }
  api.set('selected_variation_index', idx)
  api.call('delete_selected_variation')
}
function variationRecall(idx: number) {
  const api = getSelectedDeviceApi()
  if (!apiValid(api)) {
    return
  }
  if (!+api.get('can_have_chains')) {
    return
  }
  api.set('selected_variation_index', idx)
  api.call('recall_selected_variation')
  onVariationChange()
}
function randomMacros() {
  const api = getSelectedDeviceApi()
  if (!apiValid(api)) {
    return
  }
  if (!+api.get('can_have_chains')) {
    return
  }
  api.call('randomize_macros')
}

// --- Cue points ------------------------------------------------------------

function sendCuePoints() {
  const api = getUtilApi()
  api.goto('live_set')
  let numerator = parseFloat(api.get('signature_numerator').toString())
  if (typeof numerator !== 'number' || numerator <= 0) {
    numerator = 4
    log('Warning: Could not retrieve time signature. Defaulting to 4/4.')
  }

  const result = state.cuePointNames
    .slice(0, state.cuePointCount)
    .map((cuePoint, idx) => {
      const cuePointTime = parseFloat(cuePoint.get('time'))
      const rawBarIndex = Math.floor(cuePointTime / numerator)
      const rawBeatIndex = cuePointTime % numerator
      const displayBar = rawBarIndex + 1
      let displayBeat = rawBeatIndex + 1
      displayBeat = Math.floor(displayBeat)
      const displaySixteenths = Math.floor((cuePointTime % 1.0) * 4) + 1
      const disp = displayBar + '.' + displayBeat + '.' + displaySixteenths

      return {
        idx,
        name: cuePoint.get('name').toString(),
        time: cuePointTime,
        disp,
      }
    })
  osc('/cuePoints', result)
}

const sendCuePointsTask = new Task(sendCuePoints)
function debounceSendCuePoints() {
  sendCuePointsTask.cancel()
  sendCuePointsTask.schedule(20)
}

function onCuePointNameChange(args: IArguments) {
  if (args[0] !== 'name') {
    return
  }
  debounceSendCuePoints()
}
function onCuePointTimeChange(args: IArguments) {
  if (args[0] !== 'time') {
    return
  }
  debounceSendCuePoints()
}

function cuePointsChange(args: IArguments) {
  if (args[0] !== 'cue_points') {
    return
  }
  const cuePointIds = cleanArr(arrayfromargs(args) as IdObserverArg)

  // Re-point a POOL of cue-point observers instead of detach+recreate. Detaching
  // leaks ~6 symbols each (see CLAUDE.md), and the old code's reason for
  // detaching — an armed LiveAPI left for GC fires its callback mid-finalization
  // and aborts Live — is satisfied better by NEVER dropping the objects: re-point
  // the ones we need, disable (property='') the surplus, keep them all alive.
  for (let i = 0; i < cuePointIds.length; i++) {
    const id = cuePointIds[i]
    if (state.cuePointNames[i]) {
      state.cuePointNames[i].id = id
      state.cuePointNames[i].property = 'name'
    } else {
      const a = new LiveAPI(onCuePointNameChange, '')
      a.id = id
      a.property = 'name'
      state.cuePointNames[i] = a
    }
    if (state.cuePointTimes[i]) {
      state.cuePointTimes[i].id = id
      state.cuePointTimes[i].property = 'time'
    } else {
      const a = new LiveAPI(onCuePointTimeChange, '')
      a.id = id
      a.property = 'time'
      state.cuePointTimes[i] = a
    }
  }
  for (let i = cuePointIds.length; i < state.cuePointNames.length; i++) {
    state.cuePointNames[i].property = ''
    if (state.cuePointTimes[i]) state.cuePointTimes[i].property = ''
  }
  state.cuePointCount = cuePointIds.length
  debounceSendCuePoints()
}

// The cue point at row `idx`, or null if that row doesn't exist. The pooled
// name observer is ALREADY bound to it, so this needs no handle of its own and
// builds no 'live_set cue_points N' path (each distinct one would intern a
// permanent symbol). jump()/set() on the observer are safe: neither moves its
// target, and a rename simply re-fires its own callback.
//
// NOTE the guard is apiValid(), not `if (api.id)`: .id reads back as the STRING
// "0" for an unresolved object, which is truthy — the old check let a stale
// index call jump()/set() on nothing.
function cuePointAt(idx: number): LiveAPI | null {
  const i = parseInt(idx as any)
  if (isNaN(i) || i < 0 || i >= state.cuePointCount) {
    return null
  }
  const api = state.cuePointNames[i]
  return apiValid(api) ? api : null
}

function playCuePoint(val: number) {
  const api = cuePointAt(val)
  if (!api) {
    return
  }
  api.call('jump')
  const ctlApi = getLiveSetApi()
  const isPlaying = parseInt(ctlApi.get('is_playing'))
  if (!isPlaying) {
    ctlApi.call('start_playing')
  }
}
function gotoCuePoint(val: number) {
  const api = cuePointAt(val)
  if (api) {
    api.call('jump')
  }
}
// Toggle a cue point at the current playhead (Live's transport 'Set' button).
// The cue_points observer re-pushes /cuePoints afterward.
function addCuePoint() {
  getLiveSetApi().call('set_or_delete_cue')
}
// Rename: /renameCuePoint/<idx> carries the new name as its value.
function renameCuePoint(address: string, value: any) {
  const m = address.match(/\/(\d+)$/)
  if (!m) {
    return
  }
  const api = cuePointAt(parseInt(m[1]))
  if (api) {
    api.set('name', String(value))
  }
}
// Delete: jump to the cue (so the playhead sits on it) then toggle it off —
// there's no direct cue-point delete in the Live API.
function deleteCuePoint(val: number) {
  const api = cuePointAt(val)
  if (api) {
    api.call('jump')
    getLiveSetApi().call('set_or_delete_cue')
  }
}

// --- Transport observers ---------------------------------------------------

const transportObservers: LiveAPI[] = []
const TRANSPORT_MAP: [string, string][] = [
  ['is_playing', '/isPlaying'],
  ['loop', '/loop'],
  ['tempo', '/tempo'],
  ['metronome', '/metronome'],
  ['record_mode', '/recordMode'],
  ['session_record', '/sessionRecord'],
  ['arrangement_overdub', '/arrangementOverdub'],
  ['re_enable_automation_enabled', '/reEnableAutomationEnabled'],
  ['loop_start', '/loopStart'],
  ['loop_length', '/loopLength'],
  ['back_to_arranger', '/backToArranger'],
]
function makeTransportCb(prop: string, addr: string) {
  return function (args: IArguments) {
    if (args[0] !== prop) {
      return
    }
    osc(addr, parseFloat(args[1] as any))
  }
}
function initTransportObservers() {
  if (transportObservers.length) {
    return
  }
  for (const pair of TRANSPORT_MAP) {
    const api = new LiveAPI(makeTransportCb(pair[0], pair[1]), 'live_set')
    api.property = pair[0]
    transportObservers.push(api)
  }
}

// --- Song position (transport playhead, 'pos' capability) ------------------
// The playhead is OBSERVED (`current_song_time`) and the outbound send is
// throttled to ~20Hz (trailing edge) — the observer fires every few ms during
// playback, so an unthrottled send would flood OSC. This also covers the
// stopped case: a cue-point jump or /scrub moves current_song_time, the
// observer fires, and the new position is sent. Song length (`last_event_time`)
// is NOT observable, so it is polled on a slow always-on timer (it grows during
// recording / arrangement edits). The time signature IS observable. The app
// uses songPos/songLen for the graphical timeline and songSig to render
// bar.beat.16th. Inbound /scrub sets current_song_time.

const SONG_POS_THROTTLE_MS = 50
const SONG_LEN_POLL_MS = 500
let songPosApi: LiveAPI = null
let songPosTask: MaxTask = null
let songPosPending = false
let pendingSongPos = 0
let songLenTask: MaxTask = null
let lastSongPos = -1
let lastSongLen = -1
let songSigNumApi: LiveAPI = null
let songSigDenApi: LiveAPI = null

// Trailing-edge flush: emit at most one /songPos per throttle window.
function flushSongPos() {
  if (!songPosPending) {
    return
  }
  songPosPending = false
  if (pendingSongPos !== lastSongPos) {
    lastSongPos = pendingSongPos
    osc('/songPos', pendingSongPos)
  }
}

function onSongPosChange(args: IArguments) {
  if (args[0] !== 'current_song_time') {
    return
  }
  pendingSongPos = parseFloat(args[1] as any)
  if (!songPosPending) {
    songPosPending = true
    songPosTask.schedule(SONG_POS_THROTTLE_MS)
  }
}

// Force-read and send the current position (reconnect / refresh path).
function sendSongPos() {
  const pos = parseFloat(getLiveSetApi().get('current_song_time'))
  if (pos !== lastSongPos) {
    lastSongPos = pos
    osc('/songPos', pos)
  }
}

function sendSongLen() {
  const len = parseFloat(getLiveSetApi().get('last_event_time'))
  if (len !== lastSongLen) {
    lastSongLen = len
    osc('/songLen', len)
  }
}

function sendSongSig() {
  const api = getLiveSetApi()
  osc('/songSig', [
    parseInt(api.get('signature_numerator')),
    parseInt(api.get('signature_denominator')),
  ])
}

function initSongPosObservers() {
  if (songLenTask) {
    return
  }
  songPosTask = new Task(flushSongPos) as MaxTask
  songPosApi = new LiveAPI(onSongPosChange, 'live_set')
  songPosApi.property = 'current_song_time'

  // last_event_time isn't observable — poll it on a slow always-on timer.
  songLenTask = new Task(function () {
    sendSongLen()
    songLenTask.schedule(SONG_LEN_POLL_MS)
  }) as MaxTask
  songLenTask.schedule(SONG_LEN_POLL_MS)

  songSigNumApi = new LiveAPI(function (args: IArguments) {
    if (args[0] === 'signature_numerator') {
      sendSongSig()
    }
  }, 'live_set')
  songSigNumApi.property = 'signature_numerator'

  songSigDenApi = new LiveAPI(function (args: IArguments) {
    if (args[0] === 'signature_denominator') {
      sendSongSig()
    }
  }, 'live_set')
  songSigDenApi.property = 'signature_denominator'
}

function scrub(beats: number) {
  getLiveSetApi().set('current_song_time', Math.max(0, beats))
  sendSongPos()
}

// Arrangement loop brace. loop_start / loop_length echo back via the transport
// observers, so the app's loop handles converge after a drag.
function setLoopStart(beats: number) {
  getLiveSetApi().set('loop_start', Math.max(0, beats))
}
function setLoopLength(beats: number) {
  getLiveSetApi().set('loop_length', Math.max(0, beats))
}

// --- Selected track/device name + track color ------------------------------

let trackName = ''
let deviceName = ''
// What the shown device IS, in Live's words ("Simpler", "Utility"), since its
// name may be a preset's or the user's. Set from onParameterChange, so it
// follows a pinned bluhand too.
let deviceKind = ''
let trackNameApi: LiveAPI = null
let deviceNameApi: LiveAPI = null
let trackColorApi: LiveAPI = null

function emitCurrDeviceName() {
  osc('/bcurrDeviceName', trackName + ' > ' + deviceName)
}

function setDeviceKind(kind: string) {
  if (kind === deviceKind) return
  deviceKind = kind
  osc('/bcurrDeviceKind', deviceKind)
}

function initNameColorObservers() {
  if (trackNameApi) {
    return
  }
  // Registered once (this block is guarded): re-point our current-track/device
  // observers whenever Knobbler's focus pointer moves (unlocked nav / lock flip).
  ctx.focus.onChange(rebindFocusHandles)
  trackNameApi = new LiveAPI(function (args: IArguments) {
    if (args[0] !== 'name') {
      return
    }
    trackName = dequote(args[1].toString())
    emitCurrDeviceName()
  })

  deviceNameApi = new LiveAPI(function (args: IArguments) {
    if (args[0] !== 'name') {
      return
    }
    deviceName = dequote(args[1].toString())
    emitCurrDeviceName()
  }, ctx.focus.devicePath())
  deviceNameApi.mode = 1
  deviceNameApi.property = 'name'

  trackColorApi = new LiveAPI(function (args: IArguments) {
    if (args[0] !== 'color') {
      return
    }
    Slots.setColor(args[1].toString())
  })
  if (state.headerTrackId) {
    repointId(trackNameApi, state.headerTrackId, 'name')
    repointId(trackColorApi, state.headerTrackId, 'color')
  }
}

// Bind the bluhand header (track name + color) to the track that OWNS the
// displayed device, found by walking up the device's canonical_parent chain and
// observed by ID. The header describes the device being controlled, so it
// follows THAT device's track, not Live's selection (which can move to a
// deviceless track while the displayed device stays put). It must be by id, not
// by an index path like `live_set tracks 7`: grouping, inserting or deleting a
// track shifts the indices, and a path observer would silently start reporting
// whichever track moved into that slot. A chain device resolves to the track
// holding its rack. A device with no track (id 0) leaves the header on the last
// real one.
function bindHeaderTrack(deviceId: number) {
  const trackId = deviceId ? getParentTrackForDevice(deviceId) : 0
  if (!trackId || trackId === state.headerTrackId) return
  state.headerTrackId = trackId
  repointId(trackNameApi, trackId, 'name')
  repointId(trackColorApi, trackId, 'color')
}

// Focus changed (unlocked nav, or a lock/unlock transition): re-point every
// "current track/device" observer at Knobbler's new target. In locked mode the
// targets are Live's selection paths (auto-following), so this only fires on
// unlock-mode navigation and lock transitions — see k4-focus.
function rebindFocusHandles() {
  // A pinned bluhand ignores focus moves; setPin(0) calls this to catch up.
  if (state.pinnedId) return
  const dp = ctx.focus.devicePath()
  // Track name/color are NOT repointed here: they follow the displayed device's
  // owning track, repointed in onParameterChange when the device actually
  // changes. Repointing paramsWatcher below re-fires that (debouncedParameter
  // change), and on a deviceless target it stays put — exactly what we want.
  repointPath(deviceNameApi, dp, 'name')
  repointPath(state.paramsWatcher, dp, 'parameters')
  repointPath(state.variationsWatcher, dp, 'variation_count')
  if (selectedDeviceApi) {
    if (dp) {
      selectedDeviceApi.path = dp
      selectedDeviceApi.mode = 1
    } else {
      selectedDeviceApi.id = 0
    }
  }
  // Slots + banks follow the new device: paramsWatcher's repoint re-fires
  // debouncedParameterChange, which rebuilds the bank/slot bindings.
}

// --- Pin -------------------------------------------------------------------
// /bPin 1 holds bluhand on the device it shows now, so navigating (in Live or
// from the app) moves Knobbler's focus without moving bluhand. The same
// observers rebindFocusHandles points at the focus path are bound to the
// device by id instead, which also survives devices inserted ahead of it.
// /bPin 0 re-points them at the focus. Track name/color need nothing: they
// follow the shown device's track from onParameterChange.
function setPin(val: number) {
  const next = val ? state.currDeviceId : 0
  if (next !== state.pinnedId) {
    state.pinnedId = next
    if (next) {
      repointId(deviceNameApi, next, 'name')
      repointId(state.paramsWatcher, next, 'parameters')
      repointId(state.variationsWatcher, next, 'variation_count')
      repointId(getSelectedDeviceApi(), next, '')
    } else {
      rebindFocusHandles()
    }
  }
  osc('/bPin', state.pinnedId ? 1 : 0)
}

// Re-push all bluhand state to a (re)connecting client. Called at the end of
// init() so the existing 'init' trigger (fired on app refresh) re-syncs the
// client; [v8] reserves the `refresh` selector, so we never route it here.
function pushState() {
  const api = getLiveSetApi()
  for (const pair of TRANSPORT_MAP) {
    osc(pair[1], parseFloat(api.get(pair[0])))
  }
  sendSongSig()
  // Force a fresh push for a reconnecting/refreshing client.
  lastSongPos = -1
  lastSongLen = -1
  sendSongPos()
  sendSongLen()
  // Cue points aren't re-emitted by the cue_points watcher on a refresh (it
  // only fires on creation), so re-push them here for a reconnecting client
  // whose osc cache was cleared on /ack.
  debounceSendCuePoints()
  emitCurrDeviceName()
  osc('/bcurrDeviceKind', deviceKind)
  if (state.onOffBound) {
    osc('/bOnOff', parseInt(state.onOffWatcher.get('value')))
  }
  emitOnOffAuto()
  onVariationChange()
  osc('/autoXY', state.autoXY ? 1 : 0)
  osc('/autoEnv', state.autoEnv ? 1 : 0)
  osc('/bPin', state.pinnedId ? 1 : 0)
  // A refreshing client cleared its cache: prefetch its idle pages again.
  prefetchKey = ''
  sendCurrBank()
}

// --- Navigation ------------------------------------------------------------

function unfoldParentTracks(objId: number) {
  const util = getUtilApi()
  util.id = objId
  if (!apiValid(util)) {
    return
  }
  let counter = 0
  while (counter < 20) {
    const isFoldable =
      util.type === 'Track' && parseInt(util.get('is_foldable'))
    if (isFoldable) {
      const foldState = parseInt(util.get('fold_state'))
      if (foldState === 1) {
        util.set('fold_state', 0)
      }
    }
    util.id = parseInt(util.get('canonical_parent')[1] as any)
    if (util.type === 'Song') {
      break
    }
    counter++
  }
}

function getParentTrackForDevice(deviceId: number) {
  const util = getUtilApi()
  util.id = deviceId
  if (isDevice(util)) {
    let counter = 0
    while (counter < 20) {
      util.id = parseInt(util.get('canonical_parent')[1] as any)
      if (util.type === 'Track') {
        return apiId(util)
      }
      counter++
    }
  }
  return 0
}

function gotoDevice(deviceIdStr: string) {
  const deviceId = parseInt(deviceIdStr)
  if (!deviceId) {
    return
  }
  const util = getUtilApi()
  util.id = deviceId
  if (!isDevice(util)) {
    return
  }
  const trackId = getParentTrackForDevice(deviceId)
  if (trackId === 0) {
    log('no track for device ' + deviceId)
  } else {
    gotoTrack(trackId.toString())
  }
  ctx.focus.selectDevice(deviceId)
}

function hideChains(deviceId: string) {
  const obj = getUtilApi()
  obj.id = parseInt(deviceId as any)
  // The id can be stale (see isDevice) — seen resolving to the Song.
  if (!isDevice(obj)) {
    return
  }
  if (/\bcan_have_chains\b/.test(obj.info) && +obj.get('can_have_chains')) {
    obj.goto('view')
    obj.set('is_showing_chain_devices', 0)
  }
}

function gotoChain(chainIdStr: string) {
  const chainId = parseInt(chainIdStr)
  const api = getUtilApi()
  api.id = chainId
  if (!isChain(api)) {
    return
  }
  unfoldParentTracks(chainId)
  api.id = chainId
  const devices = cleanArr(api.get('devices'))
  if (devices && devices[0]) {
    // Route through gotoDevice, not focus.selectDevice: Live hands the blue hand
    // to a device only if its track is already selected ("the device gets the
    // appointed device (blue hand) only if its track is selected" — LOM
    // Song.View.select_device), and gotoDevice selects the owning track first.
    gotoDevice(devices[0].toString())
    return
  }
}

function toggleGroup(groupId: number) {
  const util = getUtilApi()
  util.id = groupId
  if (!isTrack(util)) {
    log('ERROR: Not a track ' + groupId)
    return
  }
  if (!parseInt(util.get('is_foldable'))) {
    log('ERROR: Not foldable ' + groupId)
    return
  }
  const foldState = parseInt(util.get('fold_state'))
  util.set('fold_state', foldState ? 0 : 1)
}

function gotoTrack(trackIdStr: string) {
  const trackId = parseInt(trackIdStr)
  const util = getUtilApi()
  util.id = trackId
  if (!isTrack(util)) {
    return
  }
  let counter = 0
  while (counter < 20) {
    const groupIds = cleanArr(util.get('group_track'))
    if (!groupIds.length) break
    util.id = groupIds[0]
    if (!apiValid(util)) break
    const foldState = parseInt(util.get('fold_state').toString())
    if (foldState === 1) {
      util.set('fold_state', 0)
    }
    counter++
  }
  ctx.focus.selectTrack(trackId)
}

// --- Reusable LiveAPI handles ----------------------------------------------

let utilApi: LiveAPI = null
function getUtilApi() {
  if (!utilApi) {
    utilApi = new LiveAPI(noFn, 'live_set')
  }
  return utilApi
}
let selectedDeviceApi: LiveAPI = null
function getSelectedDeviceApi() {
  if (!selectedDeviceApi) {
    selectedDeviceApi = new LiveAPI(noFn, ctx.focus.devicePath())
    selectedDeviceApi.mode = 1
  }
  return selectedDeviceApi
}
let liveSetApi: LiveAPI = null
function getLiveSetApi() {
  if (!liveSetApi) {
    liveSetApi = new LiveAPI(noFn, 'live_set')
  }
  return liveSetApi
}

// --- Transport controls ----------------------------------------------------

function toggleMetronome() {
  const api = getLiveSetApi()
  const metroVal = parseInt(api.get('metronome'))
  api.set('metronome', metroVal ? 0 : 1)
}
function tapTempo() {
  const api = getLiveSetApi()
  api.call('tap_tempo')
}
function setTempo(val: number) {
  const api = getLiveSetApi()
  api.set('tempo', val)
}
function btnSkipPrev() {
  getLiveSetApi().call('jump_to_prev_cue')
}
function btnSkipNext() {
  getLiveSetApi().call('jump_to_next_cue')
}
function btnReEnableAutomation() {
  getLiveSetApi().call('re_enable_automation')
}
function btnLoop() {
  const ctlApi = getLiveSetApi()
  const isLoop = parseInt(ctlApi.get('loop'))
  ctlApi.set('loop', isLoop ? 0 : 1)
}
function btnCaptureMidi() {
  getLiveSetApi().call('capture_midi')
}
function btnArrangementOverdub() {
  const ctlApi = getLiveSetApi()
  const isOverdub = parseInt(ctlApi.get('arrangement_overdub'))
  ctlApi.set('arrangement_overdub', isOverdub ? 0 : 1)
}
function btnSessionRecord() {
  const ctlApi = getLiveSetApi()
  const isRecord = parseInt(ctlApi.get('session_record'))
  ctlApi.set('session_record', isRecord ? 0 : 1)
}
// "Back to Arrangement" — Live sets back_to_arranger to 1 when session clips
// override the arrangement; the button only returns to the arrangement (sets 0).
function btnBackToArranger() {
  getLiveSetApi().set('back_to_arranger', 0)
}

function ctlRec() {
  const ctlApi = getLiveSetApi()
  const currMode = parseInt(ctlApi.get('record_mode'))
  ctlApi.set('record_mode', currMode === 1 ? 0 : 1)
}
function ctlPlay() {
  getLiveSetApi().call('start_playing')
}
function ctlStop() {
  getLiveSetApi().call('stop_playing')
}
function undo() {
  getLiveSetApi().call('undo')
}
function redo() {
  getLiveSetApi().call('redo')
}

// --- Init ------------------------------------------------------------------

// Idempotent: 'init' fires on every app refresh, not just load. Creating an
// observer re-fires it with the current value, so first-time setup pushes all
// state; pushState() covers the re-refresh case where observers already exist.
function init(c: AppContext) {
  setOscSink(c.osc)
  Slots.bindOsc(c.osc)
  ctx = c
  const storedAutoXY = c.settings.get(AUTO_XY_KEY)
  state.autoXY =
    storedAutoXY === null || storedAutoXY === undefined ? true : !!+storedAutoXY
  const storedAutoEnv = c.settings.get(AUTO_ENV_KEY)
  state.autoEnv =
    storedAutoEnv === null || storedAutoEnv === undefined
      ? false
      : !!+storedAutoEnv
  Slots.initSlots()
  Slots.setRenameHandler(onParamRename)
  Slots.setSelectorHandlers(selectorIndex, writeSelector)
  initTransportObservers()
  initSongPosObservers()
  initNameColorObservers()

  if (!state.paramsWatcher) {
    state.paramsWatcher = new LiveAPI(
      debouncedParameterChange,
      ctx.focus.devicePath()
    )
    state.paramsWatcher.mode = 1
    state.paramsWatcher.property = 'parameters'
  }

  if (!state.variationsWatcher) {
    state.variationsWatcher = new LiveAPI(
      onVariationChange,
      ctx.focus.devicePath()
    )
    state.variationsWatcher.mode = 1
    state.variationsWatcher.property = 'variation_count'
  }

  if (!state.cuePointsWatcher) {
    state.cuePointsWatcher = new LiveAPI(cuePointsChange, 'live_set')
    state.cuePointsWatcher.property = 'cue_points'
  }

  pushState()
}

// --- Route table (the module's slice of the OSC namespace) -----------------
// Dispatched by the [v8 knobbler] entry via direct function calls. Mirrors the
// old router's OUTLET_BLUHAND entries (parse kind = old handler: bare=bareMsg,
// val=stdVal, slot=stdSlot, slotVal=stdSlotVal).
const routes: Route[] = [
  { prefix: '/bval', parse: 'slotVal', fn: val, coalesce: true },
  { prefix: '/bkMap', parse: 'slotVal', fn: bkMap },
  { prefix: '/bBank', parse: 'slot', fn: gotoBank },
  { prefix: '/autoXY', parse: 'val', fn: setAutoXY },
  { prefix: '/autoEnv', parse: 'val', fn: setAutoEnv },
  { prefix: '/bPin', parse: 'val', fn: setPin },
  { prefix: '/bbankPrev', parse: 'bare', fn: bankPrev },
  { prefix: '/bbankNext', parse: 'bare', fn: bankNext },
  { prefix: '/bdefaultbval', parse: 'slot', fn: bSetDefault },
  { prefix: '/bdefault bval', parse: 'slot', fn: bSetDefault },
  { prefix: '/toggleOnOff', parse: 'bare', fn: toggleOnOff },
  { prefix: '/hideChains', parse: 'val', fn: hideChains },
  { prefix: '/toggleGroup', parse: 'val', fn: toggleGroup },
  { prefix: '/gotoTrack', parse: 'val', fn: gotoTrack },
  { prefix: '/gotoChain', parse: 'val', fn: gotoChain },
  { prefix: '/gotoDevice', parse: 'val', fn: gotoDevice },
  { prefix: '/blu/macros/random', parse: 'bare', fn: randomMacros },
  { prefix: '/blu/variation/new', parse: 'bare', fn: variationNew },
  { prefix: '/blu/variation/delete', parse: 'val', fn: variationDelete },
  { prefix: '/blu/variation/select', parse: 'val', fn: variationRecall },
  { prefix: '/gotoCuePoint', parse: 'val', fn: gotoCuePoint },
  { prefix: '/playCuePoint', parse: 'val', fn: playCuePoint },
  { prefix: '/addCuePoint', parse: 'bare', fn: addCuePoint },
  { prefix: '/renameCuePoint', parse: 'custom', fn: renameCuePoint },
  { prefix: '/deleteCuePoint', parse: 'val', fn: deleteCuePoint },
  { prefix: '/btnSkipPrev', parse: 'bare', fn: btnSkipPrev },
  { prefix: '/btnSkipNext', parse: 'bare', fn: btnSkipNext },
  {
    prefix: '/btnReEnableAutomation',
    parse: 'bare',
    fn: btnReEnableAutomation,
  },
  { prefix: '/btnLoop', parse: 'bare', fn: btnLoop },
  { prefix: '/btnCaptureMidi', parse: 'bare', fn: btnCaptureMidi },
  {
    prefix: '/btnArrangementOverdub',
    parse: 'bare',
    fn: btnArrangementOverdub,
  },
  { prefix: '/btnSessionRecord', parse: 'bare', fn: btnSessionRecord },
  { prefix: '/btnBackToArranger', parse: 'bare', fn: btnBackToArranger },
  { prefix: '/bCtlRec', parse: 'bare', fn: ctlRec },
  { prefix: '/bCtlPlay', parse: 'bare', fn: ctlPlay },
  { prefix: '/bCtlStop', parse: 'bare', fn: ctlStop },
  { prefix: '/scrub', parse: 'val', fn: scrub, coalesce: true },
  { prefix: '/loopStart', parse: 'val', fn: setLoopStart, coalesce: true },
  { prefix: '/loopLength', parse: 'val', fn: setLoopLength, coalesce: true },
  { prefix: '/metronome', parse: 'bare', fn: toggleMetronome },
  { prefix: '/tapTempo', parse: 'bare', fn: tapTempo },
  { prefix: '/tempo', parse: 'val', fn: setTempo, coalesce: true },
  { prefix: '/undo', parse: 'bare', fn: undo },
  { prefix: '/redo', parse: 'bare', fn: redo },
]

log('reloaded k4-bluhand')

export { routes, init, gotoDevice, gotoTrack }
