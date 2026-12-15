import { describe, it, expect } from 'vitest'
import { setLiveVersion } from './k4-bankTables'
import { controlFor, withItems } from './k4-controls'

describe('version-specific controls', () => {
  it("applies a Live version's section over the base tables", () => {
    setLiveVersion('12.4')
    expect(controlFor('Drift', 'Voice Mode')).toBeNull()
    setLiveVersion('13.0')
    expect(controlFor('Drift', 'Voice Mode')).not.toBeNull()
    // unchanged controls still come through on 13
    expect(controlFor('Eq8', 'Band')).not.toBeNull()
  })
})

describe('controls whose list comes from Live', () => {
  it("reads Wavetable's tables at bind time", () => {
    setLiveVersion('13.0')
    const c = controlFor('InstrumentVector', 'Osc 1 Table')
    const api = {
      get: (p: string) =>
        p === 'oscillator_1_wavetables' ? ['Basic Shapes', 'Sub 1'] : 0,
    }
    expect(withItems(c, api).items).toEqual(['Basic Shapes', 'Sub 1'])
    // the shared definition is untouched
    expect((c as any).items).toBeUndefined()
  })
})
