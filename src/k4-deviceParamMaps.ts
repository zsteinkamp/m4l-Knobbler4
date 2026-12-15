import { logFactory } from './utils'
import config from './k4-config'
const log = logFactory(config)

import { bankTable } from './k4-bankTables'

// A page's name from its two banks: "Top / Bottom", or their shared stem
// when they're the same thing twice, a letter or number apart ("Engine A"
// over "Engine B": "Engine"; "LFO 1" over "LFO 2": "LFO").
function pairParts(top: string, bottom: string): string[] | null {
  const a = top.lastIndexOf(' ')
  if (a <= 0 || a !== bottom.lastIndexOf(' ')) return null
  const stem = top.slice(0, a)
  if (stem !== bottom.slice(0, a)) return null
  const x = top.slice(a + 1)
  const y = bottom.slice(a + 1)
  const next =
    (/^[A-Z]$/.test(x) &&
      y.charCodeAt(0) === x.charCodeAt(0) + 1 &&
      y.length === 1) ||
    (/^\d+$/.test(x) && /^\d+$/.test(y) && +y === +x + 1)
  return next ? [stem, x, y] : null
}

export function pageName(top: string, bottom: string): string {
  const p = pairParts(top, bottom)
  return p ? p[0] : top + ' / ' + bottom
}

// Every page's name from the device's banks in order (two to a page). Two
// pages that would both shorten to one stem keep their range instead:
// Operator's "Osc A/B" and "Osc C/D".
export function pageNames(banks: string[]): string[] {
  const out: string[] = []
  const parts: (string[] | null)[] = []
  for (let i = 0; i < banks.length; i += 2) {
    if (i + 1 >= banks.length) {
      out.push(banks[i])
      parts.push(null)
      continue
    }
    const p = pairParts(banks[i], banks[i + 1])
    parts.push(p)
    out.push(p ? p[0] : banks[i] + ' / ' + banks[i + 1])
  }
  return out.map((n, k) => {
    const p = parts[k]
    if (!p || out.filter((m) => m === n).length < 2) return n
    return p[0] + ' ' + p[1] + '/' + p[2]
  })
}

export function deviceParamMapFor(deviceName: string): NameBank[] {
  const table = bankTable()
  const BANK_NAME_DICT = table.bankNames
  const DEVICE_DICT = table.devices
  const DEVICE_OPTIONS = table.options
  if (!BANK_NAME_DICT[deviceName]) {
    return null
  }
  if (BANK_NAME_DICT[deviceName].length !== DEVICE_DICT[deviceName].length) {
    log('oopsie len mismatch ' + deviceName)
    return null
  }
  const ret = [] as NameBank[]
  const options = DEVICE_OPTIONS[deviceName]
  //log('GOT HERE' + deviceName)
  for (let i = 0; i < BANK_NAME_DICT[deviceName].length; i++) {
    if (i % 2 === 0) {
      ret.push({
        name: BANK_NAME_DICT[deviceName][i],
        paramNames: DEVICE_DICT[deviceName][i].slice(),
        optionNames: options ? options[i].slice() : undefined,
        single: true,
      })
    } else {
      // odd numbered banks are appended to the prior one because knobbler has
      // 16 sliders and banks are in groups of 8
      const prev = ret[ret.length - 1]
      prev.single = false
      prev.name = pageName(prev.name, BANK_NAME_DICT[deviceName][i])
      for (let j = 0; j < DEVICE_DICT[deviceName][i].length; j++) {
        prev.paramNames[8 + j] = DEVICE_DICT[deviceName][i][j]
      }
      if (options) {
        for (let j = 0; j < 8; j++) prev.optionNames[8 + j] = options[i][j]
      }
    }
  }
  const names = pageNames(BANK_NAME_DICT[deviceName])
  ret.forEach((page, k) => (page.name = names[k]))
  return ret
}
