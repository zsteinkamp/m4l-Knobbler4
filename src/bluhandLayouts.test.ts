import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import yaml from 'js-yaml'
import { controlNamesFor } from './k4-controls'

// Bluhand's own layouts against every audited Live version's parameters
// (src/bluhandLayouts/README.md).
const dir = path.join(__dirname, 'bluhandLayouts')
const paramsDir = path.join(__dirname, 'liveParams')

const layouts = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.yaml'))
  .map((f) => ({
    device: f.replace(/\.yaml$/, ''),
    l: yaml.load(fs.readFileSync(path.join(dir, f), 'utf8')) as any,
  }))
const versions = fs
  .readdirSync(paramsDir)
  .filter((f) => f.endsWith('.yaml'))
  .map((f) => ({
    version: f.replace(/\.yaml$/, ''),
    params: dedupe(
      yaml.load(fs.readFileSync(path.join(paramsDir, f), 'utf8')) as any
    ),
  }))

// A repeated display name is reached as "Name#2", "Name#3", as the device's
// name lookup does (k4-bluhandBanks getParamNameToIdx).
function dedupe(all: Record<string, string[]>) {
  for (const d of Object.keys(all)) {
    const seen: Record<string, number> = {}
    all[d] = all[d].map((p) => {
      const [name, ...rest] = p.split(' | ')
      const k = name.trim()
      const n = (seen[k] = (seen[k] || 0) + 1)
      return n === 1 ? p : [k + '#' + n, ...rest].join(' | ')
    })
  }
  return all
}

// A slot's cases: [name, guard] where guard is the case's "Name?" existence
// conditions (a case that only applies where its parameter exists). Names
// compare trimmed: Live has some with a trailing space (Operator's 'A Fix On ').
function cases(slot: string) {
  return slot.split(' ; ').map((c) => {
    const at = c.indexOf(' @ ')
    const name = (at > -1 ? c.slice(0, at) : c).trim()
    const cond = at > -1 ? c.slice(at + 3) : ''
    const exists = (cond.match(/[^&|]+\?(?=\s|$)/g) || []).map((x) =>
      x.trim().replace(/\?$/, '')
    )
    return { name, exists }
  })
}

for (const { device, l } of layouts) {
  describe(device, () => {
    const banks: string[][] = Object.values(l.banks)
    const omit: string[] = l.omit || []

    it('repeats nothing on a page', () => {
      for (let p = 0; p < banks.length; p += 2) {
        const page = banks[p].concat(banks[p + 1] || [])
        const seen: Record<string, number> = {}
        page.forEach((slot, i) => {
          for (const { name } of cases(slot)) {
            if (name === '-') continue
            expect(
              seen[name],
              `"${name}" twice on page ${p / 2 + 1}`
            ).toSatisfy((v: number) => v === undefined || v === i)
            seen[name] = i
          }
        })
      }
    })

    for (const { version, params } of versions) {
      const list: string[] = params[device]
      if (!list) continue
      const known = new Set<string>(controlNamesFor(device))
      list.forEach((p) => p.split(' | ').forEach((n) => known.add(n.trim())))

      it(`names only what Live ${version} has`, () => {
        const unknown: string[] = []
        for (const slot of banks.flat()) {
          for (const { name, exists } of cases(slot)) {
            if (name === '-' || known.has(name)) continue
            if (exists.includes(name)) continue // guarded: absent here is fine
            unknown.push(name)
          }
        }
        expect(unknown).toEqual([])
      })

      it(`shows or omits every parameter of Live ${version}`, () => {
        const shown = new Set<string>(omit.concat('Device On'))
        banks.flat().forEach((s) => cases(s).forEach((c) => shown.add(c.name)))
        const missing = list.filter(
          (p) => !p.split(' | ').some((n) => shown.has(n.trim()))
        )
        expect(missing).toEqual([])
      })
    }
  })
}
