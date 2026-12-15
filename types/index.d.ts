type ParamType = {
  parentName?: string
  val: number
  min: number
  max: number
  quant: number
  quantItems: string[]
  id?: number
  path?: string
  customName?: string
  name?: string
  deviceName?: string
  trackColor?: string
  allowParamValueUpdates?: boolean
  // A rack's variations rather than a parameter (knobblerCore: Variation slots)
  isVariations?: boolean
  // A Live 13 macro whose value text names steps (deviceParam probeMacroSteps):
  // `maybeSteps` = macro-shaped, worth reading; `steps` = null for a dial.
  maybeSteps?: boolean
  steps?: import('../src/deviceParam').MacroSteps | null
}

// A message to a knob-slot/view bpatcher: a selector and its arguments.
type MessageType = [string, ...(number | boolean | string)[]]

type NameBank = {
  name: string
  paramNames: (string | number)[]
  // Push's option buttons, by slot (k4-deviceParamMaps); '-' is none.
  optionNames?: string[]
  // The page holds one bank of 8 (an odd bank count's last page).
  single?: boolean
}
type BluhandBank = {
  name: string
  // parameter index (1-based), -1 = empty, or a k4-controls control name
  paramIdxArr: (number | string)[]
}

// Orchestrator context: the entry owns the live module singletons + shared
// services and hands them to each module via init(ctx). Modules reach siblings
// through ctx instead of importing them (require() does not share state across
// files in [v8], so a direct import would be a separate, dead instance).
interface AppContext {
  // Outbound OSC singleton (k4-oscBatch.send). Each module wires its own utils
  // instance to this in init() via setOscSink(ctx.osc) — require() gives every
  // file a separate utils instance, so the batch buffer is reached through ctx.
  osc(addr: string, val: any): void
  knobbler: {
    bkMap(knobblerSlot: number, paramId: number): void
    // a Bluhand control slot (k4-controls): "<device path> ctl <name>"
    bkMapPath(knobblerSlot: number, path: string): void
  }
  sidebar: { sidebarMeters(val: number): void }
  // Plug-in editor windows follow the focused device (-> k4-pluginWindow).
  // deviceId is 0 when focus landed somewhere with no device.
  pluginWindow: { deviceChanged(deviceId: number): void }
  // The Bluhand Chains view follows the device Bluhand shows (-> k4-rackChains).
  rackChains: {
    deviceChanged(deviceId: number): void
    paramIdFor(address: string): number // a /rack/... control -> its parameter id
  }
  gotoDevice(deviceId: string): void // recall navigation (-> bluhand)
  gotoTrack(trackId: string): void // selects a track, unfolding enclosing groups (-> bluhand)
  // Knobbler's current track/device pointer (-> k4-focus). Locked = sync with
  // Live's selection; unlocked = Knobbler's own pointer (phase 2+).
  focus: {
    trackPath(): string // bind path for a "current track" observer
    devicePath(): string // bind path for a "current device" observer
    isLocked(): boolean
    selectTrack(trackId: number): void // set current track (writes Live sel when locked)
    selectDevice(deviceId: number): void // set current device (writes Live sel when locked)
    onChange(cb: () => void): void // re-point handles on focus change (unlocked)
  }
  notifyVisibleTracks(): void
  loopProbe(): void // feedback-loop guard: re-enable output + ping /loop (-> knobbler entry)
  clientAlive(): boolean // an app has pinged recently (-> k4-system)
  // per-instance persistence (---settingsDict); one Dict ref, no key prefixing.
  // legacyGet reads the pre-[v8] shared [dict settingsDict] (prefixed keys) for
  // one-time migration of old sets.
  settings: {
    get(key: string): any
    set(key: string, value: any): void
    legacyGet(key: string): any
  }
}

// In-process route descriptor for the [v8 knobbler] dispatcher. Replaces the
// old router's (outlet, msgName) fan-out with a direct function reference.
// parse describes how the OSC address+value map to the handler's args:
//   bare    -> fn()
//   val     -> fn(value)
//   slot    -> fn(slotNum)            (slotNum parsed from the address suffix)
//   slotVal -> fn(slotNum, value)
//   custom  -> fn(address, value)
type RouteParse = 'bare' | 'val' | 'slot' | 'slotVal' | 'custom'
type Route = {
  prefix: string
  parse: RouteParse
  fn: (...args: any[]) => void
  coalesce?: boolean
}

//                   type,   id,     name    color, indent, use indent, parent, device type (siblings only)
type MaxObjRecord = [
  number,
  number,
  string,
  string,
  number,
  number,
  number,
  number?,
]

type IdObserverArg = [
  'id' | 'devices' | 'tracks' | 'return_tracks' | 'value',
  number,
]
type IdArr = number[]

type MaxTask = Task & { freepeer: () => void }

// Fix @types/maxmsp: args should be optional per the docs
interface LiveAPI {
  call(func: string, args?: any): void
}

// CAUTION: @types/maxmsp declares `LiveAPI.id` as `number`, but it reads back
// as a STRING at runtime — "0" when the object doesn't resolve. Interface
// merging can't give a class field different get/set types, so the declaration
// stays as-is and every READ goes through liveApi.apiId() / apiValid().
// Never write `if (api.id)` ("0" is truthy) or `api.id === 0` ("0" !== 0).
