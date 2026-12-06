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

import config from './k4-config'
import {
  cleanArr,
  colorToString,
  dequote,
  fixFloat,
  logFactory,
  osc,
  setOscSink,
} from './utils'
import { apiValid, disableObs, obsById, reArm } from './liveApi'
import { MAX_SENDS, noFn, PAUSE_MS } from './consts'

const log = logFactory(config)

let ctx: AppContext = null

type Strip = {
  idx: number
  chainId: number
  volId: number
  panId: number
  sendIds: number[]
  vol: LiveAPI
  pan: LiveAPI
  mute: LiveAPI
  solo: LiveAPI
  mutedViaSolo: LiveAPI
  name: LiveAPI
  color: LiveAPI
  sends: LiveAPI[]
  // `state` observers, one per control above: a macro mapping changes the
  // parameter's is_enabled (not observable) along with its state.
  volState: LiveAPI
  panState: LiveAPI
  sendStates: LiveAPI[]
  // Echo suppression after an app write, per control ('vol', 'pan', 'send3').
  pausedUntil: Record<string, number>
}

const state = {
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
  strips: [] as Strip[],
  selObs: null as LiveAPI,
  chainsObs: null as LiveAPI,
  returnsObs: null as LiveAPI,
  selPausedUntil: 0,
}

// Non-observing reader, re-pointed by id (numeric: interns nothing).
let rd: LiveAPI = null
function reader(id: number): LiveAPI {
  if (!rd) rd = new LiveAPI(noFn, '')
  rd.id = id
  return rd
}

function firstId(api: LiveAPI, prop: string): number {
  const ids = cleanArr(api.get(prop))
  return ids.length ? ids[0] : 0
}

function paused(until: number) {
  return Date.now() < until
}

// --- Debounced follow-ups (ONE Task each: a Task per event leaks) ----------

const rebindTask = new Task(function () {
  bind()
})
function scheduleRebind() {
  if (state.binding) return
  rebindTask.cancel()
  rebindTask.schedule(50)
}

const listTask = new Task(function () {
  sendChainList()
})
function scheduleList() {
  if (state.binding) return
  listTask.cancel()
  listTask.schedule(50)
}

// --- Strip observers -------------------------------------------------------

function lockOf(paramId: number): number {
  if (!paramId) return 0
  return parseInt(reader(paramId).get('is_enabled') as any) ? 0 : 1
}

function strValue(paramId: number, v: number): string {
  if (!paramId) return ''
  const s = reader(paramId).call('str_for_value', fixFloat(v)) as any
  return s ? s.toString() : ''
}

function prefix(strip: Strip) {
  return '/rack/' + strip.idx
}

function makeStrip(idx: number): Strip {
  const strip: Strip = {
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
  }
  strip.vol = obsById(0, function (args: any) {
    const a = arrayfromargs(args)
    if (a[0] !== 'value' || paused(strip.pausedUntil.vol || 0)) return
    const v = parseFloat(a[1]) || 0
    osc(prefix(strip) + '/vol', v)
    osc(prefix(strip) + '/volStr', strValue(strip.volId, v))
  })
  strip.volState = obsById(0, function (args: any) {
    if (arrayfromargs(args)[0] !== 'state') return
    osc(prefix(strip) + '/volLock', lockOf(strip.volId))
  })
  strip.panState = obsById(0, function (args: any) {
    if (arrayfromargs(args)[0] !== 'state') return
    osc(prefix(strip) + '/panLock', lockOf(strip.panId))
  })
  strip.pan = obsById(0, function (args: any) {
    const a = arrayfromargs(args)
    if (a[0] !== 'value' || paused(strip.pausedUntil.pan || 0)) return
    osc(prefix(strip) + '/pan', parseFloat(a[1]) || 0)
  })
  strip.mute = obsById(0, function (args: any) {
    const a = arrayfromargs(args)
    if (a[0] !== 'mute') return
    osc(prefix(strip) + '/mute', parseInt(a[1]) ? 1 : 0)
  })
  strip.mutedViaSolo = obsById(0, function (args: any) {
    const a = arrayfromargs(args)
    if (a[0] !== 'muted_via_solo') return
    osc(prefix(strip) + '/mutedViaSolo', parseInt(a[1]) ? 1 : 0)
  })
  strip.solo = obsById(0, function (args: any) {
    const a = arrayfromargs(args)
    if (a[0] !== 'solo') return
    osc(prefix(strip) + '/solo', parseInt(a[1]) ? 1 : 0)
  })
  strip.name = obsById(0, function (args: any) {
    const a = arrayfromargs(args)
    if (a[0] === 'name') scheduleList()
  })
  strip.color = obsById(0, function (args: any) {
    const a = arrayfromargs(args)
    if (a[0] === 'color') scheduleList()
  })
  return strip
}

function ensureSendObs(strip: Strip, k: number): LiveAPI {
  if (!strip.sends[k]) {
    strip.sends[k] = obsById(0, function (args: any) {
      const a = arrayfromargs(args)
      const key = 'send' + (k + 1)
      if (a[0] !== 'value' || paused(strip.pausedUntil[key] || 0)) {
        return
      }
      osc(prefix(strip) + '/send' + (k + 1), parseFloat(a[1]) || 0)
    })
  }
  if (!strip.sendStates[k]) {
    strip.sendStates[k] = obsById(0, function (args: any) {
      if (arrayfromargs(args)[0] !== 'state') return
      osc(prefix(strip) + '/send' + (k + 1) + 'Lock', lockOf(strip.sendIds[k]))
    })
  }
  return strip.sends[k]
}

function parkStrip(strip: Strip) {
  strip.chainId = 0
  strip.volId = 0
  strip.panId = 0
  strip.sendIds = []
  disableObs(strip.vol)
  disableObs(strip.pan)
  disableObs(strip.volState)
  disableObs(strip.panState)
  disableObs(strip.mute)
  disableObs(strip.mutedViaSolo)
  disableObs(strip.solo)
  disableObs(strip.name)
  disableObs(strip.color)
  for (let k = 0; k < strip.sends.length; k++) {
    disableObs(strip.sends[k])
    disableObs(strip.sendStates[k])
  }
}

function pointStrip(strip: Strip, chainId: number, numSends: number) {
  const api = reader(chainId)
  const mixerId = firstId(api, 'mixer_device')
  strip.chainId = chainId
  strip.volId = 0
  strip.panId = 0
  strip.sendIds = []
  if (mixerId) {
    const mixer = reader(mixerId)
    strip.volId = firstId(mixer, 'volume')
    strip.panId = firstId(mixer, 'panning')
    strip.sendIds = cleanArr(mixer.get('sends')).slice(0, numSends)
  }
  // Each re-point fires the callback with the new chain's current value, which
  // is what pushes the strip to the app. A missing control (MIDI-effect chains
  // have no volume) is parked and reported as no output.
  // The state observers' re-point fire is what sends each lock.
  if (strip.volId) {
    reArm(strip.vol, strip.volId, 'value')
    reArm(strip.volState, strip.volId, 'state')
  } else {
    disableObs(strip.vol)
    disableObs(strip.volState)
    osc(prefix(strip) + '/volLock', 0)
  }
  if (strip.panId) {
    reArm(strip.pan, strip.panId, 'value')
    reArm(strip.panState, strip.panId, 'state')
  } else {
    disableObs(strip.pan)
    disableObs(strip.panState)
    osc(prefix(strip) + '/panLock', 0)
  }
  reArm(strip.mute, chainId, 'mute')
  reArm(strip.mutedViaSolo, chainId, 'muted_via_solo')
  reArm(strip.solo, chainId, 'solo')
  reArm(strip.name, chainId, 'name')
  reArm(strip.color, chainId, 'color')
  for (let k = 0; k < strip.sends.length; k++) {
    if (k >= strip.sendIds.length) {
      disableObs(strip.sends[k])
      disableObs(strip.sendStates[k])
    }
  }
  for (let k = 0; k < strip.sendIds.length; k++) {
    reArm(ensureSendObs(strip, k), strip.sendIds[k], 'value')
    reArm(strip.sendStates[k], strip.sendIds[k], 'state')
  }
}

// --- Chain list, Chain Select -----------------------------------------------

function sendChainList() {
  const list: any[] = []
  for (let i = 0; i < state.numChains; i++) {
    const strip = state.strips[i]
    const api = reader(strip.chainId)
    const hasAudio =
      !!strip.volId && !!parseInt(api.get('has_audio_output') as any)
    list.push([
      dequote(api.get('name').toString()),
      colorToString(api.get('color') as any),
      hasAudio ? 1 : 0,
      i >= state.numRegular ? 1 : 0,
    ])
    // MixerStrip reads it per strip, like a track's.
    osc(prefix(strip) + '/hasOutput', hasAudio ? 1 : 0)
  }
  osc('/rack/chains', list)
}

function sendSel(raw: number) {
  const api = reader(state.selId)
  const min = parseFloat(api.get('min') as any) || 0
  const max = parseFloat(api.get('max') as any) || 1
  const norm = max > min ? (raw - min) / (max - min) : 0
  osc('/rack/sel', Math.max(0, Math.min(1, norm)))
  osc('/rack/selStr', strValue(state.selId, raw))
}

function onSel(args: any) {
  const a = arrayfromargs(args)
  if (a[0] !== 'value' || !state.selId) return
  if (paused(state.selPausedUntil)) return
  sendSel(parseFloat(a[1]) || 0)
}

// --- Binding ----------------------------------------------------------------

function parkAll() {
  for (let i = 0; i < state.strips.length; i++) parkStrip(state.strips[i])
  disableObs(state.selObs)
  disableObs(state.chainsObs)
  disableObs(state.returnsObs)
  state.numChains = 0
  state.numRegular = 0
  state.selId = 0
}

function bind() {
  rebindTask.cancel()
  listTask.cancel()
  if (!state.active || !state.rackId) {
    parkAll()
    if (state.active) osc('/rack/chains', [])
    return
  }
  const rack = reader(state.rackId)
  if (!apiValid(rack)) {
    state.rackId = 0
    parkAll()
    osc('/rack/chains', [])
    return
  }
  state.binding = true
  const chainIds = cleanArr(rack.get('chains'))
  const returnIds = cleanArr(rack.get('return_chains')).slice(0, MAX_SENDS)
  // Drum Racks have no chain_selector at all; check before asking, since
  // getting a missing property logs an error.
  const rackApi = reader(state.rackId)
  state.selId = /\bchain_selector\b/.test(rackApi.info)
    ? firstId(rackApi, 'chain_selector')
    : 0
  osc('/rack/hasSel', state.selId ? 1 : 0)

  const returnColors: string[] = []
  for (let i = 0; i < returnIds.length; i++) {
    returnColors.push('#' + colorToString(reader(returnIds[i]).get('color')))
  }
  osc('/rack/numSends', returnIds.length)
  osc('/rack/returnColors', returnColors)

  // Grow-only pool, positionally keyed: strip i serves chain i, and the
  // return chains follow the chains.
  const allIds = chainIds.concat(returnIds)
  for (let i = state.strips.length; i < allIds.length; i++) {
    state.strips.push(makeStrip(i))
  }
  for (let i = allIds.length; i < state.strips.length; i++) {
    parkStrip(state.strips[i])
  }
  state.numChains = allIds.length
  state.numRegular = chainIds.length
  // Re-pointing pushes each strip's values; the app caches them whether or not
  // the list has arrived yet, so the order doesn't matter. Return chains get
  // no sends.
  for (let i = 0; i < allIds.length; i++) {
    const sends = i < chainIds.length ? returnIds.length : 0
    pointStrip(state.strips[i], allIds[i], sends)
  }
  sendChainList()

  // Structure: a chain added/removed/reordered, or a return chain (= a send).
  if (!state.chainsObs) state.chainsObs = obsById(0, onStructure)
  if (!state.returnsObs) state.returnsObs = obsById(0, onStructure)
  reArm(state.chainsObs, state.rackId, 'chains')
  reArm(state.returnsObs, state.rackId, 'return_chains')

  if (state.selId) {
    if (!state.selObs) state.selObs = obsById(0, onSel)
    reArm(state.selObs, state.selId, 'value')
  } else {
    disableObs(state.selObs)
  }
  state.binding = false
}

function onStructure(args: any) {
  const a = arrayfromargs(args)
  if (a[0] !== 'chains' && a[0] !== 'return_chains') return
  scheduleRebind()
}

// --- Entry points -------------------------------------------------------------

// From k4-bluhand: the device Bluhand shows changed (0 = none).
function deviceChanged(deviceId: number) {
  if (deviceId === state.deviceId) return
  state.deviceId = deviceId
  let rackId = 0
  if (deviceId) {
    const api = reader(deviceId)
    if (/\bcan_have_chains\b/.test(api.info) && +api.get('can_have_chains')) {
      rackId = deviceId
    }
  }
  if (rackId === state.rackId) return
  state.rackId = rackId
  if (state.active) bind()
}

function setView(val: any) {
  const next = !!parseInt(val)
  if (next === state.active) {
    // Re-shown after a reconnect: push everything again.
    if (next) bind()
    return
  }
  state.active = next
  bind()
}

function setSel(val: any) {
  if (!state.selId) return
  const api = reader(state.selId)
  const min = parseFloat(api.get('min') as any) || 0
  const max = parseFloat(api.get('max') as any) || 1
  const norm = Math.max(0, Math.min(1, parseFloat(val) || 0))
  const raw = min + norm * (max - min)
  state.selPausedUntil = Date.now() + PAUSE_MS
  api.set('value', raw)
  osc('/rack/selStr', strValue(state.selId, raw))
}

function selDefault() {
  if (!state.selId) return
  const api = reader(state.selId)
  api.set('value', parseFloat(api.get('default_value') as any) || 0)
  state.selPausedUntil = 0
  sendSel(parseFloat(api.get('value') as any) || 0)
}

// `key` names the control both for echo suppression and on the wire
// ('vol', 'pan', 'send1'…).
function setParam(strip: Strip, key: string, paramId: number, val: any) {
  if (!paramId) return
  strip.pausedUntil[key] = Date.now() + PAUSE_MS
  const v = parseFloat(val) || 0
  reader(paramId).set('value', v)
  if (key === 'vol') osc(prefix(strip) + '/volStr', strValue(paramId, v))
}

function resetParam(strip: Strip, key: string, paramId: number) {
  if (!paramId) return
  const api = reader(paramId)
  const v = parseFloat(api.get('default_value') as any) || 0
  api.set('value', v)
  // The app moved nothing, so it needs the result.
  strip.pausedUntil[key] = 0
  osc(prefix(strip) + '/' + key, v)
  if (key === 'vol') osc(prefix(strip) + '/volStr', strValue(paramId, v))
}

function toggleMute(strip: Strip) {
  const api = reader(strip.chainId)
  api.set('mute', parseInt(api.get('mute') as any) ? 0 : 1)
}

let songApi: LiveAPI = null

// Like a track's solo: exclusive when Live's Exclusive Solo preference is on,
// which here means among this rack's chains, or among its return chains.
function toggleSolo(strip: Strip) {
  const next = parseInt(reader(strip.chainId).get('solo') as any) ? 0 : 1
  if (next) {
    if (!songApi) songApi = new LiveAPI(noFn, 'live_set')
    const exclusive = parseInt(songApi.get('exclusive_solo') as any) === 1
    if (exclusive) {
      const isReturn = strip.idx >= state.numRegular
      const from = isReturn ? state.numRegular : 0
      const to = isReturn ? state.numChains : state.numRegular
      for (let i = from; i < to; i++) {
        const other = state.strips[i]
        if (other !== strip) reader(other.chainId).set('solo', 0)
      }
    }
  }
  reader(strip.chainId).set('solo', next)
}

const SEND_RE = /^send(Default)?(\d+)$/

// /rack/<sub> and /rack/<N>/<sub>
function rackCmd(address: string, val: any) {
  const parts = address.split('/') // ['', 'rack', '3', 'vol']
  if (parts[2] === 'view') return setView(val)
  if (parts[2] === 'sel') return setSel(val)
  if (parts[2] === 'selDefault') return selDefault()
  const idx = parseInt(parts[2])
  if (isNaN(idx) || idx < 0 || idx >= state.numChains) return
  const strip = state.strips[idx]
  if (!apiValid(reader(strip.chainId))) return
  const sub = parts[3]
  const m = SEND_RE.exec(sub)
  if (m) {
    const key = 'send' + m[2]
    const id = strip.sendIds[parseInt(m[2]) - 1] || 0
    if (m[1]) resetParam(strip, key, id)
    else setParam(strip, key, id, val)
    return
  }
  switch (sub) {
    case 'vol':
      return setParam(strip, 'vol', strip.volId, val)
    case 'pan':
      return setParam(strip, 'pan', strip.panId, val)
    case 'volDefault':
      return resetParam(strip, 'vol', strip.volId)
    case 'panDefault':
      return resetParam(strip, 'pan', strip.panId)
    case 'toggleMute':
      return toggleMute(strip)
    case 'toggleSolo':
      return toggleSolo(strip)
  }
}

// The Live parameter id behind a Chains view address, for mapping it to a
// Knobbler slot: /rack/sel, /rack/<N>/vol, pan, sendK or mute (the chain's
// activator). 0 when the address names nothing mappable. Read from the rack
// itself, not the strips: by the time a Knobbler slot is tapped the app has
// left Bluhand, the Chains view has stopped observing, and the strips are
// parked. Bluhand still shows the rack, so rackId is still current.
function paramIdFor(address: string): number {
  if (!state.rackId) return 0
  const rack = reader(state.rackId)
  if (!apiValid(rack)) return 0
  const parts = String(address).split('/') // ['', 'rack', '3', 'vol']
  if (parts[2] === 'sel') {
    return /\bchain_selector\b/.test(rack.info)
      ? firstId(rack, 'chain_selector')
      : 0
  }
  const idx = parseInt(parts[2])
  // Same order as bind(): the chains, then the return chains.
  const chainIds = cleanArr(rack.get('chains')).concat(
    cleanArr(rack.get('return_chains')).slice(0, MAX_SENDS)
  )
  if (isNaN(idx) || idx < 0 || idx >= chainIds.length) return 0
  const mixerId = firstId(reader(chainIds[idx]), 'mixer_device')
  if (!mixerId) return 0
  const mixer = reader(mixerId)
  const sub = parts[3]
  if (sub === 'vol') return firstId(mixer, 'volume')
  if (sub === 'pan') return firstId(mixer, 'panning')
  if (sub === 'mute') return firstId(mixer, 'chain_activator')
  const m = SEND_RE.exec(sub)
  if (m && !m[1]) return cleanArr(mixer.get('sends'))[parseInt(m[2]) - 1] || 0
  return 0
}

function init(c: AppContext) {
  setOscSink(c.osc) // own utils instance -> shared batch buffer (see CLAUDE.md)
  ctx = c
}

log('reloaded k4-rackChains')

const routes: Route[] = [
  { prefix: '/rack/', parse: 'custom', fn: rackCmd, coalesce: true },
]

export { routes, init, deviceChanged, paramIdFor }
