import { describe, it, expect } from 'vitest'
import { getBankParamArr } from './k4-bluhandBanks'

// A stand-in for a Max device's LiveAPI handle: just its bank functions.
function maxDevice(banks: { name: string; params: number[] }[]): LiveAPI {
  return {
    id: 1,
    call(fn: string, i: number) {
      if (fn === 'get_bank_count') return banks.length
      if (fn === 'get_bank_name') return banks[i].name
      if (fn === 'get_bank_parameters') return banks[i].params
      return null
    },
  } as unknown as LiveAPI
}

// 14 parameter ids, Device On already removed (as k4-bluhand passes them).
const fourteen = Array.from({ length: 14 }, (_, i) => 100 + i)

describe('getBankParamArr for Max devices', () => {
  it("uses the device's banks, two to a page", () => {
    const device = maxDevice([
      { name: 'A', params: [1, 2, 3, 4, 5, 6, 7, 8] },
      { name: 'B', params: [9, 10, 11, 12, 13, 14, -1, -1] },
    ])
    expect(getBankParamArr(fourteen, 'MxDeviceAudioEffect', device)).toEqual([
      {
        name: 'A / B',
        paramIdxArr: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, -1, -1],
      },
    ])
  })

  it('lays out every parameter when banks name ones the API hides (Shaper)', () => {
    // Live 12/13's Shaper, as reported by get_bank_parameters.
    const device = maxDevice([
      { name: 'Main', params: [1, 35, 33, 32, 37, 15, 49, 39] },
      { name: 'Advanced', params: [1, 35, 33, 32, 37, 4, 36, -1] },
    ])
    expect(getBankParamArr(fourteen, 'MxDeviceAudioEffect', device)).toEqual([
      {
        name: 'Page 1',
        paramIdxArr: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
      },
    ])
  })
})

// Simpler: Push's conditional banks. A minimal LiveAPI over a table of
// objects by id, enough for getBankParamArr's reads.
describe('getBankParamArr for Simpler (conditional slots)', () => {
  type Obj = Record<string, any>
  // getBankParamArr caches its LiveAPI handles, so the stub reads whichever
  // table the running test installed.
  let current: Record<number, Obj> = {}
  function withLive(objects: Record<number, Obj>, run: () => void) {
    current = objects
    const g = globalThis as any
    const prev = g.LiveAPI
    g.LiveAPI = class {
      _id = 0
      set id(v: number) {
        this._id = v
      }
      get id() {
        return this._id
      }
      get(prop: string) {
        return current[this._id][prop]
      }
    }
    try {
      run()
    } finally {
      g.LiveAPI = prev
    }
  }

  // Parameter ids 201.. in this order (Device On removed).
  const names = [
    'Ve Attack',
    'Ve Decay',
    'Ve Sustain',
    'Ve Release',
    'S Start',
    'S Length',
    'S Loop Length',
    'S Loop Fade',
    'Pan',
    'Transpose',
    'Detune',
    'Volume',
    'L Sync',
    'L Rate',
    'L Sync Rate',
    'F On',
    'Filter Freq',
  ]
  const paramIds = names.map((_, i) => 201 + i)
  function objects(device: Obj, sync: number) {
    const o: Record<number, Obj> = { 1: device }
    names.forEach((n, i) => {
      o[201 + i] = { name: n, value: 0, is_quantized: '0' }
    })
    o[201 + names.indexOf('L Sync')] = {
      name: 'L Sync',
      value: sync,
      is_quantized: '1',
      value_items: ['Free', 'Sync'],
    }
    return o
  }
  const simpler = (props: Obj) =>
    ({ id: 1, get: (p: string) => props[p] }) as unknown as LiveAPI
  const idx = (n: string) => names.indexOf(n) + 1

  it('follows Mode and Multi Sample in Main, keeping Push positions', () => {
    const device = { playback_mode: 0, multi_sample_mode: 0, sample: ['id', 0] }
    withLive(objects(device, 1), () => {
      const banks = getBankParamArr(
        paramIds,
        'OriginalSimpler',
        simpler(device)
      )
      expect(banks[0].name).toBe('Global / Main')
      // bankOverrides puts Global first, so Main is the page's second row

      // Classic: Zoom has no Live equivalent -> empty; Start and End are the
      // sample's markers (k4-controls); then S Start ...
      expect(banks[0].paramIdxArr.slice(8, 15)).toEqual([
        -1,
        'Start',
        'End',
        idx('S Start'),
        idx('S Length'),
        idx('S Loop Length'),
        idx('Detune'), // S Loop Fade only when Warp=Off; no sample -> fallback
      ])
    })
    const multi = { playback_mode: 0, multi_sample_mode: 1, sample: ['id', 0] }
    withLive(objects(multi, 1), () => {
      const banks = getBankParamArr(paramIds, 'OriginalSimpler', simpler(multi))
      expect(banks[0].paramIdxArr.slice(8, 12)).toEqual([
        idx('Ve Attack'),
        idx('Ve Decay'),
        idx('Ve Sustain'),
        idx('Ve Release'),
      ])
    })
  })

  it('switches L Rate / L Sync Rate on the L Sync parameter', () => {
    const device = { playback_mode: 0, multi_sample_mode: 0, sample: ['id', 0] }
    const lfoSlot = (sync: number) => {
      let v = 0
      withLive(objects(device, sync), () => {
        const banks = getBankParamArr(
          paramIds,
          'OriginalSimpler',
          simpler(device)
        )
        const page = banks.find((b) => b.name === 'Filter / LFO')
        v = page.paramIdxArr[8 + 1] // LFO bank, slot 2
      })
      return v
    }
    expect(lfoSlot(0)).toBe(idx('L Rate'))
    expect(lfoSlot(1)).toBe(idx('L Sync Rate'))
  })

  it('shows the envelope the Env. Type selector picks', () => {
    const device = { playback_mode: 0, multi_sample_mode: 0, sample: ['id', 0] }
    const envSlots = (envType: string) => {
      let out: (number | string)[] = []
      withLive(objects(device, 1), () => {
        const banks = getBankParamArr(
          paramIds,
          'OriginalSimpler',
          simpler(device),
          (name, items) => (name === 'Env. Type' ? envType : items[0])
        )
        const page = banks.find((b) => b.name === 'Envelopes / Warp')
        out = page.paramIdxArr.slice(0, 3)
      })
      return out
    }
    // slot 1 is the selector itself
    expect(envSlots('Volume')).toEqual([
      'Env. Type',
      idx('Ve Attack'),
      idx('Ve Decay'),
    ])
    // Fe On / Fe Attack aren't in this stub's parameters -> empty, in place
    expect(envSlots('Filter')).toEqual(['Env. Type', -1, -1])
  })
})
