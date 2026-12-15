// Pure bank-layout computation for bluhand. Given a device's parameter ids,
// its class name, and a LiveAPI handle to the device, produces the rows of
// parameter indices that each bluhand "bank" page displays. Imported by
// k4-bluhand (the [v8] entry); owns no Max I/O or observers.

import { noFn } from './consts'
import { deviceParamMapFor } from './k4-deviceParamMaps'
import { MAX_DEVICES } from './deviceParams'
import { controlFor, enumIndex, PropControl } from './k4-controls'
import {
  condNames,
  ControlLookup,
  isConditionalSlot,
  resolveSlot,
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
    const idx = paramNameToIdx[name]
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
        name: oddBank.name + ' / ' + evenBank.name,
        paramIdxArr: [...oddBank.paramIdxArr, ...evenBank.paramIdxArr],
      })
    } else {
      ret.push(oddBank)
    }
  }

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
    paramIds.forEach((paramId: number, idx: number) => {
      if (paramId <= 0) {
        return
      }
      param.id = paramId
      paramNameToIdx[param.get('name').toString()] = idx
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
    const idx = paramNameToIdx[n]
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

  // A device whose banks use conditional slots is laid out by POSITION, like
  // Push: a slot with nothing to show stays empty instead of closing up.
  const positional = deviceParamMap.some((nameBank) =>
    nameBank.paramNames.some(
      (n) => typeof n === 'string' && isConditionalSlot(n)
    )
  )
  const lookup = positional
    ? controlLookup(deviceType, deviceObj, paramIds, paramNameToIdx, selector)
    : null

  const ret: BluhandBank[] = []
  deviceParamMap.forEach((nameBank) => {
    const row: BluhandBank = {
      name: nameBank.name,
      paramIdxArr: [],
    }
    // paramNames can be sparse (k4-deviceParamMaps writes the second bank of
    // a pair at 8+), so walk by index.
    for (let slot = 0; slot < nameBank.paramNames.length; slot++) {
      let paramName = nameBank.paramNames[slot]
      if (paramName === undefined) {
        if (positional) row.paramIdxArr.push(-1)
        continue
      }
      let found = false
      let pIdx = null
      if (typeof paramName === 'number') {
        // can specify a param index instead of a name in the data structure
        row.paramIdxArr.push(paramName)
        continue
      }
      if (positional) {
        paramName = resolveSlot(String(paramName), lookup)
        if (paramName === null) {
          row.paramIdxArr.push(-1)
          continue
        }
      }
      let control: string = null
      for (const singleName of paramName.toString().split('|')) {
        // A control of that name wins over a parameter, as on Push. A
        // read-only one (Multi Sample) is for conditions only.
        const c = controlFor(deviceType, singleName)
        if (c) {
          if (c.kind === 'selector' || !c.readOnly) control = singleName
          break
        }
        // can have multiple options pipe-separated (e.g. for meld)
        pIdx = paramNameToIdx[singleName]
        if (pIdx !== undefined) {
          found = true
          break
        }
      }
      if (control) {
        row.paramIdxArr.push(control)
        continue
      }
      if (!found) {
        // the world of parameters is a complicated one
        if (positional) row.paramIdxArr.push(-1)
        continue
      }
      row.paramIdxArr.push(pIdx + 1)
    }

    // A page of Push-only controls Bluhand can't show (Simpler's Warp page
    // with no sample) would be all empty slots: leave it out.
    if (positional && row.paramIdxArr.every((e) => e === -1)) return
    ret.push(row)
  })

  return ret
}
