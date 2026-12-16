// Auto XY for bluhand: two adjacent parameters whose names form a known
// pairing (Frequency + Resonance, X + Y, ...) are shown in the app as one XY
// pad. Pure matching; k4-bluhand feeds it each bank's parameter names and sends
// the result as /bxyPairs. Owns no Max I/O.
//
// The list is deliberately fixed — no per-user overrides. A missing pairing is
// a device release, and the whole feature can be turned off (setting autoXY).
//
// Matching is case-insensitive on whole WORDS of the parameter name, so "Freq"
// matches "Filter Freq" and "1 Freq A" but not "Frequency" (list both).

export const SLOTS_PER_BANK = 16
const SLOTS_PER_ROW = 8

// [left words, right words]: the left parameter must contain one of the left
// words and the parameter immediately to its right one of the right words.
export const XY_PAIRINGS: [string[], string[]][] = [
  [
    ['freq', 'frequency', 'cutoff'],
    ['res', 'reso', 'resonance', 'q'],
  ],
  [['x'], ['y']],
  [['pan'], ['tilt']],
  [['time'], ['feedback']],
]

function words(name: string): string[] {
  return (name || '').toLowerCase().split(/[^a-z0-9]+/)
}

function hasWord(name: string, wanted: string[]): boolean {
  const w = words(name)
  for (let i = 0; i < wanted.length; i++) {
    if (w.indexOf(wanted[i]) !== -1) return true
  }
  return false
}

// Exact pairs by name pattern: EQ Eight's "N Frequency A" + "N Gain A" (the
// same band and channel), placed as an XY pad like a band in Live's display.
// Not a general Frequency + Gain word pairing, which would join unrelated
// knobs on other devices.
const EQ8_FREQ = /^(\d) Frequency ([AB])$/
const EQ8_GAIN = /^(\d) Gain ([AB])$/
function isExactPairing(left: string, right: string): boolean {
  const f = EQ8_FREQ.exec(left.trim())
  const g = EQ8_GAIN.exec(right.trim())
  return !!f && !!g && f[1] === g[1] && f[2] === g[2]
}

function isPairing(left: string, right: string): boolean {
  if (!left || !right) return false
  if (isExactPairing(left, right)) return true
  for (let i = 0; i < XY_PAIRINGS.length; i++) {
    if (hasWord(left, XY_PAIRINGS[i][0]) && hasWord(right, XY_PAIRINGS[i][1])) {
      return true
    }
  }
  return false
}

// Left slots (1-based within the bank) of the pairs in one bank of 16 names;
// an empty name is an empty slot. Pads never overlap and never span the two
// rows of eight, since the app lays a bank out as 2 x 8.
export function bankPairs(names: string[]): number[] {
  const ret: number[] = []
  for (let s = 0; s < SLOTS_PER_BANK - 1; s++) {
    if (s % SLOTS_PER_ROW === SLOTS_PER_ROW - 1) continue
    if (isPairing(names[s], names[s + 1])) {
      ret.push(s + 1)
      s++ // the right half can't start another pad
    }
  }
  return ret
}

// --- Envelopes ---------------------------------------------------------------
// Four adjacent slots in one row named Attack, Decay, Sustain, Release with the
// same prefix ("Ve Attack".."Ve Release", "Env 2 Attack"..) are drawn by the app
// as one envelope control. "Time" and "Level" are ignored, so "Attack Time" and
// "Sustain Level" still match.
const ENV_STAGES = ['attack', 'decay', 'sustain', 'release']
const ENV_IGNORED = ['time', 'level', '']

// The name without its stage word, or null if it lacks that stage.
function envPrefix(name: string, stage: string): string | null {
  const w = words(name)
  const i = w.indexOf(stage)
  if (i === -1) return null
  w.splice(i, 1)
  return w
    .filter(function (x) {
      return ENV_IGNORED.indexOf(x) === -1
    })
    .join(' ')
}

function isEnvelopeAt(names: string[], s: number): boolean {
  let prefix: string | null = null
  for (let i = 0; i < ENV_STAGES.length; i++) {
    const p = envPrefix(names[s + i], ENV_STAGES[i])
    if (p === null) return false
    if (i === 0) prefix = p
    else if (p !== prefix) return false
  }
  return true
}

// First slots (1-based within the bank) of the envelopes in one bank.
export function bankEnvelopes(names: string[]): number[] {
  const ret: number[] = []
  for (let s = 0; s + 3 < SLOTS_PER_BANK; s++) {
    if ((s % SLOTS_PER_ROW) + 3 >= SLOTS_PER_ROW) continue
    if (isEnvelopeAt(names, s)) {
      ret.push(s + 1)
      s += 3
    }
  }
  return ret
}

// Envelopes and pads for every bank, numbered the way the app numbers bluhand
// slots: bank k (0-based) owns 16k+1..16k+16. So the app needs no bank
// translation for these messages, and every bank page has its controls before
// it is first shown. An envelope's slots never also form a pad.
// Either kind can be switched off (the autoXY and autoEnv settings); with
// envelopes off their slots are free to form pads.
export function allControls(
  bankNames: string[][],
  want: { pairs: boolean; envs: boolean } = { pairs: true, envs: true }
): {
  pairs: number[]
  envs: number[]
} {
  const pairs: number[] = []
  const envs: number[] = []
  bankNames.forEach(function (names, k) {
    const free = names.slice()
    ;(want.envs ? bankEnvelopes(names) : []).forEach(function (s) {
      envs.push(k * SLOTS_PER_BANK + s)
      for (let i = 0; i < 4; i++) free[s - 1 + i] = ''
    })
    ;(want.pairs ? bankPairs(free) : []).forEach(function (s) {
      pairs.push(k * SLOTS_PER_BANK + s)
    })
  })
  return { pairs, envs }
}

export function allPairs(bankNames: string[][]): number[] {
  return allControls(bankNames).pairs
}
