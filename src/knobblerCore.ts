import {
  colorToString,
  debouncedTask,
  dequote,
  getVisibleTracksList,
  isDevicePath,
  isValidPath,
  structureKeys,
  loadSetting,
  setDictPrefix,
  logFactory,
  setOscSink,
  osc,
  saveSetting,
} from './utils'
import { apiId, apiValid, detach } from './liveApi'
import {
  controlFor,
  enumIndex,
  enumRaw,
  formatProp,
  PropControl,
  propRange,
  withItems,
} from './k4-controls'
import {
  DEFAULT_COLOR_FF,
  LEGACY_UI_SLOTS,
  MAX_NAME_LEN,
  MAX_PAGES,
  MAX_SLOTS,
  SLOTS_PER_PAGE,
  SLOTS_PER_ROW,
  TYPE_CHAIN,
  noFn,
  nullString,
  OUTLET_MSGS,
  OUTLET_PAGE,
  VIEW_TARGET_BASE,
} from './consts'

import {
  isNumericLabel,
  macroSteps,
  propToStep,
  propToValue,
  stepToProp,
  choiceProp,
  stepValue,
  valueString,
  valueToProp,
} from './deviceParam'

import config from './k4-config'
const log = logFactory(config)

// Orchestrator context (set in initAll) — per-instance persistence via ctx.settings.
let ctx: AppContext = null

// Pre-computed OSC address strings (indexed 1–MAX_SLOTS)
const ADDR_VAL: string[] = []
const ADDR_VALSTR: string[] = []
const ADDR_VALCOLOR: string[] = []
const ADDR_PARAM: string[] = []
const ADDR_PARAM_AUTO: string[] = []
const ADDR_DEVICE: string[] = []
const ADDR_TRACK: string[] = []
const ADDR_QUANT: string[] = []
const ADDR_QUANT_ITEMS: string[] = []
const ADDR_KIND: string[] = []
// Button-mode (Fader/Momentary/Toggle) addresses, CAPABILITY kBtn: the two real
// parameter values a mom/tog slot jumps between, and its current logical state.
const ADDR_ONVAL: string[] = []
const ADDR_OFFVAL: string[] = []
const ADDR_KON: string[] = []
for (let _i = 1; _i <= MAX_SLOTS; _i++) {
  ADDR_KIND[_i] = '/kind' + _i
  ADDR_VAL[_i] = '/val' + _i
  ADDR_VALSTR[_i] = '/valStr' + _i
  ADDR_VALCOLOR[_i] = '/val' + _i + 'color'
  ADDR_PARAM[_i] = '/param' + _i
  ADDR_PARAM_AUTO[_i] = '/param' + _i + 'auto'
  ADDR_DEVICE[_i] = '/device' + _i
  ADDR_TRACK[_i] = '/track' + _i
  ADDR_QUANT[_i] = '/quant' + _i
  ADDR_QUANT_ITEMS[_i] = '/quantItems' + _i
  ADDR_ONVAL[_i] = '/onval' + _i
  ADDR_OFFVAL[_i] = '/offval' + _i
  ADDR_KON[_i] = '/kon' + _i
}
// Module-level scratchpad for one-off lookups (reuse via .path is fastest)
// Initialized in initAll() to avoid "Live API is not initialized" at load time
let scratchApi: LiveAPI = null
// Set true by initAll() (gated by live.thisdevice). Bpatcher parameters
// can fire setMin/setMax/setPath before the API is ready — queue those.
let apiReady = false
let pendingCalls: Array<() => void> = []

// slot arrays
const paramObj: LiveAPI[] = []
const paramNameObj: LiveAPI[] = []
const automationStateObj: LiveAPI[] = []
// is_enabled can't be observed; `state` can and changes with it (Scale's Base
// greys out while Use Current Scale is on), so this re-sends the auto state.
const paramStateObj: LiveAPI[] = []
const deviceObj: LiveAPI[] = []
const trackObj: LiveAPI[] = []
const parentNameObj: LiveAPI[] = []
const parentColorObj: LiveAPI[] = []
const param: ParamType[] = []
const outMin: number[] = []
const outMax: number[] = []

// Button mode (CAPABILITY kBtn), per slot. A slot is a continuous fader unless
// slotMode is 'mom' (momentary: on while held) or 'tog' (toggle: tap flips).
// slotOnVal/slotOffVal are the two REAL parameter values it jumps between —
// undefined means "default to the parameter's max / min". These are slot
// properties (like outMin/outMax): they travel with a Layout move and persist
// with the set, and an emptied slot resets to a fader.
type SlotMode = 'fader' | 'mom' | 'tog'
const slotMode: SlotMode[] = []
const slotOnVal: number[] = []
const slotOffVal: number[] = []

// other vars
const allowMapping: boolean[] = []
const allowUpdateFromOsc: boolean[] = []

// XY pad pairs - stores left indices of active pairs
let xyPairs: number[] = []
const XY_PAIRS_KEY = 'xyPairs'

function isSlotInPair(slot: number): number | null {
  for (let i = 0; i < xyPairs.length; i++) {
    if (xyPairs[i] === slot || xyPairs[i] + 1 === slot) {
      return xyPairs[i]
    }
  }
  return null
}

function saveXYPairs() {
  ctx.settings.set(XY_PAIRS_KEY, xyPairs)
}

function loadXYPairs() {
  let val = ctx.settings.get(XY_PAIRS_KEY)
  // Carry forward from pre-[v8] sets: old xyPairs lived in the shared
  // [dict settingsDict] under "<port>_xyPairs". Migrate it once.
  // TODO(cleanup, after 2026-07-01 / v65): remove — see k4-settings legacy bridge.
  if (!(val && typeof val === 'object')) {
    const legacy = ctx.settings.legacyGet(XY_PAIRS_KEY)
    if (legacy && typeof legacy === 'object') {
      val = legacy
      ctx.settings.set(XY_PAIRS_KEY, legacy)
    }
  }
  //log('LOAD XY PAIRS val=' + JSON.stringify(val))
  if (val && typeof val === 'object') {
    xyPairs = (val as number[]).filter(function (n) {
      return typeof n === 'number' && !isNaN(n)
    })
  } else {
    xyPairs = []
  }
}

function sendXYPairs() {
  //log('SEND XY PAIRS', JSON.stringify(xyPairs))
  osc('/xyPairs', xyPairs)
}

// --- Slot persistence -------------------------------------------------------
//
// ctx.settings (---settingsDict) is the ONLY store for knobbler config: per
// slot path/min/max/customName (slot_<N>_<field>), plus the page names
// (kPages) and XY pairs (xyPairs). Everything is written there on mutation and
// read back by restoreSlot() on load/refresh.
function slotKey(slot: number, field: string): string {
  return 'slot_' + slot + '_' + field
}

function persistSlotPath(slot: number, path: string) {
  if (ctx) ctx.settings.set(slotKey(slot, 'path'), path || '')
}

// True once a slot field has ANY stored value. A cleared slot is stored as ''
// (clearSlotSettings), so this is how "never configured" differs from
// "deliberately emptied" — the distinction the legacy importers depend on.
function hasSetting(slot: number, field: string): boolean {
  const v = ctx.settings.get(slotKey(slot, field))
  return v !== null && v !== undefined
}

// Restore one slot from ctx.settings. Idempotent — safe to re-run on every
// refresh()/reconnect (matched values are no-ops).
function restoreSlot(slot: number) {
  if (!ctx) return

  const sPath = ctx.settings.get(slotKey(slot, 'path'))
  if (typeof sPath === 'string' && sPath.length) {
    if (!param[slot] || param[slot].path !== sPath) {
      setPath(slot, sPath)
    }
  }

  // min / max are stored as the 0–100 integers setMin/setMax take
  const sMin = ctx.settings.get(slotKey(slot, 'min'))
  if (typeof sMin === 'number' && outMin[slot] !== sMin / 100.0) {
    setMin(slot, sMin)
  }
  const sMax = ctx.settings.get(slotKey(slot, 'max'))
  if (typeof sMax === 'number' && outMax[slot] !== sMax / 100.0) {
    setMax(slot, sMax)
  }

  const sName = ctx.settings.get(slotKey(slot, 'customName'))
  if (sName === nullString) {
    // Saved by a bug (the legacy importer took the name field's "- - -"
    // default for a name); it would mask the parameter's own name.
    ctx.settings.set(slotKey(slot, 'customName'), '')
    if (param[slot] && param[slot].customName) clearCustomName(slot)
  } else if (typeof sName === 'string' && sName.length) {
    if (param[slot] && param[slot].customName !== sName) {
      setCustomName(slot, sName)
    }
  }

  // Button mode (kBtn). Stored on/off are real parameter values; absent means
  // "default to the param's max / min", resolved lazily in buttonVals().
  const sMode = ctx.settings.get(slotKey(slot, 'mode'))
  slotMode[slot] = sMode === 'mom' || sMode === 'tog' ? sMode : 'fader'
  const sOn = ctx.settings.get(slotKey(slot, 'onVal'))
  slotOnVal[slot] = typeof sOn === 'number' ? sOn : undefined
  const sOff = ctx.settings.get(slotKey(slot, 'offVal'))
  slotOffVal[slot] = typeof sOff === 'number' ? sOff : undefined
}

// --- Legacy importers (REMOVE after 2028-05-21) ----------------------------
//
// Before v61 (2026-05-21) slot config lived ONLY in the 32 knob-slot
// bpatchers' parameters (#N_path, #N_targetMin, #N_targetMax, #N_eparam).
// Those bpatchers stay in the device, hidden, purely so a set last saved before
// then still loads its mappings: Live restores their parameters on load, and
// their setPath/setMin/setMax/setCustomName messages land here.
//
// The device no longer WRITES them, so their values go stale the moment a
// fader moves or a slot is unmapped. That is why a value is imported only into
// a slot with NO stored setting at all, and why an imported (or overruled) path
// and name are then CLEARED in the bpatcher: saved, the set carries nothing
// for them to resurrect, and each importer goes inert after one save. Min/max
// can't be cleared that way — the bpatcher's only reset makes its numboxes
// output, which would loop back in here — but they need not be: once a slot's
// min/max setting exists, the importer is ignored for good.
//
// After 2028-05-21: delete the 32 bpatchers1..32 (and their 160 parameters)
// from both devices, this section, and the entry's setPath/setMin/setMax/
// setCustomName/clearCustomName handlers.
function whenReady(fn: () => void) {
  if (apiReady) fn()
  else pendingCalls.push(fn)
}

function importLegacyPath(slot: number, path: string) {
  whenReady(function () {
    if (slot < 1 || slot > LEGACY_UI_SLOTS || !path) return
    if (!hasSetting(slot, 'path') && isValidPath(path)) {
      initSlotIfNecessary(slot)
      setPath(slot, path) // persists to settings
    }
    legacyMsg(slot, ['path', ''])
  })
}

function importLegacyMin(slot: number, val: number) {
  whenReady(function () {
    if (slot < 1 || slot > LEGACY_UI_SLOTS) return
    if (!hasSetting(slot, 'min')) setMin(slot, val) // persists
  })
}

function importLegacyMax(slot: number, val: number) {
  whenReady(function () {
    if (slot < 1 || slot > LEGACY_UI_SLOTS) return
    if (!hasSetting(slot, 'max')) setMax(slot, val) // persists
  })
}

function importLegacyCustomName(slot: number, name: string) {
  whenReady(function () {
    // The bpatcher's name field DEFAULTS to the "- - -" placeholder, and Live
    // restores that on a fresh device: it is "no name", not a name to import.
    if (slot < 1 || slot > LEGACY_UI_SLOTS || !isCustomName(name)) return
    if (!hasSetting(slot, 'customName')) {
      initSlotIfNecessary(slot)
      setCustomName(slot, name) // persists
    }
    legacyMsg(slot, ['param', ''])
  })
}

// Clear a slot's persisted state (explicit user unmap, not the startup init()).
function clearSlotSettings(slot: number) {
  if (!ctx) return
  ctx.settings.set(slotKey(slot, 'path'), '')
  ctx.settings.set(slotKey(slot, 'customName'), '')
  ctx.settings.set(slotKey(slot, 'mode'), 'fader')
  ctx.settings.set(slotKey(slot, 'onVal'), '')
  ctx.settings.set(slotKey(slot, 'offVal'), '')
  slotMode[slot] = 'fader'
  slotOnVal[slot] = undefined
  slotOffVal[slot] = undefined
}

function xyJoin(leftIdx: number) {
  //log('xyJOIN', leftIdx)
  if (leftIdx < 1 || leftIdx >= MAX_SLOTS) {
    return
  }
  // A variations slot is a set of buttons, not an axis.
  if (isVariationsSlot(leftIdx) || isVariationsSlot(leftIdx + 1)) {
    return
  }
  // check no overlap with existing pairs
  if (isSlotInPair(leftIdx) !== null || isSlotInPair(leftIdx + 1) !== null) {
    return
  }
  xyPairs.push(leftIdx)
  //log('JOIN', leftIdx, leftIdx + 1)
  saveXYPairs()
  sendXYPairs()
}

function xySplit(leftIdx: number) {
  const idx = xyPairs.indexOf(leftIdx)
  if (idx === -1) {
    return
  }
  xyPairs.splice(idx, 1)
  saveXYPairs()
  sendXYPairs()
}

function unmap(slot: number) {
  //log(`UNMAP ${slot}`)
  // if slot is part of a pair, remove that pair
  const pairLeft = isSlotInPair(slot)
  if (pairLeft !== null) {
    xySplit(pairLeft)
  }
  init(slot)
  clearSlotSettings(slot) // explicit user unmap — drop persisted mapping
  refreshSlotUI(slot)
}

// OSC /mapN {path} — bind a Live API parameter path to slot N (CAPABILITY
// kPath): the scripting counterpart to the in-app map gesture, for external
// controllers. `path` is a canonical LOM path, e.g.
// "live_set tracks 0 devices 0 parameters 1" (a device path binds that rack's
// variations, like the in-app flow). setPath validates the path, binds +
// persists the mapping, and pushes the slot's name/color/value — so a client
// confirms by observing /paramN. An invalid or non-parameter path is a no-op.
// Pairs with /unmapN.
function mapPath(slot: number, path: string) {
  if (slot < 1 || slot > MAX_SLOTS) return
  setPath(slot, path == null ? '' : String(path))
}

// Swap (or move) the full mapping between two slots. Driven by the app's
// map-mode "swap source -> target" gesture (OSC /swapN [m]). If the target is
// unmapped this is a move (source ends up empty).
//
// We rebuild via setPath rather than swapping the parallel-array refs directly:
// each slot's observers close over their slot index (paramValueCallback(slot)),
// so moving the LiveAPI ref to the other index would drive the wrong slot's UI.
// Snapshot both slots' identifying state first, then re-map each from the
// other's path — setPath recreates observers with the correct closure.
type SlotSnapshot = {
  path: string
  min: number // 0–100 (as stored in settings / used by setMin)
  max: number
  customName: string
  // Button mode (kBtn) travels with the fader too; on/off are real values or
  // undefined (= default to the param's max/min).
  mode: SlotMode
  onVal: number | undefined
  offVal: number | undefined
}

function captureSlot(slot: number): SlotSnapshot {
  const p = param[slot]
  return {
    path: p && p.path ? p.path : '',
    min: outMin[slot] !== undefined ? Math.round(outMin[slot] * 100) : 0,
    max: outMax[slot] !== undefined ? Math.round(outMax[slot] * 100) : 100,
    customName: p && p.customName ? p.customName : '',
    mode: slotMode[slot] || 'fader',
    onVal: slotOnVal[slot],
    offVal: slotOffVal[slot],
  }
}

function applySnapshot(slot: number, snap: SlotSnapshot) {
  init(slot, !!snap.path)
  if (snap.path) {
    setPath(slot, snap.path)
    setMin(slot, snap.min)
    setMax(slot, snap.max)
    if (snap.customName) setCustomName(slot, snap.customName)
    applySlotMode(slot, snap.mode || 'fader', snap.onVal, snap.offVal)
    // setPath's sendNames ran with the OLD (destination) mode, so re-emit the
    // kind + button state now that applySlotMode has moved it in — otherwise a
    // stale /kind would overwrite the app's correct optimistic value.
    sendQuant(slot)
    sendButton(slot)
  } else {
    clearSlotSettings(slot)
    // The range travelled with the fader; an emptied slot starts full-range
    // rather than handing the old one to whatever is mapped here next.
    setMin(slot, 0)
    setMax(slot, 100)
    refreshSlotUI(slot)
  }
}

function swap(slotA: number, slotB: number) {
  if (!apiReady) {
    pendingCalls.push(function () {
      swap(slotA, slotB)
    })
    return
  }
  if (slotA === slotB) return
  if (slotA < 1 || slotA > MAX_SLOTS || slotB < 1 || slotB > MAX_SLOTS) return

  // Snapshot both before tearing down (each references the other).
  const snapA = captureSlot(slotA)
  const snapB = captureSlot(slotB)

  // A true swap (both slots mapped) keeps any XY pairs: a pair is a slot-INDEX
  // grouping, so swapping the params in those slots doesn't change which indices
  // are paired — mapping onto half a pad just shows the new param. But a MOVE
  // (one slot empty) leaves a paired slot half-empty, so split any pair either
  // slot belongs to.
  if (!snapA.path || !snapB.path) {
    const pairA = isSlotInPair(slotA)
    if (pairA !== null) xySplit(pairA)
    const pairB = isSlotInPair(slotB)
    if (pairB !== null) xySplit(pairB)
  }

  applySnapshot(slotA, snapB)
  applySnapshot(slotB, snapA)
}

// --- Pages -----------------------------------------------------------------
//
// The app shows the slots as named pages of SLOTS_PER_PAGE, page k owning slots
// k*16+1..k*16+16 (the Bluhand bank scheme). A page is nothing but a NAME, so
// slot index stays the identity of a fader and everything keyed on it —
// mappings, XY pairs, the app's value cache — is untouched. Moving a fader is a
// slot rewrite; reordering or deleting a page is the same rewrite in blocks.
// Rewrites re-point the slot's existing observers (reArmSlot), so none of this
// tears an observer down and leaks symbols.
const PAGES_KEY = 'kPages'
let pageNames: string[] = []

// Matches the app's default (knobbler-native lib/knobblerPages.ts).
function defaultPageName(idx: number): string {
  return 'Knobbler ' + (idx + 1)
}

function cleanPageName(name: any, idx: number): string {
  const s = name == null ? '' : String(name).trim()
  return s.length ? s.substring(0, MAX_NAME_LEN) : defaultPageName(idx)
}

function loadPages() {
  const val = ctx.settings.get(PAGES_KEY)
  if (val && typeof val === 'object' && (val as any).length > 0) {
    const arr = (val as any[]).slice(0, MAX_PAGES)
    pageNames = arr.map(function (n, i) {
      return cleanPageName(n, i)
    })
  } else {
    // Every set made before pages existed had exactly these two.
    pageNames = [defaultPageName(0), defaultPageName(1)]
  }
}

function savePages() {
  ctx.settings.set(PAGES_KEY, pageNames)
}

function sendPages() {
  osc('/kPages', pageNames)
  sendPageMenu()
}

// Slots anyone can address: every page's, and never fewer than the 32 an older
// app (or the device's own knob-slot UI) reaches.
function activeSlots(): number {
  return Math.max(LEGACY_UI_SLOTS, pageNames.length * SLOTS_PER_PAGE)
}

function sameSnapshot(a: SlotSnapshot, b: SlotSnapshot): boolean {
  return (
    a.path === b.path &&
    (!a.path ||
      (a.min === b.min &&
        a.max === b.max &&
        a.customName === b.customName &&
        a.mode === b.mode &&
        a.onVal === b.onVal &&
        a.offVal === b.offVal))
  )
}

// Rewrite slots[i] to hold snaps[i]. Snapshots must all be captured BEFORE the
// first rewrite (a move reads slots it also writes). A slot already holding its
// target is skipped, so a block move only re-points what actually changed.
function rewriteSlots(slots: number[], snaps: SlotSnapshot[]) {
  for (let i = 0; i < slots.length; i++) {
    if (sameSnapshot(captureSlot(slots[i]), snaps[i])) continue
    applySnapshot(slots[i], snaps[i])
  }
}

function setPairs(pairs: number[]) {
  xyPairs = pairs
  saveXYPairs()
  sendXYPairs()
}

function parseArgs(val: any): any[] | null {
  try {
    const arr = typeof val === 'string' ? JSON.parse(val) : val
    return arr && typeof arr === 'object' && arr.length != null ? arr : null
  } catch (e) {
    return null
  }
}

// A cell range [slot, slot+width) that exists and doesn't wrap onto the next row.
function validCells(slot: number, width: number): boolean {
  if (slot < 1 || slot + width - 1 > activeSlots()) return false
  return width === 1 || (slot - 1) % SLOTS_PER_ROW !== SLOTS_PER_ROW - 1
}

// /kMove '[from, to, width]' — the app's Layout-mode drop. width 1 moves a
// single fader, width 2 an XY pad (from = its left slot). Whatever sat at the
// destination goes to the cells the move vacated, so a pad dropped one cell
// over rotates its neighbour around it rather than overwriting it. A single
// can't land on half a pad, and a pad can't straddle another pad.
function moveCells(val: any) {
  if (!apiReady) {
    pendingCalls.push(function () {
      moveCells(val)
    })
    return
  }
  const args = parseArgs(val)
  if (!args) return
  const from = +args[0]
  const to = +args[1]
  const width = +args[2] === 2 ? 2 : 1
  if (from === to || !validCells(from, width) || !validCells(to, width)) return

  const toIsPad = width === 2 && xyPairs.indexOf(to) !== -1
  if (width === 2) {
    if (xyPairs.indexOf(from) === -1) return
    if (!toIsPad) {
      for (let s = to; s < to + 2; s++) {
        const pad = isSlotInPair(s)
        if (pad !== null && pad !== from) return
      }
    }
  } else if (isSlotInPair(from) !== null || isSlotInPair(to) !== null) {
    return
  }

  const src: number[] = []
  const dst: number[] = []
  for (let i = 0; i < width; i++) {
    src.push(from + i)
    dst.push(to + i)
  }
  const slots = dst.slice()
  const snaps = src.map(captureSlot)
  const vacated = src.filter(function (s) {
    return dst.indexOf(s) === -1
  })
  const displaced = dst.filter(function (s) {
    return src.indexOf(s) === -1
  })
  for (let i = 0; i < vacated.length; i++) {
    slots.push(vacated[i])
    snaps.push(captureSlot(displaced[i]))
  }

  // Pairs are positional: a pad moving onto plain cells takes its pair marker
  // with it; two pads swapping leave both markers where they are.
  if (width === 2 && !toIsPad) {
    setPairs(
      xyPairs
        .filter(function (p) {
          return p !== from
        })
        .concat([to])
    )
  }
  rewriteSlots(slots, snaps)
}

// Lay the pages out in a new order: order[k] is the OLD index of the page that
// becomes page k, so leaving an index out deletes that page (and unmaps its
// faders — the caller confirms). Slots past the new last page are cleared.
function rearrangePages(order: number[]) {
  const oldCount = pageNames.length
  const lastSlot = activeSlots()
  const slots: number[] = []
  const snaps: SlotSnapshot[] = []
  for (let k = 0; k < order.length; k++) {
    for (let j = 1; j <= SLOTS_PER_PAGE; j++) {
      slots.push(k * SLOTS_PER_PAGE + j)
      snaps.push(captureSlot(order[k] * SLOTS_PER_PAGE + j))
    }
  }
  const empty: SlotSnapshot = {
    path: '',
    min: 0,
    max: 100,
    customName: '',
    mode: 'fader',
    onVal: undefined,
    offVal: undefined,
  }
  for (let s = order.length * SLOTS_PER_PAGE + 1; s <= lastSlot; s++) {
    // Below LEGACY_UI_SLOTS a slot past the last page is still reachable by an
    // older app, so only a deleted page's own slots are cleared there.
    if (s <= LEGACY_UI_SLOTS && s > oldCount * SLOTS_PER_PAGE) continue
    slots.push(s)
    snaps.push(empty)
  }

  const pairs: number[] = []
  for (let i = 0; i < xyPairs.length; i++) {
    const page = Math.floor((xyPairs[i] - 1) / SLOTS_PER_PAGE)
    if (page >= oldCount) {
      pairs.push(xyPairs[i]) // a legacy slot outside every page: untouched
      continue
    }
    const k = order.indexOf(page)
    if (k !== -1) pairs.push(xyPairs[i] + (k - page) * SLOTS_PER_PAGE)
  }

  pageNames = order.map(function (i) {
    return pageNames[i]
  })
  savePages()
  sendPages()
  setPairs(pairs)
  rewriteSlots(slots, snaps)
  setUiPage(uiPage) // the page showing may have moved or gone
}

// /kPageOrder '[old indices…]' — reorder and/or delete pages in one op.
function setPageOrder(val: any) {
  if (!apiReady) {
    pendingCalls.push(function () {
      setPageOrder(val)
    })
    return
  }
  const args = parseArgs(val)
  if (!args || !args.length) return
  const order: number[] = []
  for (let i = 0; i < args.length; i++) {
    const idx = +args[i]
    if (!(idx >= 0 && idx < pageNames.length) || order.indexOf(idx) !== -1) {
      return
    }
    order.push(idx)
  }
  rearrangePages(order)
}

// /kPageAdd 'name' — append a page. Its slots are whatever already sits there:
// empty by construction past slot 32, and below it possibly mapped by an older
// app or the device's own UI, which is worth showing rather than clearing.
function addPage(name: any) {
  if (!apiReady) {
    pendingCalls.push(function () {
      addPage(name)
    })
    return
  }
  if (pageNames.length >= MAX_PAGES) return
  const idx = pageNames.length
  pageNames.push(cleanPageName(name, idx))
  savePages()
  sendPages()
  for (let j = 1; j <= SLOTS_PER_PAGE; j++) {
    refreshSlotUI(idx * SLOTS_PER_PAGE + j)
  }
  setUiPage(uiPage)
}

// /kPageRename '[idx, name]'
function renamePage(val: any) {
  if (!ctx) return
  const args = parseArgs(val)
  if (!args) return
  const idx = +args[0]
  if (!(idx >= 0 && idx < pageNames.length)) return
  pageNames[idx] = cleanPageName(args[1], idx)
  savePages()
  sendPages()
}

// --- Device UI: the Knobbler view ------------------------------------------
//
// The device's Knobbler tab shows ONE page at a time in 16 view bpatchers
// (knobView-bpatcher.maxpat, varnames view1..view16). A view has no slot of its
// own: it listens on "---<VIEW_TARGET_BASE + pos>-SLOT" (the patcher's one
// forwarder addresses targets by number, and the legacy importers keep 1..32)
// and reports edits with its POSITION
// (viewMin/viewMax/viewName/viewClearName/viewUnmap), and this module maps
// positions to slots through uiPage. Switching pages is just refreshViews().
// The page menu beside the tab is filled and selected through OUTLET_PAGE
// ("kmenu …" → the patcher's route).
let uiPage = 0

function sendMsg(slot: number, msg: MessageType) {
  const pos = slot - uiPage * SLOTS_PER_PAGE
  if (pos < 1 || pos > SLOTS_PER_PAGE) return
  outlet(OUTLET_MSGS, [VIEW_TARGET_BASE + pos, ...msg])
}

// To one of the hidden legacy importer bpatchers (see Legacy importers).
function legacyMsg(slot: number, msg: MessageType) {
  outlet(OUTLET_MSGS, [slot, ...msg])
}

function slotOfView(pos: number): number {
  return uiPage * SLOTS_PER_PAGE + pos
}

function sendViewRange(slot: number) {
  sendMsg(slot, [
    'range',
    outMin[slot] !== undefined ? Math.round(outMin[slot] * 100) : 0,
    outMax[slot] !== undefined ? Math.round(outMax[slot] * 100) : 100,
  ])
}

// Everything a view shows for one slot.
function sendView(slot: number) {
  initSlotIfNecessary(slot)
  sendMsg(slot, ['mapped', paramObj[slot] ? true : false])
  sendMsg(slot, ['param', paramNameOf(slot)])
  sendMsg(slot, ['device', deviceNameOf(slot)])
  sendMsg(slot, ['track', trackNameOf(slot)])
  sendMsg(slot, ['color', ...colorOf(slot)])
  sendViewRange(slot)
}

function refreshViews() {
  for (let pos = 1; pos <= SLOTS_PER_PAGE; pos++) {
    sendView(slotOfView(pos))
  }
}

function sendPageMenu() {
  outlet(OUTLET_PAGE, ['kmenu', 'clear'])
  for (let i = 0; i < pageNames.length; i++) {
    outlet(OUTLET_PAGE, ['kmenu', 'append', pageNames[i]])
  }
  outlet(OUTLET_PAGE, ['kmenu', 'set', uiPage])
}

// Show page `idx` (clamped) on the device. Doesn't tell the app — callers that
// start on the device do that themselves. Also offers the page to the
// automatable "Knobbler Page" parameter (1-based); the patcher applies it with
// `set` (so it records without echoing back here) only while Automate Page Chg
// is on, the same gate the Page tab uses. Automation playing back arrives as
// uiPage <idx> from that parameter.
function setUiPage(idx: number) {
  // The saved parameter can land before the page list has loaded; clamp to the
  // device maximum then, and refresh() clamps to the real count afterwards.
  const last = (pageNames.length || MAX_PAGES) - 1
  uiPage = Math.max(0, Math.min(last, Math.floor(+idx) || 0))
  outlet(OUTLET_PAGE, ['kmenu', 'set', uiPage])
  outlet(OUTLET_PAGE, ['kparam', uiPage + 1])
  refreshViews()
}

// /kShow <idx> — the app switched pages.
function showPage(val: any) {
  whenReady(function () {
    setUiPage(+val)
  })
}

// The device's page menu: switch, and have the app follow.
function uiPageSelect(idx: number) {
  whenReady(function () {
    setUiPage(idx)
    osc('/kShow', uiPage)
  })
}

// An older app names Knobbler pages knobbler1/knobbler2 in /page/.
function showLegacyPage(pageName: string) {
  if (pageName === 'knobbler1') showPage(0)
  else if (pageName === 'knobbler2') showPage(1)
}

// Edits from a view, by position on the page showing.
function viewMin(pos: number, val: number) {
  setMin(slotOfView(pos), val)
}
function viewMax(pos: number, val: number) {
  setMax(slotOfView(pos), val)
}
function viewName(pos: number, name: string) {
  setCustomName(slotOfView(pos), name)
}
function viewClearName(pos: number) {
  clearCustomName(slotOfView(pos))
}
function viewUnmap(pos: number) {
  unmap(slotOfView(pos))
}

// A Bluhand control slot (k4-controls) mapped onto a Knobbler slot: its path
// is "<device path> ctl <name>" (see Control slots).
function bkMapPath(slot: number, path: string) {
  if (!apiReady) return
  setPath(slot, path)
}

function bkMap(slot: number, id: number) {
  if (!apiReady) return
  scratchApi.id = id
  setPath(slot, scratchApi.unquotedpath)
}

// Resolve a mixer OSC path (e.g. "/mixer/3/vol", "/mixer/0/send1",
// "/mixer/vol") to a Live API parameter path and bind it to the given slot.
// Also takes VARIATIONS_SOURCE, which maps the focused rack's variations.
function mkMap(slot: number, mixerPath: string) {
  if (!apiReady) {
    pendingCalls.push(function () {
      mkMap(slot, mixerPath)
    })
    return
  }
  if (!mixerPath) return
  // The Bluhand Variations row: the rack Knobbler is focused on.
  if (mixerPath === VARIATIONS_SOURCE) {
    scratchApi.path = ctx.focus.devicePath()
    const rackPath = scratchApi.unquotedpath
    if (rackPath && isDevicePath(rackPath)) setPath(slot, rackPath)
    return
  }
  const parts = String(mixerPath).split('/') // ['', 'mixer', '3', 'vol'] or ['', 'mixer', 'vol']
  // Bluhand's Chains view: Chain Select and the shown rack's chain controls.
  if (parts[1] === 'rack') {
    const id = ctx.rackChains.paramIdFor(mixerPath)
    if (id) bkMap(slot, id)
    else log('mkMap: nothing mappable at ' + mixerPath)
    return
  }
  if (parts.length < 3 || parts[1] !== 'mixer') {
    log('mkMap: unrecognized path ' + mixerPath)
    return
  }
  let stripIdx: number = null
  let ctrl: string
  if (parts.length >= 4) {
    stripIdx = parseInt(parts[2])
    ctrl = parts[3]
  } else {
    ctrl = parts[2]
  }

  // Crossfader without a strip index = the master crossfader itself.
  // With a strip index = that track's crossfade_assign (A/B/off routing),
  // handled below in the per-track branch.
  if (ctrl === 'crossfader' && (stripIdx === null || isNaN(stripIdx))) {
    setPath(slot, 'live_set master_track mixer_device crossfader')
    return
  }
  if (ctrl === 'cue') {
    setPath(slot, 'live_set master_track mixer_device cue_volume')
    return
  }

  let trackPath: string = null
  // A rack chain unfolded in the mixer: its mute is chain_activator.
  let isChain = false
  if (stripIdx === null || isNaN(stripIdx)) {
    // Single-strip variant: resolve against Knobbler's current track (focus;
    // Live's selection when locked).
    scratchApi.path = ctx.focus.trackPath()
    trackPath = scratchApi.unquotedpath
  } else {
    const list = getVisibleTracksList()
    if (!list || list.length === 0) {
      log('mkMap: visibleTracks dict empty')
      return
    }
    if (stripIdx < 0 || stripIdx >= list.length) {
      log('mkMap: stripIdx ' + stripIdx + ' out of range')
      return
    }
    trackPath = list[stripIdx].path
    isChain = list[stripIdx].type === TYPE_CHAIN
  }
  if (!trackPath) return

  let paramPath: string
  if (ctrl === 'vol') {
    paramPath = trackPath + ' mixer_device volume'
  } else if (ctrl === 'pan') {
    paramPath = trackPath + ' mixer_device panning'
  } else if (ctrl === 'mute') {
    // mute is exposed as mixer_device.track_activator (inverted: activator=1
    // means unmuted) — bind as a normal parameter
    paramPath =
      trackPath +
      (isChain
        ? ' mixer_device chain_activator'
        : ' mixer_device track_activator')
  } else if (ctrl === 'crossfader') {
    // NOTE: crossfade_assign is an int property on mixer_device (0=A, 1=off,
    // 2=B), NOT a DeviceParameter — setPath can't bind it. Same situation as
    // Track.solo. Will need the property-binding code path to support this.
    log(
      'mkMap: crossfade_assign binding not yet supported (not a DeviceParameter)'
    )
    return
  } else if (ctrl.indexOf('send') === 0) {
    const sendNum = parseInt(ctrl.substring(4))
    if (isNaN(sendNum) || sendNum < 1) {
      log('mkMap: bad send spec ' + ctrl)
      return
    }
    paramPath = trackPath + ' mixer_device sends ' + (sendNum - 1)
  } else {
    log('mkMap: unsupported control ' + ctrl)
    return
  }
  setPath(slot, paramPath)
}

function initAll(c: AppContext) {
  setOscSink(c.osc)
  ctx = c
  if (!scratchApi) scratchApi = new LiveAPI(noFn, 'live_set')
  apiReady = true
  for (let i = 1; i <= MAX_SLOTS; i++) {
    initSlotIfNecessary(i)
  }
  // Replay calls that arrived before the API was ready
  const queued = pendingCalls
  pendingCalls = []
  for (let i = 0; i < queued.length; i++) {
    queued[i]()
  }
}

function initSlotIfNecessary(slot: number) {
  if (!param[slot]) {
    init(slot)
  }
}

// quiet: the slot is about to be re-pointed (applySnapshot), and its new value
// string follows at once — blanking it first would flash "- - -" in between.
function init(slot: number, quiet?: boolean) {
  if (!apiReady) {
    pendingCalls.push(function () {
      init(slot, quiet)
    })
    return
  }
  //log(`INIT ${slot}`)
  if (paramObj[slot]) {
    detach(paramObj[slot])
    if (!quiet) osc(ADDR_VALSTR[slot], nullString)
  }
  paramObj[slot] = null
  clearControl(slot)
  if (param[slot]) {
    param[slot].path = ''
    watchSlot(slot)
  }
  allowMapping[slot] = true
  allowUpdateFromOsc[slot] = true
  // Full range until setMin/setMax (or the stored settings) narrow it. Only
  // those two ever wrote the range, and slots 1-32 got it from their knob-slot
  // bpatcher's numboxes, so a slot past 32 had none: min and max both
  // undefined read as min == max, and sendVal then reported every change from
  // Live as 0 / "- - -".
  if (outMin[slot] === undefined) outMin[slot] = 0
  if (outMax[slot] === undefined) outMax[slot] = 1
  param[slot] = {
    val: 0,
    min: 0,
    max: 100,
    quant: 0,
    quantItems: [],
    allowParamValueUpdates: true,
  }
  parkMacros(slot)
  detach(paramNameObj[slot])
  detach(automationStateObj[slot])
  detach(paramStateObj[slot])
  detach(deviceObj[slot])
  detach(parentNameObj[slot])
  detach(parentColorObj[slot])
  detach(trackObj[slot])
  sendMsg(slot, ['mapped', false])
}

function setMin(slot: number, val: number) {
  //log(`SETMIN ${slot}: ${val}`)
  initSlotIfNecessary(slot)
  outMin[slot] = val / 100.0
  if (ctx) ctx.settings.set(slotKey(slot, 'min'), val)
  sendViewRange(slot)
  sendVal(slot)
}

function setMax(slot: number, val: number) {
  //log(`SETMAX ${slot}: ${val}`)
  initSlotIfNecessary(slot)
  outMax[slot] = val / 100.0
  if (ctx) ctx.settings.set(slotKey(slot, 'max'), val)
  sendViewRange(slot)
  sendVal(slot)
}

function clearCustomName(slot: number) {
  //log()
  param[slot].customName = null
  if (ctx) ctx.settings.set(slotKey(slot, 'customName'), '')
  sendParamName(slot)
}

// A real custom name — not empty, and not the "- - -" placeholder the device
// shows (and its name fields default to) for "none". Stored as a name, the
// placeholder would hide the mapped parameter's own name.
function isCustomName(name: any): boolean {
  return !!name && String(name) !== nullString
}

function setCustomName(slot: number, args: string) {
  //log(args)
  if (!param[slot]) {
    return
  }
  if (!isCustomName(args)) return clearCustomName(slot)
  if (ctx) ctx.settings.set(slotKey(slot, 'customName'), args)

  param[slot].customName = args
  sendParamName(slot)
}

function gotoTrackFor(slot: number) {
  if (!trackObj[slot]) {
    return
  }
  ctx.gotoTrack(apiId(trackObj[slot]).toString()) // shared nav: unfolds groups
}

function setDefault(slot: number) {
  //log('DEFAULT TOP ' + slot)
  if (!paramObj[slot] || isVariationsSlot(slot)) {
    return
  }
  if (!allowUpdateFromOsc[slot]) {
    return
  }
  if (isControlSlot(slot)) {
    const c = ctlDef[slot]
    if (c.default === undefined) return
    writeControl(
      slot,
      c.display === 'marker' ? c.default * ctlSampleLength[slot] : c.default
    )
    return
  }
  let defaultValue = paramObj[slot].get('default_value')
  if (typeof defaultValue !== 'object') {
    return
  }
  defaultValue = defaultValue[0]

  paramObj[slot].set('value', defaultValue)
}

function paramValueCallback(slot: number, iargs: IArguments) {
  if (!param[slot]) return
  //log(args, 'ALLOW_UPDATES=', param[slot].allowParamValueUpdates)
  if (param[slot].allowParamValueUpdates) {
    if (iargs[0] === 'value') {
      //log("PARAM_VAL", typeof(iargs[1]), iargs[1], "\n");
      param[slot].val = iargs[1]
      sendVal(slot)
    }
  }
}

function paramNameCallback(slot: number, iargs: IArguments) {
  if (!param[slot]) return
  if (iargs[0] === 'name') {
    param[slot].name = iargs[1]
    sendParamName(slot)
  }
}

function automationStateCallback(slot: number, iargs: IArguments) {
  if (iargs[0] === 'automation_state') {
    sendAutomationState(slot)
  }
}

function deviceNameCallback(slot: number, iargs: IArguments) {
  if (!param[slot]) return
  if (iargs[0] === 'name') {
    param[slot].deviceName = iargs[1]
    sendDeviceName(slot)
  }
}

function parentNameCallback(slot: number, iargs: IArguments) {
  if (iargs[0] === 'name') {
    param[slot].parentName = iargs[1]
    sendTrackName(slot)
  }
}

function parentColorCallback(slot: number, iargs: IArguments) {
  if (!param[slot]) return
  if (iargs[0] === 'color') {
    param[slot].trackColor = colorToString(iargs[1]) + 'FF'
    sendColor(slot)
  }
}

// --- Structure watchers ------------------------------------------------------
//
// A mapped parameter's device can be deleted, and its PATH can change (a track
// inserted above it, its device dragged along the chain). The path is what's
// persisted, so it must follow. Both can only happen when one of the LISTS
// along the path changes: for "live_set tracks 3 devices 2 chains 1 devices 0
// parameters 5" that's live_set.tracks, track 3's devices, device 2's chains,
// chain 1's devices and device 0's parameters. So each list on a mapped path is
// observed, and any change re-runs checkAllDevicesPresent once it settles.
//
// This replaced a 1s poll that read two LiveAPI paths per mapped slot every
// second whether anything changed or not — 512 reads/s with 16 full pages.
// Observers cost nothing until Live changes something.
//
// A list is watched once however many slots share it (refcounted by
// "<object path>|<list>"). Watchers are RE-POINTED and parked, never dropped:
// tearing an observer down leaks symbols (see CLAUDE.md, symbol interning).
type Watcher = { api: LiveAPI; refs: number }
const watchers: { [key: string]: Watcher } = {}
const parkedWatchers: LiveAPI[] = []
const slotWatchKeys: string[][] = []
const STRUCTURE_SETTLE_MS = 50
let structureTask: MaxTask = null

// Live calls back on every change (and once when the property is first set);
// a burst — a track insert moves many paths — settles into one check.
function onStructureChange() {
  if (!structureTask)
    structureTask = new Task(checkAllDevicesPresent) as MaxTask
  structureTask.cancel()
  structureTask.schedule(STRUCTURE_SETTLE_MS)
}

function acquireWatcher(key: string) {
  const w = watchers[key]
  if (w) {
    w.refs++
    return
  }
  const sep = key.lastIndexOf('|')
  const api = parkedWatchers.pop() || new LiveAPI(onStructureChange, '')
  api.property = ''
  api.path = key.substring(0, sep)
  if (apiValid(api)) api.property = key.substring(sep + 1)
  watchers[key] = { api: api, refs: 1 }
}

function releaseWatcher(key: string) {
  const w = watchers[key]
  if (!w || --w.refs > 0) return
  detach(w.api)
  parkedWatchers.push(w.api)
  delete watchers[key]
}

// Watch the lists along this slot's current path (and stop watching any its
// old path had that the new one doesn't).
function watchSlot(slot: number) {
  const next =
    param[slot] && param[slot].path ? structureKeys(param[slot].path) : []
  const prev = slotWatchKeys[slot] || []
  next.forEach(function (k) {
    acquireWatcher(k)
  })
  prev.forEach(function (k) {
    releaseWatcher(k)
  })
  slotWatchKeys[slot] = next
}

function checkAllDevicesPresent() {
  for (let slot = 1; slot <= MAX_SLOTS; slot++) {
    if (paramObj[slot]) {
      checkDevicePresent(slot)
    }
  }
}

function checkDevicePresent(slot: number) {
  //log('CHECK_DEVICE_PRESENT ' + slot)
  if (!param[slot]) return
  if (deviceObj[slot] && !deviceObj[slot].unquotedpath) {
    //log(`slot=${slot} DEVICE DELETED`)
    init(slot)
    return
  }

  // A control slot's path is its device's plus the control name.
  if (isControlSlot(slot)) {
    const parts = controlPathParts(param[slot].path)
    const now = deviceObj[slot] && deviceObj[slot].unquotedpath
    if (parts && now && now !== parts[0]) {
      setPath(slot, controlPath(now, parts[1]))
    }
    return
  }

  // check if path has changed (e.g. inserting a track above this one)
  if (paramObj[slot] && paramObj[slot].unquotedpath !== param[slot].path) {
    //log(
    //  `UPDATE PATH slot=${slot} new=${paramObj[slot].unquotedpath} old=${param[slot].path}`
    //)
    setPath(slot, paramObj[slot].unquotedpath)
  }
}

// An "id N" reference (or ["id", N]) -> N; a positional path string -> 0. The
// .path setter REJECTS "id N" (only the constructor accepts it), so targets that
// come from get('canonical_parent') must be re-pointed by .id, not .path.
function idFromRef(ref: any): number {
  const s = (Array.isArray(ref) ? ref.join(' ') : String(ref)).trim()
  const m = s.match(/^id\s+(\d+)$/)
  if (m) return parseInt(m[1])
  if (/^\d+$/.test(s)) return parseInt(s)
  return 0
}

// Re-point (or lazily create) a per-slot observer instead of dropping the old one
// and making a new one on every (re)map. Reuse is free; dropping an armed LiveAPI
// for GC leaks ~6 symbols and can fire its callback mid-finalization (see
// CLAUDE.md / the cue-point note). property '' unsubscribes before moving target.
// Targets may be a positional path string (paramPath, matches[0]) or an id ref
// (canonical_parent); re-point the latter by .id since .path rejects "id N".
function reArmSlot(api: LiveAPI, cb: any, target: any, prop: string): LiveAPI {
  if (!api) api = new LiveAPI(cb, '')
  const id = idFromRef(target)
  api.property = ''
  if (id) api.id = id
  else api.path = target
  if (prop) api.property = prop
  return api
}

// --- Variation slots ---------------------------------------------------------
//
// A slot can hold a rack's macro VARIATIONS instead of a parameter: the app
// shows them as one button per variation and a tap recalls it. Its stored path
// is the rack's own path ("... devices N"), which is what makes it a variations
// slot, so persistence, moves, swaps and the structure watchers carry it like
// any other path. Mapped from the app's Bluhand Variations row (/mkMap with
// VARIATIONS_SOURCE): the rack Knobbler is focused on.
//
// It still reports through the parameter addresses: /quantN is the variation
// count, /quantItemsN the button labels, /valN the selected one (as MultiButton
// encodes an index) and /valStrN its label. /kindN 'var' tells the app it is
// variations, which also renders 1 or 2 of them, or none.
//
// "Modified" (the label gets a '*'): Live keeps the last recalled variation
// selected however far the macros have since moved, and the API has no way to
// read a variation's stored values. So the macros are snapshotted when a
// variation is recalled, and any macro that later differs marks it modified. A
// recall made in Live is caught as selected_variation_index changing.
const VARIATIONS_SOURCE = '/blu/variations'
const MAX_MACROS = 16
const VARIATION_SETTLE_MS = 50
const macroObj: LiveAPI[][] = []
const macroSnap: number[][] = []
const varSelected: number[] = []
const varModified: boolean[] = []
const varResnap: boolean[] = []
const varTask: MaxTask[] = []

function isVariationsSlot(slot: number): boolean {
  return !!(param[slot] && param[slot].isVariations)
}

function macroValues(slot: number): number[] {
  return (macroObj[slot] || []).map(function (api) {
    return api && api.property ? parseFloat(api.get('value')) : 0
  })
}

// Stop observing a slot's macros (the observers are parked, not dropped).
function parkMacros(slot: number) {
  const objs = macroObj[slot] || []
  for (let i = 0; i < objs.length; i++) {
    if (objs[i]) objs[i].property = ''
  }
  macroSnap[slot] = []
}

// Bind `slot` to the rack at `path`. False if it isn't a rack.
function bindVariations(slot: number, path: string): boolean {
  scratchApi.path = path
  if (!apiValid(scratchApi) || !+scratchApi.get('can_have_chains')) {
    log(`Not a rack for slot ${slot}: ${path}`)
    return false
  }
  const pairLeft = isSlotInPair(slot)
  if (pairLeft !== null) xySplit(pairLeft)

  // Arming the observer fires it at once, before paramObj[slot] is the rack:
  // isVariations is only set below, so slotObjCallback ignores that call.
  const rack = reArmSlot(
    paramObj[slot],
    (iargs: IArguments) => slotObjCallback(slot, iargs),
    path,
    'variation_count'
  )
  paramObj[slot] = rack
  // A parameter's name and automation observers have nothing to watch here.
  if (paramNameObj[slot]) paramNameObj[slot].property = ''
  if (automationStateObj[slot]) automationStateObj[slot].property = ''
  if (paramStateObj[slot]) paramStateObj[slot].property = ''

  param[slot].isVariations = true
  param[slot].id = apiId(rack)
  param[slot].path = rack.unquotedpath
  param[slot].name = 'Variations'
  param[slot].min = 0
  param[slot].max = 1

  // The macros (parameters 1..16; 0 is the rack's on/off), watched for edits.
  const ids = rack.get('parameters') as unknown as any[]
  const nMacros = Math.max(
    0,
    Math.min(MAX_MACROS, Math.floor((ids ? ids.length : 0) / 2) - 1)
  )
  if (!macroObj[slot]) macroObj[slot] = []
  for (let i = 0; i < MAX_MACROS; i++) {
    if (i < nMacros) {
      macroObj[slot][i] = reArmSlot(
        macroObj[slot][i],
        (iargs: IArguments) => {
          if (iargs[0] === 'value') settleVariations(slot)
        },
        param[slot].path + ' parameters ' + (i + 1),
        'value'
      )
    } else if (macroObj[slot][i]) {
      macroObj[slot][i].property = ''
    }
  }

  // Whatever the macros hold now is the baseline: a set can't tell us whether
  // they had moved before it was loaded or the slot was mapped.
  varSelected[slot] = +rack.get('selected_variation_index')
  macroSnap[slot] = macroValues(slot)
  varModified[slot] = false
  varResnap[slot] = false
  readVariations(slot)

  deviceObj[slot] = reArmSlot(
    deviceObj[slot],
    (iargs: IArguments) => deviceNameCallback(slot, iargs),
    param[slot].path,
    'name'
  )
  param[slot].deviceName = deviceObj[slot].get('name')
  return true
}

// Count, selection and labels from the rack into param[slot].
function readVariations(slot: number) {
  const rack = paramObj[slot]
  const count = +rack.get('variation_count') || 0
  const sel = varSelected[slot]
  const items: string[] = []
  for (let i = 0; i < count; i++) {
    items.push(i + 1 + (i === sel && varModified[slot] ? '*' : ''))
  }
  param[slot].quant = count
  param[slot].quantItems = items
}

function sendVariations(slot: number) {
  readVariations(slot)
  sendQuant(slot)
  sendVal(slot)
}

// Stored or deleted in Live: the count changed, and the selection may have.
function onVariationsChanged(slot: number) {
  if (!isVariationsSlot(slot)) return
  settleVariations(slot)
  sendVariations(slot)
}

// Macro values arrive one parameter at a time (a recall moves them all), so
// decide once they settle: a new selection means a recall happened, which
// makes the current values the new baseline; otherwise compare with it.
function settleVariations(slot: number) {
  if (!varTask[slot]) {
    varTask[slot] = new Task(function () {
      if (!isVariationsSlot(slot)) return
      const sel = +paramObj[slot].get('selected_variation_index')
      const selChanged = sel !== varSelected[slot]
      let modified = false
      if (varResnap[slot] || selChanged) {
        varSelected[slot] = sel
        macroSnap[slot] = macroValues(slot)
        varResnap[slot] = false
      } else {
        const now = macroValues(slot)
        const snap = macroSnap[slot] || []
        for (let i = 0; i < now.length; i++) {
          if (Math.abs(now[i] - (snap[i] || 0)) > 1e-6) modified = true
        }
      }
      if (modified !== varModified[slot] || selChanged) {
        varModified[slot] = modified
        sendVariations(slot)
      }
    }) as MaxTask
  }
  varTask[slot].cancel()
  varTask[slot].schedule(VARIATION_SETTLE_MS)
}

// A tap in the app: recall that variation.
function recallVariation(slot: number, prop: number) {
  const count = param[slot].quant
  if (!count) return
  const idx = Math.max(0, Math.min(count - 1, Math.floor(prop * (count - 1))))
  paramObj[slot].set('selected_variation_index', idx)
  paramObj[slot].call('recall_selected_variation')
  varSelected[slot] = idx
  varModified[slot] = false
  varResnap[slot] = true
  sendVariations(slot)
  settleVariations(slot)
}

// The selected variation as /valN: MultiButton's index encoding (its
// idxToProp), or -1 with nothing selected so no button lights.
function variationProp(slot: number): number {
  const count = param[slot].quant
  const sel = varSelected[slot]
  if (sel < 0 || sel >= count) return -1
  return count > 1 ? Math.min(1, (sel + 0.01) / (count - 1)) : 0
}

// --- Control slots ----------------------------------------------------------
//
// A slot can hold a device CONTROL that isn't a parameter (k4-controls: a
// property of the device or its sample, e.g. Simpler's Start or Warp Mode),
// mapped from a Bluhand slot showing it. Its stored path is the device's path
// plus " ctl <name>", so persistence, moves, swaps and the structure watchers
// carry it like any other path, as for a variations slot. It reports through
// the parameter addresses: an enum works in index space (min 0, max n-1, its
// labels as quantItems), a range in the property's own units.
const CTL_TOKEN = ' ctl '
const ctlDef: PropControl[] = []
const ctlSampleLength: number[] = []
const ctlSampleId: number[] = []
const ctlSampleObj: LiveAPI[] = []

function isControlSlot(slot: number): boolean {
  return !!ctlDef[slot]
}

// "<device path> ctl <name>" -> [device path, name], or null.
function controlPathParts(path: string): string[] {
  const m = /^(.* devices \d+) ctl (.+)$/.exec(path || '')
  return m ? [m[1], m[2]] : null
}

function controlPath(devicePath: string, name: string): string {
  return devicePath + CTL_TOKEN + name
}

// The slot's value as Knobbler works in it: an enum's index, else the raw
// property value.
function readControl(slot: number): number {
  const c = ctlDef[slot]
  const raw = parseFloat(String(paramObj[slot].get(c.prop)))
  if (isNaN(raw)) return 0
  return c.items ? Math.max(0, enumIndex(c, raw)) : raw
}

function writeControl(slot: number, v: number) {
  const c = ctlDef[slot]
  if (c.items) {
    const k = Math.max(0, Math.min(c.items.length - 1, Math.round(v)))
    paramObj[slot].set(c.prop, enumRaw(c, k))
  } else {
    paramObj[slot].set(c.prop, c.int ? Math.round(v) : v)
  }
}

function controlString(slot: number, v: number): string {
  const c = ctlDef[slot]
  if (c.items) return c.items[Math.round(v)] || nullString
  if (c.display === 'gain') {
    return dequote(String(paramObj[slot].call('gain_display_string')))
  }
  return formatProp(c, v, ctlSampleLength[slot])
}

// Display text for a value of any kind of slot.
function slotValueString(slot: number, v: number): string {
  return isControlSlot(slot)
    ? controlString(slot, v)
    : valueString(paramObj[slot], v)
}

// What every slot's value observer calls: the property it fires for says
// which kind of slot it is serving, so one callback survives re-pointing the
// observer between a parameter, a rack and a control.
function slotObjCallback(slot: number, iargs: IArguments) {
  if (isControlSlot(slot)) {
    if (iargs[0] !== ctlDef[slot].prop) return
    if (param[slot] && param[slot].allowParamValueUpdates) {
      param[slot].val = readControl(slot)
      sendVal(slot)
    }
    return
  }
  if (isVariationsSlot(slot)) {
    if (iargs[0] === 'variation_count') onVariationsChanged(slot)
    return
  }
  paramValueCallback(slot, iargs)
}

// Bind `slot` to a control of the device at `devicePath`. False if the device
// has no such writable control (or, for a sample control, no sample).
function bindControl(slot: number, devicePath: string, name: string): boolean {
  scratchApi.path = devicePath
  if (!apiValid(scratchApi)) return false
  const c = controlFor(String(scratchApi.get('class_name')), name)
  if (!c || c.kind !== 'prop' || c.readOnly) {
    log(`No control "${name}" for slot ${slot}: ${devicePath}`)
    return false
  }
  const objPath = c.on === 'sample' ? devicePath + ' sample' : devicePath
  scratchApi.path = objPath
  if (!apiValid(scratchApi)) return false
  const sampleId = c.on === 'sample' ? apiId(scratchApi) : 0

  const obj = reArmSlot(
    paramObj[slot],
    (iargs: IArguments) => slotObjCallback(slot, iargs),
    objPath,
    ''
  )
  paramObj[slot] = obj
  param[slot].isVariations = false
  parkMacros(slot)
  const ci = withItems(c, obj)
  ctlDef[slot] = ci
  ctlSampleId[slot] = sampleId
  ctlSampleLength[slot] =
    c.on === 'sample' ? parseFloat(String(obj.get('length'))) || 0 : 0
  if (paramNameObj[slot]) paramNameObj[slot].property = ''
  if (automationStateObj[slot]) automationStateObj[slot].property = ''
  if (paramStateObj[slot]) paramStateObj[slot].property = ''

  const range = ci.items
    ? [0, ci.items.length - 1]
    : propRange(ci, ctlSampleLength[slot])
  param[slot].id = apiId(obj)
  param[slot].path = controlPath(devicePath, name)
  param[slot].name = name
  param[slot].min = range[0]
  param[slot].max = range[1]
  param[slot].quantItems = ci.items ? ci.items.slice() : []
  param[slot].quant = param[slot].quantItems.length
  param[slot].maybeSteps = false
  param[slot].steps = null
  param[slot].val = readControl(slot)
  obj.property = c.prop

  deviceObj[slot] = reArmSlot(
    deviceObj[slot],
    (iargs: IArguments) => deviceNameCallback(slot, iargs),
    devicePath,
    'name'
  )
  param[slot].deviceName = deviceObj[slot].get('name')

  // A sample control follows the device to a newly loaded sample.
  ctlSampleObj[slot] = reArmSlot(
    ctlSampleObj[slot],
    (iargs: IArguments) => {
      if (iargs[0] !== 'sample' || !isControlSlot(slot)) return
      scratchApi.path = deviceObj[slot].unquotedpath + ' sample'
      if (apiId(scratchApi) !== ctlSampleId[slot])
        setPath(slot, param[slot].path)
    },
    devicePath,
    c.on === 'sample' ? 'sample' : ''
  )
  return true
}

// Leave control mode (the slot is becoming something else, or emptied).
function clearControl(slot: number) {
  ctlDef[slot] = null
  if (ctlSampleObj[slot]) ctlSampleObj[slot].property = ''
}

function setPath(slot: number, paramPath: string) {
  //log(`SETPATH ${slot}: ${paramPath}`)
  if (!apiReady) {
    pendingCalls.push(function () {
      setPath(slot, paramPath)
    })
    return
  }
  initSlotIfNecessary(slot)
  //log(paramPath)
  if (!isValidPath(paramPath)) {
    //log(`skipping ${slot}: ${paramPath}`)
    return
  }
  const ctl = controlPathParts(paramPath)
  if (ctl) {
    if (!bindControl(slot, ctl[0], ctl[1])) return
  } else {
    clearControl(slot)
    if (isDevicePath(paramPath)) {
      if (!bindVariations(slot, paramPath)) return
    } else if (!bindParam(slot, paramPath)) {
      return
    }
  }

  const devicePath = deviceObj[slot].unquotedpath
  const parentId = deviceObj[slot].get('canonical_parent')

  // parent name
  parentNameObj[slot] = reArmSlot(
    parentNameObj[slot],
    (iargs: IArguments) => parentNameCallback(slot, iargs),
    parentId,
    'name'
  )
  param[slot].parentName = parentNameObj[slot].get('name')

  // parent color
  parentColorObj[slot] = reArmSlot(
    parentColorObj[slot],
    (iargs: IArguments) => parentColorCallback(slot, iargs),
    parentId,
    'color'
  )
  param[slot].trackColor =
    colorToString(parentColorObj[slot].get('color')) + 'FF'

  // Try to get the track name
  const matches =
    devicePath.match(/^live_set tracks \d+/) ||
    devicePath.match(/^live_set return_tracks \d+/) ||
    devicePath.match(/^live_set master_track/)

  if (matches) {
    // NOT an observer — a plain handle so gotoTrackFor(slot) can resolve the
    // owning track. (It used to be armed with a trackNameCallback and an empty
    // property, so the callback could never fire; the strip's track label comes
    // from parentNameObj.)
    trackObj[slot] = reArmSlot(trackObj[slot], noFn, matches[0], '')
  }

  //log("PARAM DATA", JSON.stringify(param), "\n");
  watchSlot(slot)
  sendMsg(slot, ['mapped', true])
  persistSlotPath(slot, param[slot].path) // ctx.settings (migration target)

  // Defer outputting the new param val because the controller
  // will not process it since it was just sending other vals
  // that triggered the mapping.
  const sendValTask = new Task(function () {
    sendVal(slot)
  })
  debouncedTask('sendVal', slot, sendValTask, 333)
  sendNames(slot)
}

// Bind `slot` to the parameter at `paramPath`. False if it doesn't resolve.
function bindParam(slot: number, paramPath: string): boolean {
  // Re-point (or create) the param value observer, then validate the resolved id.
  const pv = reArmSlot(
    paramObj[slot],
    (iargs: IArguments) => slotObjCallback(slot, iargs),
    paramPath,
    ''
  )
  if (!apiValid(pv)) {
    log(`Invalid path for slot ${slot}: ${paramPath}`)
    return false
  }
  pv.property = 'value'
  paramObj[slot] = pv
  // Was this slot a rack's variations? Its macros aren't watched any more.
  param[slot].isVariations = false
  parkMacros(slot)

  paramNameObj[slot] = reArmSlot(
    paramNameObj[slot],
    (iargs: IArguments) => paramNameCallback(slot, iargs),
    paramPath,
    'name'
  )

  automationStateObj[slot] = reArmSlot(
    automationStateObj[slot],
    (iargs: IArguments) => automationStateCallback(slot, iargs),
    paramPath,
    'automation_state'
  )
  paramStateObj[slot] = reArmSlot(
    paramStateObj[slot],
    (iargs: IArguments) => {
      if (iargs[0] === 'state') sendAutomationState(slot)
    },
    paramPath,
    'state'
  )

  param[slot].id = apiId(paramObj[slot])
  param[slot].path = paramObj[slot].unquotedpath
  param[slot].val = parseFloat(paramObj[slot].get('value'))
  param[slot].min = parseFloat(paramObj[slot].get('min')) || 0
  param[slot].max = parseFloat(paramObj[slot].get('max')) || 1
  param[slot].name = paramObj[slot].get('name')[0]
  const isQuantized = parseInt(paramObj[slot].get('is_quantized')) > 0
  param[slot].quantItems = isQuantized
    ? (paramObj[slot].get('value_items') as unknown as string[])
    : []
  param[slot].quant = param[slot].quantItems.length
  param[slot].maybeSteps =
    !isQuantized && param[slot].min === 0 && param[slot].max === 127
  param[slot].steps = null
  probeSteps(slot)

  deviceObj[slot] = reArmSlot(
    deviceObj[slot],
    (iargs: IArguments) => deviceNameCallback(slot, iargs),
    paramObj[slot] && paramObj[slot].get('canonical_parent'),
    '' // property set conditionally below
  )

  // Only get the device name if it has the name property
  if (deviceObj[slot].info.match(/property name str/)) {
    deviceObj[slot].property = 'name'
    param[slot].deviceName = deviceObj[slot].get('name')
  } else if (param[slot].path.match(/mixer_device/)) {
    param[slot].deviceName = 'Mixer'
  }
  return true
}

// A Live 13 rack macro that reads its target's value text ("Low Pass", "High
// Pass", …, or "Off"/"On" shown as a button) is a quantized slot with those
// items; its value travels in MultiButton's index encoding (sendVal / val).
// The min/max sub-range doesn't apply to it, as it doesn't to a button.
// Probed at bind, and again when the text sendVal reads isn't the step it
// should be: a remap in Live shows on the macro's next value change.
function probeSteps(slot: number, force = false) {
  const p = param[slot]
  // Only a macro-shaped parameter can have steps. Anything else keeps the
  // value list it was bound with: clearing it here turned every quantized
  // parameter (Delay's Freeze, a filter type) into a fader on Knobbler.
  if (!p.maybeSteps) {
    p.steps = null
    return
  }
  const steps = p.maybeSteps
    ? macroSteps(
        p.id,
        (v) => dequote(String(valueString(paramObj[slot], v))),
        p.min,
        p.max,
        force
      )
    : null
  p.steps = steps
  p.quantItems = steps ? steps.items : []
  p.quant = p.quantItems.length
}

function refresh() {
  //log('IN REFRESH')
  if (!apiReady) {
    pendingCalls.push(function () {
      refresh()
    })
    return
  }
  loadPages()
  sendPages()
  loadXYPairs()
  sendXYPairs()
  for (let i = 1; i <= activeSlots(); i++) {
    restoreSlot(i)
    refreshSlotUI(i)
  }
  setUiPage(uiPage)
}

function refreshSlotUI(slot: number) {
  sendNames(slot)
  sendVal(slot)
}

function sendNames(slot: number) {
  //log(param.name, param.deviceName, param.trackName)
  sendParamName(slot)
  sendAutomationState(slot)
  sendDeviceName(slot)
  sendTrackName(slot)
  sendColor(slot)
  sendQuant(slot)
  sendButton(slot)
}

// The kind the app renders a slot as: variations buttons, a mom/tog button, or
// a plain fader. Variations are a rack (not a normal param) and win over button
// mode. The returned string is also what rides ADDR_KIND.
function slotKindStr(slot: number): string {
  if (isVariationsSlot(slot)) return 'var'
  const m = slotMode[slot]
  return m === 'mom' || m === 'tog' ? m : ''
}

function sendQuant(slot: number) {
  initSlotIfNecessary(slot)
  osc(ADDR_KIND[slot], slotKindStr(slot))
  osc(ADDR_QUANT[slot], param[slot].quant)
  // Always an array — the app decodes the payload the same way either way.
  // (The empty case used to ship the literal STRING '[]'.) A parameter with 2
  // values is a toggle in the app; a rack's variations are buttons at any count.
  osc(
    ADDR_QUANT_ITEMS[slot],
    isVariationsSlot(slot) || param[slot].quant > 2
      ? param[slot].quantItems
      : []
  )
}

// The two real values a mom/tog slot jumps between, resolving an unset on/off
// to the parameter's max / min (CAPABILITY kBtn). Safe to call for any slot.
function buttonVals(slot: number): { on: number; off: number } {
  const p = param[slot]
  const pMax = p && p.max !== undefined ? p.max : 1
  const pMin = p && p.min !== undefined ? p.min : 0
  return {
    on: slotOnVal[slot] !== undefined ? slotOnVal[slot] : pMax,
    off: slotOffVal[slot] !== undefined ? slotOffVal[slot] : pMin,
  }
}

// The on/off values (so the app's edit dialog can prefill) and the slot's
// current logical state (1 = nearer on, for the button highlight).
function sendButton(slot: number) {
  const { on, off } = buttonVals(slot)
  osc(ADDR_ONVAL[slot], on)
  osc(ADDR_OFFVAL[slot], off)
  osc(ADDR_KON[slot], buttonIsOn(slot, on, off) ? 1 : 0)
}

// Whether the current value sits on the "on" side of the on/off midpoint. Used
// both for the highlight and to decide which way a toggle flips.
function buttonIsOn(slot: number, on: number, off: number): boolean {
  const v = param[slot] && param[slot].val !== undefined ? param[slot].val : off
  return Math.abs(v - on) <= Math.abs(v - off)
}

// Display strings for a slot, shared by the OSC senders and the device view.
function paramNameOf(slot: number): string {
  return dequote(
    (
      (param[slot] && (param[slot].customName || param[slot].name)) ||
      nullString
    ).toString()
  )
}

function deviceNameOf(slot: number): string {
  return param[slot].deviceName
    ? dequote(param[slot].deviceName.toString())
    : nullString
}

function trackNameOf(slot: number): string {
  return param[slot].parentName
    ? dequote(param[slot].parentName.toString())
    : nullString
}

function trackColorOf(slot: number): string {
  return param[slot].trackColor
    ? dequote(param[slot].trackColor.toString())
    : DEFAULT_COLOR_FF
}

// The view's color bar as 0–1 RGBA; an unmapped slot is black.
function colorOf(slot: number): number[] {
  let c = trackColorOf(slot)
  if (c === DEFAULT_COLOR_FF) c = '000000FF'
  return [0, 2, 4, 6].map(function (i) {
    return parseInt(c.substring(i, i + 2), 16) / 255.0 || 0
  })
}

function sendParamName(slot: number) {
  //log(`SEND PARAM NAME ${slot}`)
  initSlotIfNecessary(slot)
  const paramName = paramNameOf(slot)
  sendMsg(slot, ['param', paramName])
  //log('SEND PARAM NAME ' + slot + '=' + paramName)
  osc(ADDR_PARAM[slot], paramName)
}

function sendAutomationState(slot: number) {
  initSlotIfNecessary(slot)
  const automationState =
    isVariationsSlot(slot) || isControlSlot(slot)
      ? 0
      : parseInt(
          (paramObj &&
            paramObj[slot] &&
            paramObj[slot].get('automation_state')) ||
            0
        )
  // bit 2 (value 4): the parameter is disabled, as on Bluhand's /bparamNauto
  const disabled =
    !isVariationsSlot(slot) &&
    !isControlSlot(slot) &&
    !!paramObj[slot] &&
    parseInt(paramObj[slot].get('is_enabled') as any) === 0
  //log('PAYLOAD ' + ADDR_PARAM_AUTO[slot] + ' ' + automationState)
  osc(ADDR_PARAM_AUTO[slot], automationState + (disabled ? 4 : 0))
}

function sendDeviceName(slot: number) {
  //log(`SEND DEVICE NAME ${slot}`)
  initSlotIfNecessary(slot)
  const deviceName = deviceNameOf(slot)
  sendMsg(slot, ['device', deviceName])
  osc(ADDR_DEVICE[slot], deviceName)
}

function sendTrackName(slot: number) {
  //log(`SEND TRACK NAME ${slot}`)
  initSlotIfNecessary(slot)
  const trackName = trackNameOf(slot)
  sendMsg(slot, ['track', trackName])
  osc(ADDR_TRACK[slot], trackName)
}

function sendColor(slot: number) {
  //log(`SEND COLOR ${slot}`)
  initSlotIfNecessary(slot)
  osc(ADDR_VALCOLOR[slot], trackColorOf(slot))
  // for the color highlight in the Max for Live device
  sendMsg(slot, ['color', ...colorOf(slot)])
}

function sendVal(slot: number) {
  //log(`SEND VAL ${slot}`)
  if (!ADDR_VAL[slot]) {
    log('sendVal: out-of-range slot=' + slot + ' (type=' + typeof slot + ')')
    return
  }
  initSlotIfNecessary(slot)

  if (isVariationsSlot(slot)) {
    const prop = variationProp(slot)
    osc(ADDR_VAL[slot], prop)
    osc(
      ADDR_VALSTR[slot],
      prop < 0 ? nullString : param[slot].quantItems[varSelected[slot]]
    )
    return
  }

  if (
    !apiValid(paramObj[slot]) ||
    param[slot].val === undefined ||
    param[slot].max === undefined ||
    param[slot].min === undefined ||
    outMax[slot] === outMin[slot]
  ) {
    osc(ADDR_VAL[slot], 0)
    osc(ADDR_VALSTR[slot], nullString)
    return
  }

  if (param[slot].maybeSteps) {
    const p = param[slot]
    const str = valueString(paramObj[slot], p.val)
    const text = dequote(String(str))
    let k = p.steps ? p.steps.items.indexOf(text) : -1
    if (p.steps ? k < 0 : !isNumericLabel(text)) {
      probeSteps(slot, true)
      sendQuant(slot)
      // Still a dial: keep watching only while its text is numeric, or a
      // non-numeric dial (note names) re-probes on every value change.
      if (!p.steps) p.maybeSteps = isNumericLabel(text)
      k = p.steps ? p.steps.items.indexOf(text) : -1
    }
    if (p.steps) {
      osc(ADDR_VAL[slot], choiceProp(Math.max(0, k), p.steps.items.length))
      osc(ADDR_VALSTR[slot], str)
      return
    }
  }

  osc(
    ADDR_VAL[slot],
    valueToProp(
      param[slot].val,
      param[slot].min,
      param[slot].max,
      outMin[slot],
      outMax[slot]
    )
  )
  osc(
    ADDR_VALSTR[slot],
    paramObj[slot] ? slotValueString(slot, param[slot].val) : nullString
  )
}

// new value received over OSC
function val(slot: number, val: number) {
  //log(slot + ' - VAL: ' + val)
  if (isVariationsSlot(slot)) {
    if (allowUpdateFromOsc[slot]) recallVariation(slot, val)
    return
  }
  if (paramObj[slot]) {
    if (allowUpdateFromOsc[slot]) {
      // scale the 0..1 value to the param's min/max range
      const steps = param[slot].steps
      param[slot].val = steps
        ? stepValue(steps, propToStep(val, steps.items.length))
        : propToValue(
            val,
            param[slot].min,
            param[slot].max,
            outMin[slot],
            outMax[slot]
          )

      // prevent updates from params directly being sent to OSC for 500ms
      if (param[slot].allowParamValueUpdates) {
        param[slot].allowParamValueUpdates = false
        const allowUpdatesTask = new Task(function () {
          param[slot].allowParamValueUpdates = true
        })
        debouncedTask('allowUpdates', slot, allowUpdatesTask, 500)
      }
      //log('VAL ' + paramObj[slot] + ' ' + param[slot].val)
      if (isControlSlot(slot)) {
        writeControl(slot, param[slot].val)
        param[slot].val = readControl(slot)
        osc(ADDR_VALSTR[slot], controlString(slot, param[slot].val))
        return
      }
      paramObj[slot].set('value', param[slot].val)
      // get() the value from the param instead of re-using the val we
      // calculated above because buttons and whatnot will report the wrong
      // string value due to what looks like a rounding bug inside of
      // those params (e.g. str_for_value(0.9) yields "on" even though
      // the device shows up as "off"
      osc(
        ADDR_VALSTR[slot],
        valueString(paramObj[slot], parseFloat(paramObj[slot].get('value')))
      )
    }
  } else {
    //log('GONNA_MAP', 'ALLOWED=', allowMapping)
    // If we get a OSC value but are unassigned, trigger a mapping.
    // This removes a step from typical mapping.
    if (allowMapping[slot]) {
      // debounce mapping, since moving the CC will trigger many message
      allowMapping[slot] = false
      const allowMappingTask = new Task(function () {
        allowMapping[slot] = true
      })
      debouncedTask('allowMapping', slot, allowMappingTask, 1000)

      // wait 500ms before paying attention to values again after mapping
      if (allowUpdateFromOsc[slot]) {
        allowUpdateFromOsc[slot] = false
        const allowUpdateFromOscTask = new Task(function () {
          allowUpdateFromOsc[slot] = true
        })
        debouncedTask('allowUpdateFromOsc', slot, allowUpdateFromOscTask, 500)
      }

      //log("PRE-SELOBJ\n");
      scratchApi.path = 'live_set view selected_parameter'
      if (!scratchApi.unquotedpath) {
        post('No Live param is selected.\n')
      } else {
        //log('SELOBJ', scratchApi.unquotedpath, 'SELOBJINFO', scratchApi.info)
        // Only map things that have a 'value' property
        if (scratchApi.info.match(/property value/)) {
          setPath(slot, scratchApi.unquotedpath)
        }
      }
    }
  }
}

// Set a slot's button mode + on/off values (kBtn), persist them, and emit. An
// undefined on/off means "default to the param's max/min" (resolved lazily).
// Shared by the OSC entry (setSlotMode) and the Layout-move snapshot restore.
function applySlotMode(
  slot: number,
  mode: SlotMode,
  onVal: number | undefined,
  offVal: number | undefined
) {
  slotMode[slot] = mode === 'mom' || mode === 'tog' ? mode : 'fader'
  slotOnVal[slot] = typeof onVal === 'number' ? onVal : undefined
  slotOffVal[slot] = typeof offVal === 'number' ? offVal : undefined
  if (ctx) {
    ctx.settings.set(slotKey(slot, 'mode'), slotMode[slot])
    ctx.settings.set(
      slotKey(slot, 'onVal'),
      slotOnVal[slot] === undefined ? '' : slotOnVal[slot]
    )
    ctx.settings.set(
      slotKey(slot, 'offVal'),
      slotOffVal[slot] === undefined ? '' : slotOffVal[slot]
    )
  }
}

// OSC /kMode '[slot, mode, onVal?, offVal?]' — the app's mode dialog. onVal/
// offVal are real parameter values; omit them to default to the param's
// max/min. A variations slot is a set of buttons already and can't be a
// mom/tog button.
function setSlotMode(rawVal: any) {
  if (!apiReady) {
    pendingCalls.push(function () {
      setSlotMode(rawVal)
    })
    return
  }
  const args = parseArgs(rawVal)
  if (!args) return
  const slot = +args[0]
  if (slot < 1 || slot > MAX_SLOTS) return
  initSlotIfNecessary(slot)
  if (isVariationsSlot(slot)) return
  const mode: SlotMode =
    args[1] === 'mom' || args[1] === 'tog' ? args[1] : 'fader'
  const onVal = typeof args[2] === 'number' ? args[2] : undefined
  const offVal = typeof args[3] === 'number' ? args[3] : undefined
  applySlotMode(slot, mode, onVal, offVal)
  sendQuant(slot) // re-emit ADDR_KIND
  sendButton(slot)
  sendVal(slot)
}

// OSC /kBtn '[slot, action]', action = 'on' | 'off' | 'toggle' — a button
// press. Sets the parameter to one of its two stored REAL values directly, so
// it is exact across Live's non-linear parameter warps (no normalization).
function pressSlot(rawVal: any) {
  if (!apiReady) {
    pendingCalls.push(function () {
      pressSlot(rawVal)
    })
    return
  }
  const args = parseArgs(rawVal)
  if (!args) return
  const slot = +args[0]
  const action = String(args[1])
  if (slot < 1 || slot > MAX_SLOTS) return
  if (!apiValid(paramObj[slot]) || isVariationsSlot(slot)) return
  if (!allowUpdateFromOsc[slot]) return

  const { on, off } = buttonVals(slot)
  let target: number
  if (action === 'on') target = on
  else if (action === 'off') target = off
  else if (action === 'toggle') target = buttonIsOn(slot, on, off) ? off : on
  else return

  // Mirror val(): suppress the param-observer echo briefly so setting the value
  // doesn't loop back out, then read the applied value back (Live may quantize).
  if (param[slot].allowParamValueUpdates) {
    param[slot].allowParamValueUpdates = false
    const allowUpdatesTask = new Task(function () {
      param[slot].allowParamValueUpdates = true
    })
    debouncedTask('allowUpdates', slot, allowUpdatesTask, 500)
  }
  if (isControlSlot(slot)) {
    writeControl(slot, target)
    param[slot].val = readControl(slot)
  } else {
    paramObj[slot].set('value', target)
    param[slot].val = parseFloat(paramObj[slot].get('value'))
  }
  sendVal(slot)
  sendButton(slot)
}

export {
  addPage,
  bkMapPath,
  bkMap,
  gotoTrackFor,
  importLegacyCustomName,
  importLegacyMax,
  importLegacyMin,
  importLegacyPath,
  initAll,
  mapPath,
  mkMap,
  moveCells,
  pressSlot,
  refresh,
  renamePage,
  setDefault,
  setDictPrefix,
  setPageOrder,
  setSlotMode,
  showLegacyPage,
  showPage,
  swap,
  uiPageSelect,
  unmap,
  val,
  viewClearName,
  viewMax,
  viewMin,
  viewName,
  viewUnmap,
  xyJoin,
  xySplit,
}
