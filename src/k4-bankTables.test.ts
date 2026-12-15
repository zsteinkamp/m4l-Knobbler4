import { describe, it, expect } from 'vitest'
import { pickVersion } from './k4-bankTables'

describe('pickVersion', () => {
  const keys = ['12.4', '13.0', '12.1']
  it("uses the running Live's own table", () => {
    expect(pickVersion(keys, 12, 4)).toBe('12.4')
    expect(pickVersion(keys, 13, 0)).toBe('13.0')
  })
  it('falls back to the closest older table', () => {
    expect(pickVersion(keys, 12, 3)).toBe('12.1')
    expect(pickVersion(keys, 12, 9)).toBe('12.4')
    expect(pickVersion(keys, 13, 2)).toBe('13.0')
    expect(pickVersion(keys, 14, 0)).toBe('13.0')
  })
  it('uses the oldest table for a Live older than all of them', () => {
    expect(pickVersion(keys, 11, 3)).toBe('12.1')
  })
})
