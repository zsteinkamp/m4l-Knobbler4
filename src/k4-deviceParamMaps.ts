import { logFactory } from './utils'
import config from './k4-config'
const log = logFactory(config)

import { bankTable } from './k4-bankTables'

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
      prev.name += ' / ' + BANK_NAME_DICT[deviceName][i]
      for (let j = 0; j < DEVICE_DICT[deviceName][i].length; j++) {
        prev.paramNames[8 + j] = DEVICE_DICT[deviceName][i][j]
      }
      if (options) {
        for (let j = 0; j < 8; j++) prev.optionNames[8 + j] = options[i][j]
      }
    }
  }
  return ret
}
