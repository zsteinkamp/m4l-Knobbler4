// Which Live version's Push banks Bluhand uses. Push's banks change between
// Live versions (Live 13 renamed many parameters and added devices), so
// deviceParams has one table per major.minor (src/pushBanks/<version>.yaml).
// The running Live's own table wins; otherwise the closest older one, and for a
// Live older than every table, the oldest.
import { noFn } from './consts'
import { BANK_TABLES, BankTable } from './deviceParams'

function parse(v: string): number[] {
  return v.split('.').map((n) => parseInt(n))
}

function older(a: number[], b: number[]): boolean {
  return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])
}

// Pure: the table key for Live major.minor among `keys`.
export function pickVersion(
  keys: string[],
  major: number,
  minor: number
): string {
  const live = [major, minor]
  let best: string = null
  let oldest: string = null
  keys.forEach((k) => {
    const v = parse(k)
    if (!oldest || older(v, parse(oldest))) oldest = k
    if (older(live, v)) return
    if (!best || older(parse(best), v)) best = k
  })
  return best || oldest
}

let selected: BankTable = null
let selectedKey: string = null
let forced: string = null

// For tests (no Live to ask): use this version's table.
export function setLiveVersion(version: string) {
  forced = version
  selected = null
}

// Is the table in use for this Live version or newer ("13.0")? Hand-written
// device controls (k4-controls) that changed with a Live version key on this,
// so they always agree with the banks.
export function tableVersion(): string {
  bankTable()
  return selectedKey
}
export function tableAtLeast(version: string): boolean {
  bankTable()
  return !older(parse(selectedKey), parse(version))
}

function liveVersion(): number[] {
  if (typeof LiveAPI === 'undefined') return null
  const app = new LiveAPI(noFn, 'live_app')
  if (+app.id === 0) return null
  // @types/maxmsp types LiveAPI.call as void; it returns the result.
  const v = [
    parseInt(app.call('get_major_version') as any),
    parseInt(app.call('get_minor_version') as any),
  ]
  return isNaN(v[0]) || isNaN(v[1]) ? null : v
}

export function bankTable(): BankTable {
  if (selected) return selected
  const keys = Object.keys(BANK_TABLES)
  let key: string
  if (forced) {
    key = pickVersion(keys, parse(forced)[0], parse(forced)[1])
  } else {
    const v = liveVersion()
    // Unknown Live: the newest table.
    key = v ? pickVersion(keys, v[0], v[1]) : pickVersion(keys, 999, 0)
  }
  selected = BANK_TABLES[key]
  selectedKey = key
  return selected
}
