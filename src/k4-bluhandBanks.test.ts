import { describe, it, expect } from 'vitest'
import { getBankParamArr, pageName, pageNames } from './k4-bluhandBanks'
import { setLiveVersion } from './k4-bankTables'

// These tests are written against Live 12.4's Push banks.
setLiveVersion('12.4')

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
describe('getBankParamArr for conditional slots (Simpler, Wavetable)', () => {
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
    'S Loop On',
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

  it('puts the playing controls on page 1, following Multi Sample', () => {
    const device = { playback_mode: 0, multi_sample_mode: 0, sample: ['id', 2] }
    const withSample = objects(device, 1)
    withSample[2] = { start_marker: 0, end_marker: 1000, length: 1000 }
    withLive(withSample, () => {
      const banks = getBankParamArr(
        paramIds,
        'OriginalSimpler',
        simpler(device)
      )
      expect(banks[0].name).toBe('Main / Envelope')
      // Pitch, then the sample's Start and End markers (k4-controls).
      expect(banks[0].paramIdxArr.slice(0, 4)).toEqual([
        idx('Transpose'),
        idx('Detune'),
        'Start',
        'End',
      ])
      // The volume envelope under it.
      expect(banks[0].paramIdxArr.slice(8, 12)).toEqual([
        idx('Ve Attack'),
        idx('Ve Decay'),
        idx('Ve Sustain'),
        idx('Ve Release'),
      ])
    })
    // With no sample loaded there are no markers: pan instead.
    const empty = { playback_mode: 0, multi_sample_mode: 0, sample: ['id', 0] }
    withLive(objects(empty, 1), () => {
      const banks = getBankParamArr(paramIds, 'OriginalSimpler', simpler(empty))
      expect(banks[0].paramIdxArr[2]).toBe(idx('Pan'))
    })
    // A multisample has no Start/End: its pan instead.
    const multi = { playback_mode: 0, multi_sample_mode: 1, sample: ['id', 0] }
    withLive(objects(multi, 1), () => {
      const banks = getBankParamArr(paramIds, 'OriginalSimpler', simpler(multi))
      expect(banks[0].paramIdxArr[2]).toBe(idx('Pan'))
    })
  })

  it('starts page 2 with Mode', () => {
    const device = { playback_mode: 0, multi_sample_mode: 0, sample: ['id', 0] }
    withLive(objects(device, 1), () => {
      const banks = getBankParamArr(
        paramIds,
        'OriginalSimpler',
        simpler(device)
      )
      expect(banks[1].name).toBe('Playback / Voice')
      // No sample in this test, so Start and End are empty.
      expect(banks[1].paramIdxArr.slice(0, 4)).toEqual([
        'Mode',
        -1,
        -1,
        idx('S Loop On'),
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
        const page = banks.find((b) => b.name === 'LFO / Mod')
        v = page.paramIdxArr[3] // LFO bank, slot 4
      })
      return v
    }
    expect(lfoSlot(0)).toBe(idx('L Rate'))
    expect(lfoSlot(1)).toBe(idx('L Sync Rate'))
  })

  it('lays the volume envelope out directly, no Env. Type selector', () => {
    const envSlots = (mode: number) => {
      const device = {
        playback_mode: mode,
        multi_sample_mode: 0,
        sample: ['id', 0],
      }
      let out: (number | string)[] = []
      withLive(objects(device, 1), () => {
        const banks = getBankParamArr(
          paramIds,
          'OriginalSimpler',
          simpler(device)
        )
        const page = banks.find((b) => b.name === 'Volume Env / Pitch Env')
        out = [1, 2].map((k) => page.paramIdxArr[k])
      })
      return out
    }
    // Classic: the volume envelope's attack and decay
    expect(envSlots(0)).toEqual([idx('Ve Attack'), idx('Ve Decay')])
  })

  it('gives a device with a layout no Options bank', () => {
    const device = { playback_mode: 0, multi_sample_mode: 0, sample: ['id', 0] }
    withLive(objects(device, 1), () => {
      const banks = getBankParamArr(
        paramIds,
        'OriginalSimpler',
        simpler(device)
      )
      expect(banks.map((b) => b.name)).toEqual([
        'Main / Envelope',
        'Playback / Voice',
        'Filter / Filter Env',
        'Volume Env / Pitch Env',
        'LFO / Mod',
        'Sample',
      ])
    })
  })
})

describe('pageName', () => {
  it('names a page by its two banks, or their shared stem', () => {
    expect(pageName('Main', 'Global')).toBe('Main / Global')
    expect(pageName('Engine A', 'Engine B')).toBe('Engine')
    expect(pageName('Amp Env A', 'Amp Env B')).toBe('Amp Env')
    expect(pageName('LFO 1', 'LFO 2')).toBe('LFO')
    expect(pageName('Osc 1', 'Filter 1')).toBe('Osc 1 / Filter 1')
    expect(pageName('Filter Type', 'Filter Freq')).toBe(
      'Filter Type / Filter Freq'
    )
    expect(pageName('LFO 3', 'LFO Mod')).toBe('LFO 3 / LFO Mod')
  })
})

describe('pageNames', () => {
  it('keeps the range when two pages would share a stem', () => {
    expect(
      pageNames([
        'Main',
        'Filter',
        'Osc A',
        'Osc B',
        'Osc C',
        'Osc D',
        'Voices',
      ])
    ).toEqual(['Main / Filter', 'Osc A/B', 'Osc C/D', 'Voices'])
    expect(pageNames(['Engine A', 'Engine B', 'Osc 1', 'Osc 2'])).toEqual([
      'Engine',
      'Osc',
    ])
  })
})
