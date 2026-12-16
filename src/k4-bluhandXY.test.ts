import { describe, it, expect } from 'vitest'
import { allControls, allPairs, bankEnvelopes, bankPairs } from './k4-bluhandXY'

function bank(names: Record<number, string>): string[] {
  const arr: string[] = []
  for (let i = 0; i < 16; i++) arr.push(names[i + 1] || '')
  return arr
}

describe('bankPairs', () => {
  it('pairs Auto Filter frequency and resonance', () => {
    expect(bankPairs(bank({ 1: 'Frequency', 2: 'Resonance' }))).toEqual([1])
  })

  it('matches whole words, case-insensitively', () => {
    expect(bankPairs(bank({ 3: '1 FREQ A', 4: '1 Q A' }))).toEqual([3])
    // "Quality" is not the word "Q"; "Xfade" is not "X"
    expect(bankPairs(bank({ 1: 'Cutoff', 2: 'Quality' }))).toEqual([])
    expect(bankPairs(bank({ 1: 'Xfade', 2: 'Y' }))).toEqual([])
  })

  it('is ordered: left side must be on the left', () => {
    expect(bankPairs(bank({ 1: 'Resonance', 2: 'Frequency' }))).toEqual([])
    expect(bankPairs(bank({ 1: 'Y', 2: 'X' }))).toEqual([])
  })

  it('never spans the two rows', () => {
    expect(bankPairs(bank({ 8: 'X', 9: 'Y' }))).toEqual([])
  })

  it('never overlaps', () => {
    // X Y Y: one pad, the third stays a slider
    expect(bankPairs(bank({ 1: 'X', 2: 'Y', 3: 'Y' }))).toEqual([1])
    // two pads side by side
    expect(
      bankPairs(bank({ 1: 'Freq', 2: 'Res', 3: 'Time', 4: 'Feedback' }))
    ).toEqual([1, 3])
  })

  it('ignores empty slots', () => {
    expect(bankPairs(bank({ 2: 'Y' }))).toEqual([])
  })
})

describe('allPairs', () => {
  it('numbers pairs in app space, 16 slots per bank', () => {
    expect(
      allPairs([
        bank({ 1: 'X', 2: 'Y' }),
        bank({}),
        bank({ 5: 'Pan', 6: 'Tilt' }),
      ])
    ).toEqual([1, 37])
  })
})

describe('EQ Eight band pads', () => {
  it("pairs a band's Frequency with its own Gain only", () => {
    const row = (names: string[]) =>
      bankPairs([...names, ...Array(16 - names.length).fill('')])
    expect(
      row(['1 Frequency A', '1 Gain A', '2 Frequency B', '2 Gain B'])
    ).toEqual([1, 3])
    expect(row(['1 Frequency A', '2 Gain A'])).toEqual([])
    expect(row(['1 Frequency A', '1 Gain B'])).toEqual([])
    expect(row(['Filter Freq', 'Gain'])).toEqual([])
  })
})

describe('envelopes', () => {
  const row = (a: string[]) => a.concat(Array(16 - a.length).fill(''))
  it('finds an ADSR quartet with a shared prefix', () => {
    expect(
      bankEnvelopes(row(['Ve Attack', 'Ve Decay', 'Ve Sustain', 'Ve Release']))
    ).toEqual([1])
  })
  it('ignores Time and Level', () => {
    expect(
      bankEnvelopes(
        row(['x', 'Attack Time', 'Decay Time', 'Sustain Level', 'Release Time'])
      )
    ).toEqual([2])
  })
  it('needs the same prefix and the right order', () => {
    expect(
      bankEnvelopes(row(['Ve Attack', 'Fe Decay', 'Ve Sustain', 'Ve Release']))
    ).toEqual([])
    expect(
      bankEnvelopes(row(['Decay', 'Attack', 'Sustain', 'Release']))
    ).toEqual([])
  })
  it('never spans the two rows', () => {
    const n = Array(16).fill('')
    n.splice(5, 4, 'Attack', 'Decay', 'Sustain', 'Release')
    expect(bankEnvelopes(n)).toEqual([])
    n.fill('')
    n.splice(12, 4, 'Attack', 'Decay', 'Sustain', 'Release')
    expect(bankEnvelopes(n)).toEqual([13])
  })
  it("keeps an envelope's slots out of XY pads, in app numbering", () => {
    const b0 = row(['Freq', 'Res'])
    const b1 = row(['Attack', 'Decay', 'Sustain', 'Release', 'Freq', 'Res'])
    expect(allControls([b0, b1])).toEqual({ pairs: [1, 21], envs: [17] })
  })
})

describe('allControls switches', () => {
  const b = ['Attack', 'Decay', 'Sustain', 'Release', 'Freq', 'Res'].concat(
    Array(10).fill('')
  )
  it('envelopes off frees their slots and keeps pads', () => {
    expect(allControls([b], { pairs: true, envs: false })).toEqual({
      pairs: [5],
      envs: [],
    })
  })
  it('pads off keeps envelopes', () => {
    expect(allControls([b], { pairs: false, envs: true })).toEqual({
      pairs: [],
      envs: [1],
    })
  })
})
