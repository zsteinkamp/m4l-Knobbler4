// Pure bank-layout computation for bluhand. Given a device's parameter ids,
// its class name, and a LiveAPI handle to the device, produces the rows of
// parameter indices that each bluhand "bank" page displays. Imported by
// k4-bluhand (the [v8] entry); owns no Max I/O or observers.

import { noFn } from './consts'
import { deviceParamMapFor, pageName, pageNames } from './k4-deviceParamMaps'
import { bankTable } from './k4-bankTables'
export { pageName, pageNames }
import { MAX_DEVICES } from './deviceParams'
import {
  controlFor,
  enumIndex,
  paramNameFor,
  PropControl,
  withItems,
} from './k4-controls'
import {
  condNames,
  ControlLookup,
  isConditionalSlot,
  resolveSlot,
  slotNames,
} from './k4-condSlots'

type RecordNameToIdx = Record<string, number>

// Keyed by `${deviceId}_${paramCount}` — NOT device id alone. A device's
// parameter list can change in place (e.g. enabling Simpler's filter exposes
// the filter params), which shifts both names and indices; folding the count
// into the key rebuilds the map instead of serving a stale one.
const nameLookupCache: Record<string, RecordNameToIdx> = {}

let lookupApi: LiveAPI = null
function getLookupApi(): LiveAPI {
  if (!lookupApi) {
    lookupApi = new LiveAPI(noFn, 'live_set')
  }
  return lookupApi
}

let sampleApi: LiveAPI = null

// The id of a Simpler's (or any device's) sample, or 0. get() returns ['id', n].
export function sampleIdOf(deviceObj: LiveAPI): number {
  const raw = deviceObj.get('sample') as unknown as any[]
  return raw && raw.length > 1 ? parseInt(String(raw[1])) || 0 : 0
}

// Value of a property control as Push names it: its enum label, or its number.
function propValueString(c: PropControl, deviceObj: LiveAPI): string {
  let api = deviceObj
  if (c.on === 'sample') {
    const sampleId = sampleIdOf(deviceObj)
    if (!sampleId) return null
    if (!sampleApi) sampleApi = new LiveAPI(noFn, '')
    sampleApi.id = sampleId
    api = sampleApi
  }
  const raw = parseFloat(String(api.get(c.prop)))
  if (isNaN(raw)) return null
  c = withItems(c, api)
  if (c.items) {
    const k = enumIndex(c, raw)
    return k < 0 ? null : c.items[k]
  }
  return String(raw)
}

// A parameter's value as its display item ("On", "Lowpass", "Free"), or its
// number for a continuous one.
function paramValueString(paramId: number): string {
  const api = getLookupApi()
  api.id = paramId
  const value = parseFloat(String(api.get('value')))
  if (String(api.get('is_quantized')) === '1') {
    const items = api.get('value_items') as unknown as string[]
    const item = items[Math.round(value)]
    if (item !== undefined) return String(item)
  }
  return String(value)
}

// What a slot condition reads: a device control (k4-controls) first, as on
// Push, then a parameter of that name. Selectors come from k4-bluhand's
// per-device store.
export type SelectorRead = (name: string, items: string[]) => string
function controlLookup(
  deviceType: string,
  deviceObj: LiveAPI,
  paramIds: number[],
  paramNameToIdx: RecordNameToIdx,
  selector: SelectorRead
): ControlLookup {
  return function (name: string) {
    const c = controlFor(deviceType, name)
    if (c) {
      if (c.kind === 'selector') return selector(name, c.items)
      return propValueString(c, deviceObj)
    }
    const idx = paramNameToIdx[paramNameFor(deviceType, name)]
    if (idx === undefined || !paramIds[idx]) return null
    return paramValueString(paramIds[idx])
  }
}

function getMaxBanksParamArr(bankCount: number, deviceObj: LiveAPI) {
  const rawBanks: BluhandBank[] = []

  for (let i = 0; i < bankCount; i++) {
    const bankName = deviceObj.call('get_bank_name', i) as unknown as string
    const bankParams = deviceObj.call(
      'get_bank_parameters',
      i
    ) as unknown as number[]
    rawBanks.push({ name: bankName, paramIdxArr: bankParams })
  }

  const ret: BluhandBank[] = []
  for (let i = 0; rawBanks[i]; i++) {
    const oddBank = rawBanks[i]
    const evenBank = rawBanks[++i]

    if (oddBank && evenBank) {
      ret.push({
        name: pageName(oddBank.name, evenBank.name),
        paramIdxArr: [...oddBank.paramIdxArr, ...evenBank.paramIdxArr],
      })
    } else {
      ret.push(oddBank)
    }
  }
  const names = pageNames(rawBanks.map((b) => b.name))
  ret.forEach((page, k) => (page.name = names[k]))
  return ret
}

function getBasicParamArr(paramIds: number[]) {
  const ret: BluhandBank[] = []
  let currBank = 0
  const blankRow = () => {
    return {
      name: 'Page ' + ++currBank,
      paramIdxArr: [] as number[],
    }
  }
  let currRow: BluhandBank = null

  let idx = 0
  paramIds.forEach((paramId) => {
    // set up a new row for the first one
    if (idx % 16 === 0) {
      if (currRow) {
        ret.push(currRow)
      }
      currRow = blankRow()
    }
    if (paramId === 0) {
      // special case filler
      currRow.paramIdxArr.push(-1)
    } else {
      currRow.paramIdxArr.push(idx + 1)
      idx++ // only increment here
    }
  })
  if (currRow) {
    ret.push(currRow)
  } else {
    ret.push(blankRow())
  }

  return ret
}

// cache id to name mapping because it is super slow with giant devices like
// Operator and honestly it should just be a compile-time step of the data
// files that need this information.
function getParamNameToIdx(
  deviceObj: LiveAPI,
  paramIds: number[]
): RecordNameToIdx {
  const lookupCacheKey = deviceObj.id + '_' + paramIds.length
  let paramNameToIdx = nameLookupCache[lookupCacheKey]
  if (!paramNameToIdx) {
    paramNameToIdx = {} as RecordNameToIdx
    const param = getLookupApi()
    const seen: Record<string, number> = {}
    paramIds.forEach((paramId: number, idx: number) => {
      if (paramId <= 0) {
        return
      }
      param.id = paramId
      // A few devices repeat a display name (Corpus has two "Width"s,
      // Transient Shaper two "S/C Gain"s). The first keeps the plain name and
      // later ones are "Width#2", "Width#3", so a layout can reach each.
      const name = param.get('name').toString()
      const n = (seen[name] = (seen[name] || 0) + 1)
      paramNameToIdx[n === 1 ? name : name + '#' + n] = idx
      // Push names some devices' parameters by their original (internal)
      // name, e.g. Meld's "MeldVoice_EngineA_Oscillator_Macro1" for "A Osc
      // Shape". A display name wins where the two collide.
      const orig = String(param.get('original_name') || '')
      if (orig && paramNameToIdx[orig] === undefined) paramNameToIdx[orig] = idx
    })
    nameLookupCache[lookupCacheKey] = paramNameToIdx
  }
  return paramNameToIdx
}

// Ids of the PARAMETERS a device's conditional slots read (Simpler's "L Sync",
// "Filter Type", ...), for k4-bluhand to observe so the layout follows them.
// Controls (Mode, Warp, ...) are watched separately (conditionProps).
export function conditionParamIds(
  deviceType: string,
  deviceObj: LiveAPI,
  paramIds: number[]
): number[] {
  const deviceParamMap = deviceParamMapFor(deviceType)
  if (!deviceParamMap) return []
  const names: string[] = []
  deviceParamMap.forEach((nameBank) => {
    nameBank.paramNames.forEach((n) => {
      if (typeof n !== 'string') return
      condNames(n).forEach((c) => {
        if (controlFor(deviceType, c)) return
        if (names.indexOf(c) < 0) names.push(c)
      })
    })
  })
  if (names.length === 0) return []
  const paramNameToIdx = getParamNameToIdx(deviceObj, paramIds)
  const ids: number[] = []
  names.forEach((n) => {
    const idx = paramNameToIdx[paramNameFor(deviceType, n)]
    if (idx !== undefined && paramIds[idx]) ids.push(paramIds[idx])
  })
  return ids
}

// The property controls a device's slot conditions read, by the object they
// live on, for k4-bluhand to observe (Simpler's Mode on the device, Warp on its
// sample). Selectors aren't here: only Bluhand changes them.
export function conditionProps(deviceType: string): {
  device: string[]
  sample: string[]
} {
  const out = { device: [] as string[], sample: [] as string[] }
  const deviceParamMap = deviceParamMapFor(deviceType)
  if (!deviceParamMap) return out
  deviceParamMap.forEach((nameBank) => {
    nameBank.paramNames.forEach((n) => {
      if (typeof n !== 'string') return
      condNames(n).forEach((name) => {
        const c = controlFor(deviceType, name)
        if (!c || c.kind !== 'prop') return
        const list = c.on === 'sample' ? out.sample : out.device
        if (list.indexOf(c.prop) < 0) list.push(c.prop)
      })
    })
  })
  return out
}

function firstSelectorItem(name: string, items: string[]) {
  return items[0]
}

// A slot entry is a parameter index (1-based, as `<device> parameters N`
// minus Device On), -1 for an empty slot, or a k4-controls name for a control
// that isn't a parameter.
export function getBankParamArr(
  paramIds: number[],
  deviceType: string,
  deviceObj: LiveAPI,
  selector: SelectorRead = firstSelectorItem
) {
  if (MAX_DEVICES.indexOf(deviceType) > -1) {
    // Max device, look for live.banks
    const bankCount =
      (deviceObj.call('get_bank_count') as unknown as number) || 0

    if (bankCount > 0) {
      const banks = getMaxBanksParamArr(bankCount, deviceObj)
      // Bank indices count Device On as 0, so `paramIds` (Device On removed)
      // ends at index paramIds.length. Some of Live's own Max devices (Shaper)
      // bank parameters the API doesn't expose — Shaper's banks name indices up
      // to 49 against 14 parameters — and trusting them left most slots empty.
      // Then the banks can't be trusted at all: lay out every parameter instead.
      const valid = banks.every((bank) =>
        bank.paramIdxArr.every((idx) => idx <= paramIds.length)
      )
      if (valid) return banks
    }
  }

  // deviceParamMap is custom or crafted parameter organization
  const deviceParamMap = deviceParamMapFor(deviceType)

  if (!deviceParamMap) {
    // nothing to customize, return the basic array
    return getBasicParamArr(paramIds)
  }

  const paramNameToIdx = getParamNameToIdx(deviceObj, paramIds)

  // A device whose banks use conditional slots, or that has option buttons,
  // is laid out by POSITION, like Push: a slot with nothing to show stays
  // empty instead of closing up (and an option button can take it).
  const positional =
    bankTable().layouts.indexOf(deviceType) > -1 ||
    deviceParamMap.some(
      (nameBank) =>
        !!nameBank.optionNames ||
        nameBank.paramNames.some(
          (n) => typeof n === 'string' && isConditionalSlot(n)
        )
    )
  const lookup = positional
    ? controlLookup(deviceType, deviceObj, paramIds, paramNameToIdx, selector)
    : null

  // One slot's entry: a parameter index, a control name, or -1 for nothing.
  function entryFor(paramName: string | number): number | string {
    if (paramName === undefined || paramName === null) return -1
    // can specify a param index instead of a name in the data structure
    if (typeof paramName === 'number') return paramName
    let name = String(paramName)
    if (positional) {
      name = resolveSlot(name, lookup)
      if (name === null) return -1
    }
    // can have multiple options pipe-separated (e.g. for meld)
    for (const singleName of name.split('|')) {
      // A control of that name wins over a parameter, as on Push. A
      // read-only one (Multi Sample) is for conditions only.
      const c = controlFor(deviceType, singleName)
      if (c) return c.kind === 'selector' || !c.readOnly ? singleName : -1
      const pIdx = paramNameToIdx[paramNameFor(deviceType, singleName)]
      if (pIdx !== undefined) return pIdx + 1
    }
    // the world of parameters is a complicated one
    return -1
  }

  // Can this name ever show something on this device (a writable control or
  // a parameter)? Zoom can't: Push-only, nothing in Live behind it.
  function canShow(name: string): boolean {
    const c = controlFor(deviceType, name)
    if (c) return c.kind === 'selector' || !c.readOnly
    return paramNameToIdx[paramNameFor(deviceType, name)] !== undefined
  }
  // A slot that is empty in EVERY state of the device. Only those take an
  // option button: a slot that is merely empty right now (Simpler's Loop Fade
  // with Warp on) would otherwise flip between the option and its parameter.
  function alwaysEmpty(paramName: string | number): boolean {
    if (paramName === undefined || paramName === null) return true
    if (typeof paramName === 'number') return false
    return !slotNames(String(paramName)).some(canShow)
  }

  const ret: BluhandBank[] = []
  const shown: (number | string)[] = []
  // Whether the last page holds only one bank of 8, so another can pair in.
  let lastHalf = false
  deviceParamMap.forEach((nameBank) => {
    const options = nameBank.optionNames || []
    const row: BluhandBank = { name: nameBank.name, paramIdxArr: [] }
    // paramNames can be sparse (k4-deviceParamMaps writes the second bank of
    // a pair at 8+), so walk by index.
    const n = Math.max(nameBank.paramNames.length, options.length)
    for (let slot = 0; slot < n; slot++) {
      let entry = entryFor(nameBank.paramNames[slot])
      // A knob that never shows anything takes the option button above it.
      if (entry === -1 && alwaysEmpty(nameBank.paramNames[slot])) {
        const option = entryFor(options[slot])
        if (option !== -1 && shown.indexOf(option) < 0) entry = option
      }
      if (entry === -1 && !positional) continue
      if (entry !== -1) shown.push(entry)
      row.paramIdxArr.push(entry)
    }
    // A page of Push-only controls Bluhand can't show (Simpler's Warp page
    // with no sample) would be all empty slots: leave it out.
    if (positional && row.paramIdxArr.every((e) => e === -1)) return
    ret.push(row)
    lastHalf = !!nameBank.single
  })

  // Option buttons with no empty slot under them go on Options pages after the
  // banks, closed up. Push's actions (Simpler's Reverse, Wavetable's Add to
  // Matrix) resolve to nothing and drop out.
  const leftover: (number | string)[] = []
  deviceParamMap.forEach((nameBank) => {
    ;(nameBank.optionNames || []).forEach((name) => {
      const e = entryFor(name)
      if (e !== -1 && shown.indexOf(e) < 0 && leftover.indexOf(e) < 0) {
        leftover.push(e)
      }
    })
  })
  // They make banks of 8 like any other (Options, Options 2, ...), paired two
  // to a page, the first one pairing into a last page that has one bank only
  // (Utility: "Main / Options").
  for (let i = 0, k = 1; i < leftover.length; i += 8, k++) {
    const bank = leftover.slice(i, i + 8)
    while (bank.length < 8) bank.push(-1)
    const name = k === 1 ? 'Options' : 'Options ' + k
    if (lastHalf) {
      const page = ret[ret.length - 1]
      while (page.paramIdxArr.length < 8) page.paramIdxArr.push(-1)
      page.name += ' / ' + name
      page.paramIdxArr = page.paramIdxArr.concat(bank)
      lastHalf = false
    } else {
      ret.push({ name, paramIdxArr: bank })
      lastHalf = true
    }
  }

  return ret
}
