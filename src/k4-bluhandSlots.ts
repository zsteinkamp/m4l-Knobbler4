// 16-slot bluhand parameter engine. Replaces the native [poly~ finger 16]
// abstraction: each slot binds to a device parameter (by absolute index,
// following the selected device) and pushes its value/name/automation/quant
// state out over OSC, mirroring knobblerCore's scaling and feedback-suppression
// approach. Driven by k4-bluhand (the [v8] entry) which owns the patcher I/O.

import { colorToString, dequote, osc, setOscSink } from './utils'
import { noFn } from './consts'
import {
  SelectorControl,
  controlFor,
  enumIndex,
  enumRaw,
  formatProp,
  PropControl,
  propRange,
  withItems,
} from './k4-controls'
import { apiId, ensureObs } from './liveApi'
import {
  isNumericLabel,
  MacroSteps,
  macroSteps,
  propToStep,
  propToValue,
  readParamMeta,
  stepToProp,
  choiceProp,
  stepValue,
  valueString,
  valueToProp,
} from './deviceParam'

export const NUM_BLU_SLOTS = 16
const OSC_SUPPRESS_MS = 300
const INVALID_COLOR = '333333ff'

interface BluSlot {
  valueApi: LiveAPI
  nameApi: LiveAPI
  autoApi: LiveAPI
  // is_enabled can't be observed; a parameter's `state` can, and changes with
  // it (Scale's Base greys out while Use Current Scale is on).
  stateApi: LiveAPI
  paramId: number
  min: number
  max: number
  binding: boolean
  allowOscOut: boolean
  suppressTask: Task
  // Live 13 rack macro whose value text names steps (see probeSteps).
  // `maybeSteps`: the parameter has a macro's shape, so its text is worth
  // reading. `steps`: what the app was told, null = a dial.
  maybeSteps: boolean
  steps: MacroSteps | null
  // A k4-controls control instead of a parameter (paramId stays 0). For a
  // property, valueApi observes it on `objId` (the device or its sample).
  control: PropControl | SelectorControl
  controlName: string
  objId: number
  sampleLength: number
  // The property valueApi observes: 'value' for a parameter, the control's
  // property otherwise. The observer is created once with the first one, and
  // its callback filters on this, so re-pointing it to another property works.
  valueProp: string
  // Name/automation/state watchers to attach after the bank is bound.
  watchersPending: boolean
}

// --- Live 13 macro steps -----------------------------------------------------
// A Live 13 rack macro reads its target's value text, so a macro mapped to a
// filter type reads "Low Pass"/"High Pass"/… and one shown as a button reads
// "Off"/"On" (probeMacroSteps in deviceParam). Such a macro is reported as a
// quantized slot with those items, and its value travels in MultiButton's
// index encoding, translated here to and from a value inside each step's run.
//
// Probed at bind, and again when the value text emitSlotValue already reads
// isn't the step it should be — a remap or a "Show As Button" switch in Live
// shows on the macro's next value change, at no extra cost per value.

function probeSteps(slot: BluSlot, force = false): MacroSteps | null {
  if (!slot.maybeSteps) return null
  return macroSteps(
    slot.paramId,
    (v) => dequote(String(valueString(slot.valueApi, v))),
    slot.min,
    slot.max,
    force
  )
}

function emitSteps(idx: number, steps: MacroSteps | null) {
  if (steps) emitQuant(idx, steps.items.length, steps.items)
  else emitQuant(idx, 0, [])
}

function emitQuant(idx: number, quantCount: number, quantItems: string[]) {
  osc('/bquant' + idx, quantCount)
  osc('/bquantItems' + idx, quantItems)
}

const slots: BluSlot[] = []
let slotColor = INVALID_COLOR

function emitSlotValue(idx: number) {
  const slot = slots[idx - 1]
  if (slot.control) {
    if (!slot.binding && slot.allowOscOut) emitControlValue(idx)
    return
  }
  if (slot.binding || !slot.allowOscOut || slot.paramId === 0) {
    return
  }
  const v = parseFloat(slot.valueApi.get('value'))
  const str = valueString(slot.valueApi, v)
  if (slot.maybeSteps) {
    const text = dequote(String(str))
    let k = slot.steps ? slot.steps.items.indexOf(text) : -1
    // A dial whose text turned non-numeric, or a step that isn't one of ours:
    // the macro was remapped or switched in Live. Re-probe before telling.
    if (slot.steps ? k < 0 : !isNumericLabel(text)) {
      slot.steps = probeSteps(slot, true)
      emitSteps(idx, slot.steps)
      // Still a dial. Keep watching only while its text is numeric: a
      // non-numeric dial (note names) would otherwise re-probe on every
      // value change. It is probed again at its next bind.
      if (!slot.steps) slot.maybeSteps = isNumericLabel(text)
      k = slot.steps ? slot.steps.items.indexOf(text) : -1
    }
    if (slot.steps) {
      osc('/bval' + idx, choiceProp(Math.max(0, k), slot.steps.items.length))
      osc('/bvalStr' + idx, str)
      return
    }
  }
  osc('/bval' + idx, valueToProp(v, slot.min, slot.max))
  osc('/bvalStr' + idx, str)
}

function emitSlotName(idx: number) {
  const slot = slots[idx - 1]
  if (slot.binding || slot.paramId === 0) {
    return
  }
  osc('/bparam' + idx, dequote(slot.valueApi.get('name')[0]))
}

// Called when a bound parameter is renamed in Live (not on bind), so Auto XY
// can re-pair: renaming two rack macros to "X"/"Y" joins them on the spot.
let onRename: () => void = null
export function setRenameHandler(fn: () => void) {
  onRename = fn
}

function onSlotNameChange(idx: number) {
  const slot = slots[idx - 1]
  if (slot.binding || slot.paramId === 0) {
    return
  }
  emitSlotName(idx)
  if (onRename) onRename()
}

function emitSlotAuto(idx: number) {
  const slot = slots[idx - 1]
  if (slot.binding || slot.paramId === 0) {
    return
  }
  const st = parseInt(slot.valueApi.get('automation_state'))
  const isEnabled = parseInt(slot.valueApi.get('is_enabled'))
  // bits 0-1: automation state; bit 2 (value 4): parameter disabled
  osc('/bparam' + idx + 'auto', st + (isEnabled ? 0 : 4))
}

// /bkindN: what kind of slot this is, for what the app may do with it. ''
// is a parameter or a mappable control; 'sel' is a selector (Push-only: it
// steers Bluhand's layout, so mapping it to Knobbler would do nothing); 'ro'
// is a read-only control. The app doesn't offer either as a map source.
function emitKind(idx: number, kind: string) {
  osc('/bkind' + idx, kind)
}

function emitEmptySlot(idx: number) {
  emitKind(idx, '')
  osc('/bparam' + idx, '')
  osc('/bparam' + idx + 'auto', 0)
  osc('/bval' + idx, 0)
  osc('/bvalStr' + idx, '')
  osc('/bval' + idx + 'color', INVALID_COLOR)
  osc('/bquant' + idx, 0)
  osc('/bquantItems' + idx, [])
}

function makeValueCb(idx: number) {
  return function (args: IArguments) {
    if (args[0] !== slots[idx - 1].valueProp) {
      return
    }
    emitSlotValue(idx)
  }
}

function makeSlotCb(idx: number, prop: string, fn: (idx: number) => void) {
  return function (args: IArguments) {
    if (args[0] !== prop) {
      return
    }
    fn(idx)
  }
}

// Wire this module's own utils instance to the orchestrator's OSC sink (ctx.osc),
// called from k4-bluhand.init — require() gives this file a separate utils
// instance, so its osc() must be pointed at the shared batch buffer too.
export function bindOsc(fn: (addr: string, val: any) => void) {
  setOscSink(fn)
}

// Parameter IDs of the device the slots currently bind to, indexed exactly as
// `<device> parameters N` is (element 0 is the device on/off). Set by k4-bluhand
// from the id-list read it already does in onParameterChange; empty = no device
// → slots clear.
//
// Binding by id rather than by a `<devicePath> parameters N` path string is what
// keeps this off Max's symbol table: each distinct path interns a permanent
// symbol, and bluhand rebuilds all 16 slots on every device AND bank change, so
// browsing a set used to cost ~16 symbols per (device, bank) visited. `.id =`
// is numeric and interns nothing, and the id list itself comes from a
// non-interning `.get('parameters')`. See CLAUDE.md / k4-symbolTest.
let deviceParamIds: number[] = []
export function setDeviceParams(paramIds: number[]) {
  deviceParamIds = paramIds || []
}

// --- Controls (k4-controls): properties and selectors ------------------------
// Bluhand binds these like parameters. What it needs from k4-bluhand: the
// device they belong to, and its per-device selector store.

let hostType = ''
let hostDeviceId = 0
let selectorGet: (name: string, items: string[]) => number = () => 0
let selectorSet: (name: string, k: number) => void = noFn
let hostApi: LiveAPI = null

export function setControlHost(deviceType: string, deviceId: number) {
  hostType = deviceType
  hostDeviceId = deviceId
}
export function setSelectorHandlers(
  get: (name: string, items: string[]) => number,
  set: (name: string, k: number) => void
) {
  selectorGet = get
  selectorSet = set
}

function controlRaw(slot: BluSlot): number {
  const c = slot.control as PropControl
  return parseFloat(String(slot.valueApi.get(c.prop)))
}

function emitControlValue(idx: number) {
  const slot = slots[idx - 1]
  const c = slot.control
  if (c.kind === 'selector') {
    const k = selectorGet(slot.controlName, c.items)
    osc('/bval' + idx, choiceProp(k, c.items.length))
    osc('/bvalStr' + idx, c.items[k])
    return
  }
  if (!slot.objId) return
  const raw = controlRaw(slot)
  if (isNaN(raw)) return
  if (c.items) {
    const k = enumIndex(c, raw)
    osc('/bval' + idx, choiceProp(Math.max(0, k), c.items.length))
    osc('/bvalStr' + idx, k < 0 ? '' : c.items[k])
    refreshListSlots(idx)
    return
  }
  const range = propRange(c, slot.sampleLength)
  osc('/bval' + idx, valueToProp(raw, range[0], range[1]))
  osc(
    '/bvalStr' + idx,
    c.display === 'gain'
      ? dequote(String(slot.valueApi.call('gain_display_string')))
      : formatProp(c, raw, slot.sampleLength)
  )
}

// A choice made in one control can change another's list (Wavetable's
// category picks which tables its Table control offers): re-bind any other
// slot whose list Live now reports differently.
function refreshListSlots(changed: number) {
  slots.forEach((slot, i) => {
    const c = slot.control as PropControl
    if (i === changed - 1 || slot.binding || !c || c.kind !== 'prop') return
    if (!c.itemsFrom || !slot.objId) return
    const now = withItems(controlFor(hostType, slot.controlName), slot.valueApi)
    if (now && now.items.join('\n') !== c.items.join('\n')) {
      setControl(i + 1, slot.controlName)
    }
  })
}

// Attach the deferred watchers of every slot still waiting for them.
const WATCHER_DELAY_MS = 30
const watcherTask = new Task(bindWatchers)
function bindWatchers() {
  slots.forEach((slot, i) => {
    if (!slot.watchersPending) return
    slot.watchersPending = false
    const pid = slot.paramId
    if (!pid || slot.control) return
    const idx = i + 1
    // Attaching fires each callback once with the current value; the guard
    // keeps that from re-emitting (and from re-pairing Auto XY on 'name').
    slot.binding = true
    slot.nameApi = ensureObs(
      slot.nameApi,
      pid,
      makeSlotCb(idx, 'name', onSlotNameChange),
      'name'
    )
    slot.autoApi = ensureObs(
      slot.autoApi,
      pid,
      makeSlotCb(idx, 'automation_state', emitSlotAuto),
      'automation_state'
    )
    slot.stateApi = ensureObs(
      slot.stateApi,
      pid,
      makeSlotCb(idx, 'state', emitSlotAuto),
      'state'
    )
    slot.binding = false
  })
}

function parkObservers(slot: BluSlot) {
  slot.watchersPending = false
  // id 0 rather than teardown — teardown leaks ~6 symbols each (CLAUDE.md)
  if (slot.valueApi) slot.valueApi.id = 0
  if (slot.nameApi) slot.nameApi.id = 0
  if (slot.autoApi) slot.autoApi.id = 0
  if (slot.stateApi) slot.stateApi.id = 0
}

// Bind slot (1-based) to a k4-controls control of the host device.
export function setControl(idx: number, name: string) {
  const slot = slots[idx - 1]
  let c = controlFor(hostType, name)
  slot.binding = true
  slot.paramId = 0
  slot.maybeSteps = false
  slot.steps = null
  slot.control = c
  slot.controlName = name
  slot.objId = 0
  slot.sampleLength = 0
  parkObservers(slot)
  if (!c || !hostDeviceId) {
    slot.control = null
    slot.binding = false
    emitEmptySlot(idx)
    return
  }
  if (c.kind === 'prop') {
    let objId = hostDeviceId
    if (c.on === 'sample') {
      if (!hostApi) hostApi = new LiveAPI(noFn, '')
      hostApi.id = hostDeviceId
      const raw = hostApi.get('sample') as unknown as any[]
      objId = raw && raw.length > 1 ? parseInt(String(raw[1])) || 0 : 0
    }
    if (!objId) {
      // A Simpler with no sample: its sample controls have nothing to show.
      slot.control = null
      slot.binding = false
      emitEmptySlot(idx)
      return
    }
    slot.objId = objId
    slot.valueProp = c.prop
    slot.valueApi = ensureObs(slot.valueApi, objId, makeValueCb(idx), c.prop)
    c = withItems(c, slot.valueApi)
    slot.control = c
    if (c.on === 'sample') {
      slot.sampleLength = parseFloat(String(slot.valueApi.get('length'))) || 0
    }
  }
  emitQuant(idx, c.items ? c.items.length : 0, c.items || [])
  osc('/bval' + idx + 'color', slotColor)
  osc('/bparam' + idx, name)
  osc('/bparam' + idx + 'auto', 0)
  emitKind(
    idx,
    c.kind === 'selector' ? 'sel' : (c as PropControl).readOnly ? 'ro' : ''
  )
  slot.binding = false
  emitControlValue(idx)
}

function controlVal(idx: number, value: number) {
  const slot = slots[idx - 1]
  const c = slot.control
  if (c.kind === 'selector') {
    const k = propToStep(value, c.items.length)
    osc('/bval' + idx, choiceProp(k, c.items.length))
    osc('/bvalStr' + idx, c.items[k])
    selectorSet(slot.controlName, k)
    return
  }
  if (!slot.objId || c.readOnly) return
  slot.allowOscOut = false
  slot.suppressTask.cancel()
  slot.suppressTask.schedule(OSC_SUPPRESS_MS)
  if (c.items) {
    slot.valueApi.set(c.prop, enumRaw(c, propToStep(value, c.items.length)))
  } else {
    const range = propRange(c, slot.sampleLength)
    const v = propToValue(value, range[0], range[1])
    slot.valueApi.set(c.prop, c.int ? Math.round(v) : v)
  }
  // Echo the value Live kept (it may clamp), as the parameter path does.
  emitControlValue(idx)
}

export function initSlots() {
  if (slots.length) {
    return
  }
  for (let i = 1; i <= NUM_BLU_SLOTS; i++) {
    const slot: BluSlot = {
      valueApi: null,
      nameApi: null,
      autoApi: null,
      stateApi: null,
      paramId: 0,
      min: 0,
      max: 1,
      binding: false,
      allowOscOut: true,
      suppressTask: null,
      maybeSteps: false,
      steps: null,
      control: null,
      controlName: '',
      objId: 0,
      sampleLength: 0,
      valueProp: 'value',
      watchersPending: false,
    }
    // Reuse one suppression Task per slot (cancel() does not free, and val()
    // fires on every inbound OSC value). The LiveAPI observers are created
    // lazily on first valid bind (setParamIdx) with the real, resolvable path
    // — never with a placeholder, which [v8] would log as "invalid path".
    slot.suppressTask = new Task(function () {
      slot.allowOscOut = true
    })
    slots.push(slot)
  }
}

// Bind slot (1-based) to a device parameter by absolute index, or clear it
// when paramIdx <= 0. The `binding` guard prevents the observer callbacks --
// which fire synchronously when .path is reassigned -- from emitting with
// stale min/max before the new range has been read.
export function setParamIdx(idx: number, paramIdx: number) {
  const slot = slots[idx - 1]
  slot.binding = true
  slot.control = null
  slot.controlName = ''
  slot.objId = 0

  const targetId = paramIdx > 0 ? deviceParamIds[paramIdx] || 0 : 0
  slot.maybeSteps = false
  slot.steps = null
  if (!targetId) {
    slot.paramId = 0
    // A slot last bound to a control has a value observer but no name or
    // automation observer, so park each one that exists.
    parkObservers(slot)
    slot.binding = false
    emitEmptySlot(idx)
    return
  }

  // Lazy-create on first bind, re-point (free) thereafter.
  slot.valueProp = 'value'
  slot.valueApi = ensureObs(slot.valueApi, targetId, makeValueCb(idx), 'value')

  const pid = apiId(slot.valueApi)
  slot.paramId = pid
  if (pid === 0) {
    slot.binding = false
    emitEmptySlot(idx)
    return
  }

  // The name, automation and enabled-state watchers only report LATER
  // changes (the bind reads all three from valueApi), so they're attached just
  // after the bank is bound: re-pointing them was most of a bank switch's cost.
  slot.watchersPending = true
  watcherTask.cancel()
  watcherTask.schedule(WATCHER_DELAY_MS)

  const meta = readParamMeta(slot.valueApi)
  slot.min = meta.min
  slot.max = meta.max
  slot.maybeSteps = !meta.isQuantized && meta.min === 0 && meta.max === 127
  slot.steps = probeSteps(slot)
  if (slot.steps) emitSteps(idx, slot.steps)
  else emitQuant(idx, meta.quantCount, meta.quantItems)
  osc('/bval' + idx + 'color', slotColor)
  emitKind(idx, '')

  slot.binding = false
  emitSlotName(idx)
  emitSlotValue(idx)
  emitSlotAuto(idx)
}

// new value received over OSC (0..1) -> write scaled to the param's range,
// suppressing the resulting value-observer echo back to OSC for a moment.
export function val(idx: number, value: number) {
  const slot = slots[idx - 1]
  if (slot && slot.control) {
    controlVal(idx, value)
    return
  }
  if (!slot || slot.paramId === 0) {
    return
  }
  slot.allowOscOut = false
  slot.suppressTask.cancel()
  slot.suppressTask.schedule(OSC_SUPPRESS_MS)

  slot.valueApi.set(
    'value',
    slot.steps
      ? stepValue(slot.steps, propToStep(value, slot.steps.items.length))
      : propToValue(value, slot.min, slot.max)
  )
  // read the value back (not the value we wrote) because some params round and
  // would report the wrong string for the value we set
  osc(
    '/bvalStr' + idx,
    valueString(slot.valueApi, parseFloat(slot.valueApi.get('value')))
  )
}

export function setDefault(idx: number) {
  const slot = slots[idx - 1]
  if (slot && slot.control) {
    const c = slot.control
    if (c.kind === 'prop' && c.default !== undefined && !c.readOnly) {
      // a marker's default is a fraction of the sample
      const v =
        c.display === 'marker' ? c.default * slot.sampleLength : c.default
      slot.valueApi.set(c.prop, c.int ? Math.round(v) : v)
    }
    return
  }
  if (!slot || slot.paramId === 0) {
    return
  }
  slot.valueApi.set('value', parseFloat(slot.valueApi.get('default_value')))
}

// The Knobbler-mappable path of a slot bound to a property control
// ("<device path> ctl <name>", see knobblerCore Control slots), or ''.
export function getControlPath(idx: number): string {
  const slot = slots[idx - 1]
  if (!slot || !slot.control || slot.control.kind !== 'prop') return ''
  if (slot.control.readOnly || !hostDeviceId) return ''
  if (!hostApi) hostApi = new LiveAPI(noFn, '')
  hostApi.id = hostDeviceId
  const devicePath = String(hostApi.unquotedpath || '')
  return devicePath ? devicePath + ' ctl ' + slot.controlName : ''
}

export function getParamId(idx: number): number {
  const slot = slots[idx - 1]
  return slot ? slot.paramId : 0
}

// Apply a single color (8-char hex, e.g. "a1b2c3ff") to every bound slot.
export function setColor(colorVal: string) {
  slotColor = colorToString(colorVal).toLowerCase() + 'ff'
  for (let i = 1; i <= NUM_BLU_SLOTS; i++) {
    if (slots[i - 1].paramId !== 0 || slots[i - 1].control) {
      osc('/bval' + i + 'color', slotColor)
    }
  }
}

// --- Bank prefetch -------------------------------------------------------------
// What the slots WOULD send for a bank that isn't bound, read once with no
// observers, so the app can fill that bank's page before the user switches to
// it (k4-bluhand sends these as /bPrefetch). Keys are device slot addresses, as
// the bound slots send them; values as the app caches them (quantItems as a
// JSON string). A slot that can't be read is left out, not blanked.
let snapApi: LiveAPI = null

export function snapshotBank(
  entries: (number | string)[]
): Record<string, any> {
  if (!snapApi) snapApi = new LiveAPI(noFn, '')
  const out: Record<string, any> = {}
  for (let i = 0; i < NUM_BLU_SLOTS; i++) {
    const idx = i + 1
    const entry = i < entries.length ? entries[i] : -1
    try {
      if (typeof entry === 'string') snapControl(out, idx, entry)
      else snapParam(out, idx, entry)
    } catch (e) {
      // leave this slot to the live bind
    }
  }
  return out
}

function snapEmpty(out: Record<string, any>, idx: number) {
  out['/bkind' + idx] = ''
  out['/bparam' + idx] = ''
  out['/bparam' + idx + 'auto'] = 0
  out['/bval' + idx] = 0
  out['/bvalStr' + idx] = ''
  out['/bval' + idx + 'color'] = INVALID_COLOR
  out['/bquant' + idx] = 0
  out['/bquantItems' + idx] = '[]'
}

function snapFields(
  out: Record<string, any>,
  idx: number,
  name: string,
  kind: string,
  items: string[],
  prop: number,
  str: string,
  auto: number
) {
  out['/bkind' + idx] = kind
  out['/bparam' + idx] = name
  out['/bparam' + idx + 'auto'] = auto
  out['/bval' + idx] = prop
  out['/bvalStr' + idx] = str
  out['/bval' + idx + 'color'] = slotColor
  out['/bquant' + idx] = items.length
  out['/bquantItems' + idx] = JSON.stringify(items)
}

function snapParam(out: Record<string, any>, idx: number, paramIdx: number) {
  const id = paramIdx > 0 ? deviceParamIds[paramIdx] || 0 : 0
  if (!id) return snapEmpty(out, idx)
  snapApi.id = id
  if (apiId(snapApi) === 0) return snapEmpty(out, idx)
  const meta = readParamMeta(snapApi)
  const v = parseFloat(snapApi.get('value') as any)
  const str = String(valueString(snapApi, v))
  const auto =
    parseInt(snapApi.get('automation_state') as any) +
    (parseInt(snapApi.get('is_enabled') as any) ? 0 : 4)
  const name = dequote(snapApi.get('name')[0])
  const maybeSteps = !meta.isQuantized && meta.min === 0 && meta.max === 127
  const steps = maybeSteps
    ? macroSteps(
        id,
        (x) => dequote(String(valueString(snapApi, x))),
        meta.min,
        meta.max
      )
    : null
  if (steps) {
    const k = Math.max(0, steps.items.indexOf(dequote(str)))
    snapFields(
      out,
      idx,
      name,
      '',
      steps.items,
      choiceProp(k, steps.items.length),
      str,
      auto
    )
    return
  }
  snapFields(
    out,
    idx,
    name,
    '',
    meta.quantItems,
    valueToProp(v, meta.min, meta.max),
    str,
    auto
  )
}

function snapControl(out: Record<string, any>, idx: number, name: string) {
  let c = controlFor(hostType, name)
  if (!c || !hostDeviceId) return snapEmpty(out, idx)
  if (c.kind === 'selector') {
    const k = selectorGet(name, c.items)
    snapFields(
      out,
      idx,
      name,
      'sel',
      c.items,
      choiceProp(k, c.items.length),
      c.items[k],
      0
    )
    return
  }
  let objId = hostDeviceId
  if (c.on === 'sample') {
    snapApi.id = hostDeviceId
    const raw = snapApi.get('sample') as unknown as any[]
    objId = raw && raw.length > 1 ? parseInt(String(raw[1])) || 0 : 0
  }
  if (!objId) return snapEmpty(out, idx)
  snapApi.id = objId
  c = withItems(c, snapApi)
  const sampleLength =
    c.on === 'sample' ? parseFloat(String(snapApi.get('length'))) || 0 : 0
  const raw = parseFloat(String(snapApi.get(c.prop)))
  if (isNaN(raw)) return
  const kind = c.readOnly ? 'ro' : ''
  if (c.items) {
    const k = enumIndex(c, raw)
    snapFields(
      out,
      idx,
      name,
      kind,
      c.items,
      choiceProp(Math.max(0, k), c.items.length),
      k < 0 ? '' : c.items[k],
      0
    )
    return
  }
  const range = propRange(c, sampleLength)
  snapFields(
    out,
    idx,
    name,
    kind,
    [],
    valueToProp(raw, range[0], range[1]),
    c.display === 'gain'
      ? dequote(String(snapApi.call('gain_display_string')))
      : formatProp(c, raw, sampleLength),
    0
  )
}
