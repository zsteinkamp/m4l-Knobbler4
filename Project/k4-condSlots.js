"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.condNames = exports.slotNames = exports.resolveSlot = exports.condHolds = exports.isConditionalSlot = void 0;
function isConditionalSlot(slot) {
    return slot === '-' || slot.indexOf(' @ ') > -1 || slot.indexOf(' ; ') > -1;
}
exports.isConditionalSlot = isConditionalSlot;
function clauseHolds(clause, lookup) {
    if (clause.slice(-2) === '!?')
        return lookup(clause.slice(0, -2)) === null;
    if (clause.slice(-1) === '?')
        return lookup(clause.slice(0, -1)) !== null;
    var ne = clause.indexOf('!=');
    if (ne > -1) {
        var v = lookup(clause.slice(0, ne));
        return v !== null && v !== clause.slice(ne + 2);
    }
    var eq = clause.indexOf('=');
    if (eq < 0)
        return false;
    return lookup(clause.slice(0, eq)) === clause.slice(eq + 1);
}
function condHolds(cond, lookup) {
    // Split into clauses and the operators between them, keeping order.
    var parts = cond.split(/ (&&|\|\|) /);
    var result = clauseHolds(parts[0], lookup);
    for (var i = 1; i < parts.length; i += 2) {
        var next = clauseHolds(parts[i + 1], lookup);
        result = parts[i] === '&&' ? result && next : result || next;
    }
    return result;
}
exports.condHolds = condHolds;
// The names ("X|Y") the slot shows right now, or null for an empty slot.
function resolveSlot(slot, lookup) {
    var cases = slot.split(' ; ');
    for (var i = 0; i < cases.length; i++) {
        var at = cases[i].indexOf(' @ ');
        var names = at > -1 ? cases[i].slice(0, at) : cases[i];
        if (at > -1 && !condHolds(cases[i].slice(at + 3), lookup))
            continue;
        return names === '-' || names === '' ? null : names;
    }
    return null;
}
exports.resolveSlot = resolveSlot;
// Every name ("X|Y" split) any case of the slot can show, whatever the state.
function slotNames(slot) {
    var out = [];
    slot.split(' ; ').forEach(function (c) {
        var at = c.indexOf(' @ ');
        var names = at > -1 ? c.slice(0, at) : c;
        if (names === '-' || names === '')
            return;
        names.split('|').forEach(function (n) {
            if (out.indexOf(n) < 0)
                out.push(n);
        });
    });
    return out;
}
exports.slotNames = slotNames;
// Every control name a slot's conditions read, so the caller can watch them.
function condNames(slot) {
    var out = [];
    var cases = slot.split(' ; ');
    for (var i = 0; i < cases.length; i++) {
        var at = cases[i].indexOf(' @ ');
        if (at < 0)
            continue;
        var parts = cases[i].slice(at + 3).split(/ (?:&&|\|\|) /);
        for (var j = 0; j < parts.length; j++) {
            var name = parts[j].replace(/(!=|=).*$/, '').replace(/!?\?$/, '');
            if (out.indexOf(name) < 0)
                out.push(name);
        }
    }
    return out;
}
exports.condNames = condNames;
