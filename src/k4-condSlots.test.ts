import { describe, it, expect } from 'vitest'
import { condHolds, condNames, resolveSlot } from './k4-condSlots'

const state = (values: Record<string, string>) => (name: string) =>
  name in values ? values[name] : null

describe('resolveSlot', () => {
  const slot =
    'Ve Release @ Multi Sample=On ; Fade In @ Mode=One-Shot ; Nudge @ Mode=Slicing ; S Start @ Mode=Classic'

  it('takes the first case whose condition holds', () => {
    expect(
      resolveSlot(slot, state({ 'Multi Sample': 'Off', Mode: 'Classic' }))
    ).toBe('S Start')
    expect(
      resolveSlot(slot, state({ 'Multi Sample': 'On', Mode: 'Classic' }))
    ).toBe('Ve Release')
    expect(
      resolveSlot(slot, state({ 'Multi Sample': 'Off', Mode: 'One-Shot' }))
    ).toBe('Fade In')
  })

  it('is empty when no case holds', () => {
    expect(resolveSlot(slot, state({ 'Multi Sample': 'Off' }))).toBe(null)
  })

  it('treats a case without a condition as always true', () => {
    expect(resolveSlot('L Rate @ L Sync=Free ; L Sync Rate', state({}))).toBe(
      'L Sync Rate'
    )
    expect(
      resolveSlot(
        'L Rate @ L Sync=Free ; L Sync Rate',
        state({ 'L Sync': 'Free' })
      )
    ).toBe('L Rate')
  })

  it('reads "-" as an empty slot, and plain names as themselves', () => {
    expect(resolveSlot('-', state({}))).toBe(null)
    expect(
      resolveSlot('- @ Multi Sample=On ; Zoom', state({ 'Multi Sample': 'On' }))
    ).toBe(null)
    expect(resolveSlot('Gain|Input Gain', state({}))).toBe('Gain|Input Gain')
  })

  it('keeps names that contain a slash', () => {
    expect(
      resolveSlot(
        'Filter Circuit - LP/HP @ Filter Type=Lowpass ; Filter Circuit - BP/NO/Morph',
        state({ 'Filter Type': 'Bandpass' })
      )
    ).toBe('Filter Circuit - BP/NO/Morph')
  })
})

describe('condHolds', () => {
  it('folds && and || left to right, like Push', () => {
    const cond = 'Env. Type=Volume && Ve Mode=Beat || Ve Mode=Sync'
    expect(
      condHolds(cond, state({ 'Env. Type': 'Volume', 'Ve Mode': 'Beat' }))
    ).toBe(true)
    expect(
      condHolds(cond, state({ 'Env. Type': 'Filter', 'Ve Mode': 'Sync' }))
    ).toBe(true)
    expect(
      condHolds(cond, state({ 'Env. Type': 'Filter', 'Ve Mode': 'Beat' }))
    ).toBe(false)
  })

  it('checks existence and inequality', () => {
    expect(condHolds('Filter Type?', state({ 'Filter Type': 'Lowpass' }))).toBe(
      true
    )
    expect(condHolds('Filter Type?', state({}))).toBe(false)
    expect(condHolds('Filter Type!?', state({}))).toBe(true)
    expect(condHolds('Mode!=Classic', state({ Mode: 'Slicing' }))).toBe(true)
    expect(condHolds('Mode!=Classic', state({}))).toBe(false)
  })
})

describe('condNames', () => {
  it('lists every control a slot reads', () => {
    expect(
      condNames(
        'Ve Retrig @ Env. Type=Volume && Ve Mode=Beat || Ve Mode=Sync ; Ve Loop @ Ve Mode=Loop ; X @ Filter Res? ; Y'
      )
    ).toEqual(['Env. Type', 'Ve Mode', 'Filter Res'])
  })
})
