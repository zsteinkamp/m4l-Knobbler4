import { describe, it, expect } from 'vitest'
import { setLiveVersion } from './k4-bankTables'
import { controlFor } from './k4-controls'

describe('version-specific controls', () => {
  it("follows the Live version's Push: Delay's Channel", () => {
    setLiveVersion('12.4')
    expect(controlFor('Delay', 'Channel')).toEqual({
      kind: 'selector',
      items: ['L+R', 'Left', 'Right'],
    })
    setLiveVersion('13.0')
    expect(controlFor('Delay', 'Channel')).toEqual({
      kind: 'selector',
      items: ['Left', 'Right'],
    })
    // unchanged controls still come through on 13
    expect(controlFor('Eq8', 'Band')).not.toBeNull()
  })
})
