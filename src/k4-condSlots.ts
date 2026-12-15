// Conditional bank slots, the way Push lays out Simpler: a slot names which
// parameter to show depending on the device's state. Pure — the caller
// supplies a lookup from a control name to its current value.
//
// Slot syntax (deviceBanks.yaml):
//   "A @ cond ; B @ cond ; C"   first case whose condition holds; a case with
//                               no condition always does; none -> empty slot
//   names: "X|Y" fallback alternatives, "-" an empty slot
//   cond:  "Name=Value", "Name!=Value", "Name?" (exists), "Name!?" (doesn't),
//          joined by " && " / " || ", evaluated left to right like Push's
//          if_parameter(...).has_value(...).and_parameter(...) chains.

// Current value of a control as Push names its values ("On", "Classic",
// "Lowpass"), or null when the device has no such control.
export type ControlLookup = (name: string) => string | null

export function isConditionalSlot(slot: string): boolean {
  return slot === '-' || slot.indexOf(' @ ') > -1 || slot.indexOf(' ; ') > -1
}

function clauseHolds(clause: string, lookup: ControlLookup): boolean {
  if (clause.slice(-2) === '!?') return lookup(clause.slice(0, -2)) === null
  if (clause.slice(-1) === '?') return lookup(clause.slice(0, -1)) !== null
  const ne = clause.indexOf('!=')
  if (ne > -1) {
    const v = lookup(clause.slice(0, ne))
    return v !== null && v !== clause.slice(ne + 2)
  }
  const eq = clause.indexOf('=')
  if (eq < 0) return false
  return lookup(clause.slice(0, eq)) === clause.slice(eq + 1)
}

export function condHolds(cond: string, lookup: ControlLookup): boolean {
  // Split into clauses and the operators between them, keeping order.
  const parts = cond.split(/ (&&|\|\|) /)
  let result = clauseHolds(parts[0], lookup)
  for (let i = 1; i < parts.length; i += 2) {
    const next = clauseHolds(parts[i + 1], lookup)
    result = parts[i] === '&&' ? result && next : result || next
  }
  return result
}

// The names ("X|Y") the slot shows right now, or null for an empty slot.
export function resolveSlot(slot: string, lookup: ControlLookup): string {
  const cases = slot.split(' ; ')
  for (let i = 0; i < cases.length; i++) {
    const at = cases[i].indexOf(' @ ')
    const names = at > -1 ? cases[i].slice(0, at) : cases[i]
    if (at > -1 && !condHolds(cases[i].slice(at + 3), lookup)) continue
    return names === '-' || names === '' ? null : names
  }
  return null
}

// Every name ("X|Y" split) any case of the slot can show, whatever the state.
export function slotNames(slot: string): string[] {
  const out: string[] = []
  slot.split(' ; ').forEach((c) => {
    const at = c.indexOf(' @ ')
    const names = at > -1 ? c.slice(0, at) : c
    if (names === '-' || names === '') return
    names.split('|').forEach((n) => {
      if (out.indexOf(n) < 0) out.push(n)
    })
  })
  return out
}

// Every control name a slot's conditions read, so the caller can watch them.
export function condNames(slot: string): string[] {
  const out: string[] = []
  const cases = slot.split(' ; ')
  for (let i = 0; i < cases.length; i++) {
    const at = cases[i].indexOf(' @ ')
    if (at < 0) continue
    const parts = cases[i].slice(at + 3).split(/ (?:&&|\|\|) /)
    for (let j = 0; j < parts.length; j++) {
      const name = parts[j].replace(/(!=|=).*$/, '').replace(/!?\?$/, '')
      if (out.indexOf(name) < 0) out.push(name)
    }
  }
  return out
}
