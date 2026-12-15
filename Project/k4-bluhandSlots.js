"use strict";
// 16-slot bluhand parameter engine. Replaces the native [poly~ finger 16]
// abstraction: each slot binds to a device parameter (by absolute index,
// following the selected device) and pushes its value/name/automation/quant
// state out over OSC, mirroring knobblerCore's scaling and feedback-suppression
// approach. Driven by k4-bluhand (the [v8] entry) which owns the patcher I/O.
Object.defineProperty(exports, "__esModule", { value: true });
exports.snapshotBank = exports.setColor = exports.getParamId = exports.getControlPath = exports.setDefault = exports.val = exports.setParamIdx = exports.initSlots = exports.setControl = exports.setSelectorHandlers = exports.setControlHost = exports.setDeviceParams = exports.bindOsc = exports.setRenameHandler = exports.NUM_BLU_SLOTS = void 0;
var utils_1 = require("./utils");
var consts_1 = require("./consts");
var k4_controls_1 = require("./k4-controls");
var liveApi_1 = require("./liveApi");
var deviceParam_1 = require("./deviceParam");
exports.NUM_BLU_SLOTS = 16;
var OSC_SUPPRESS_MS = 300;
var INVALID_COLOR = '333333ff';
// --- Live 13 macro steps -----------------------------------------------------
// A Live 13 rack macro reads its target's value text, so a macro mapped to a
// filter type reads "Low Pass"/"High Pass"/… and one shown as a button reads
// "Off"/"On" (probeMacroSteps in deviceParam). Such a macro is reported as a
// quantized slot with those items, and its value travels in MultiButton's
// index encoding, translated here to and from a value inside each step's run.
//
// Probed at bind, and again when the value text emitSlotValue already reads
// isn't the step it should be — a remap or a "Show As Button" switch in Live
// shows on the macro's next value change, at no extra cost per value.
function probeSteps(slot, force) {
    if (force === void 0) { force = false; }
    if (!slot.maybeSteps)
        return null;
    return (0, deviceParam_1.macroSteps)(slot.paramId, function (v) { return (0, utils_1.dequote)(String((0, deviceParam_1.valueString)(slot.valueApi, v))); }, slot.min, slot.max, force);
}
function emitSteps(idx, steps) {
    if (steps)
        emitQuant(idx, steps.items.length, steps.items);
    else
        emitQuant(idx, 0, []);
}
function emitQuant(idx, quantCount, quantItems) {
    (0, utils_1.osc)('/bquant' + idx, quantCount);
    (0, utils_1.osc)('/bquantItems' + idx, quantItems);
}
var slots = [];
var slotColor = INVALID_COLOR;
function emitSlotValue(idx) {
    var slot = slots[idx - 1];
    if (slot.control) {
        if (!slot.binding && slot.allowOscOut)
            emitControlValue(idx);
        return;
    }
    if (slot.binding || !slot.allowOscOut || slot.paramId === 0) {
        return;
    }
    var v = parseFloat(slot.valueApi.get('value'));
    var str = (0, deviceParam_1.valueString)(slot.valueApi, v);
    if (slot.maybeSteps) {
        var text = (0, utils_1.dequote)(String(str));
        var k = slot.steps ? slot.steps.items.indexOf(text) : -1;
        // A dial whose text turned non-numeric, or a step that isn't one of ours:
        // the macro was remapped or switched in Live. Re-probe before telling.
        if (slot.steps ? k < 0 : !(0, deviceParam_1.isNumericLabel)(text)) {
            slot.steps = probeSteps(slot, true);
            emitSteps(idx, slot.steps);
            // Still a dial. Keep watching only while its text is numeric: a
            // non-numeric dial (note names) would otherwise re-probe on every
            // value change. It is probed again at its next bind.
            if (!slot.steps)
                slot.maybeSteps = (0, deviceParam_1.isNumericLabel)(text);
            k = slot.steps ? slot.steps.items.indexOf(text) : -1;
        }
        if (slot.steps) {
            (0, utils_1.osc)('/bval' + idx, (0, deviceParam_1.choiceProp)(Math.max(0, k), slot.steps.items.length));
            (0, utils_1.osc)('/bvalStr' + idx, str);
            return;
        }
    }
    (0, utils_1.osc)('/bval' + idx, (0, deviceParam_1.valueToProp)(v, slot.min, slot.max));
    (0, utils_1.osc)('/bvalStr' + idx, str);
}
function emitSlotName(idx) {
    var slot = slots[idx - 1];
    if (slot.binding || slot.paramId === 0) {
        return;
    }
    (0, utils_1.osc)('/bparam' + idx, (0, utils_1.dequote)(slot.valueApi.get('name')[0]));
}
// Called when a bound parameter is renamed in Live (not on bind), so Auto XY
// can re-pair: renaming two rack macros to "X"/"Y" joins them on the spot.
var onRename = null;
function setRenameHandler(fn) {
    onRename = fn;
}
exports.setRenameHandler = setRenameHandler;
function onSlotNameChange(idx) {
    var slot = slots[idx - 1];
    if (slot.binding || slot.paramId === 0) {
        return;
    }
    emitSlotName(idx);
    if (onRename)
        onRename();
}
function emitSlotAuto(idx) {
    var slot = slots[idx - 1];
    if (slot.binding || slot.paramId === 0) {
        return;
    }
    var st = parseInt(slot.valueApi.get('automation_state'));
    var isEnabled = parseInt(slot.valueApi.get('is_enabled'));
    // bits 0-1: automation state; bit 2 (value 4): parameter disabled
    (0, utils_1.osc)('/bparam' + idx + 'auto', st + (isEnabled ? 0 : 4));
}
// /bkindN: what kind of slot this is, for what the app may do with it. ''
// is a parameter or a mappable control; 'sel' is a selector (Push-only: it
// steers Bluhand's layout, so mapping it to Knobbler would do nothing); 'ro'
// is a read-only control. The app doesn't offer either as a map source.
function emitKind(idx, kind) {
    (0, utils_1.osc)('/bkind' + idx, kind);
}
function emitEmptySlot(idx) {
    emitKind(idx, '');
    (0, utils_1.osc)('/bparam' + idx, '');
    (0, utils_1.osc)('/bparam' + idx + 'auto', 0);
    (0, utils_1.osc)('/bval' + idx, 0);
    (0, utils_1.osc)('/bvalStr' + idx, '');
    (0, utils_1.osc)('/bval' + idx + 'color', INVALID_COLOR);
    (0, utils_1.osc)('/bquant' + idx, 0);
    (0, utils_1.osc)('/bquantItems' + idx, []);
}
function makeValueCb(idx) {
    return function (args) {
        if (args[0] !== slots[idx - 1].valueProp) {
            return;
        }
        emitSlotValue(idx);
    };
}
function makeSlotCb(idx, prop, fn) {
    return function (args) {
        if (args[0] !== prop) {
            return;
        }
        fn(idx);
    };
}
// Wire this module's own utils instance to the orchestrator's OSC sink (ctx.osc),
// called from k4-bluhand.init — require() gives this file a separate utils
// instance, so its osc() must be pointed at the shared batch buffer too.
function bindOsc(fn) {
    (0, utils_1.setOscSink)(fn);
}
exports.bindOsc = bindOsc;
// Parameter IDs of the device the slots currently bind to, indexed exactly as
// `<device> parameters N` is (element 0 is the device on/off). Set by k4-bluhand
// from the id-list read it already does in onParameterChange; empty = no device
// → slots clear.
//
// Binding by id rather than by a `<devicePath> parameters N` path string is what
// keeps this off Max's symbol table: each distinct path interns a permanent
// symbol, and bluhand rebuilds all 16 slots on every device AND bank change, so
// browsing a set used to cost ~16 symbols per (device, bank) visited. `.id =`
// is numeric and interns nothing, and the id list itself comes from a
// non-interning `.get('parameters')`. See CLAUDE.md / k4-symbolTest.
var deviceParamIds = [];
function setDeviceParams(paramIds) {
    deviceParamIds = paramIds || [];
}
exports.setDeviceParams = setDeviceParams;
// --- Controls (k4-controls): properties and selectors ------------------------
// Bluhand binds these like parameters. What it needs from k4-bluhand: the
// device they belong to, and its per-device selector store.
var hostType = '';
var hostDeviceId = 0;
var selectorGet = function () { return 0; };
var selectorSet = consts_1.noFn;
var hostApi = null;
function setControlHost(deviceType, deviceId) {
    hostType = deviceType;
    hostDeviceId = deviceId;
}
exports.setControlHost = setControlHost;
function setSelectorHandlers(get, set) {
    selectorGet = get;
    selectorSet = set;
}
exports.setSelectorHandlers = setSelectorHandlers;
function controlRaw(slot) {
    var c = slot.control;
    return parseFloat(String(slot.valueApi.get(c.prop)));
}
function emitControlValue(idx) {
    var slot = slots[idx - 1];
    var c = slot.control;
    if (c.kind === 'selector') {
        var k = selectorGet(slot.controlName, c.items);
        (0, utils_1.osc)('/bval' + idx, (0, deviceParam_1.choiceProp)(k, c.items.length));
        (0, utils_1.osc)('/bvalStr' + idx, c.items[k]);
        return;
    }
    if (!slot.objId)
        return;
    var raw = controlRaw(slot);
    if (isNaN(raw))
        return;
    if (c.items) {
        var k = (0, k4_controls_1.enumIndex)(c, raw);
        (0, utils_1.osc)('/bval' + idx, (0, deviceParam_1.choiceProp)(Math.max(0, k), c.items.length));
        (0, utils_1.osc)('/bvalStr' + idx, k < 0 ? '' : c.items[k]);
        refreshListSlots(idx);
        return;
    }
    var range = (0, k4_controls_1.propRange)(c, slot.sampleLength);
    (0, utils_1.osc)('/bval' + idx, (0, deviceParam_1.valueToProp)(raw, range[0], range[1]));
    (0, utils_1.osc)('/bvalStr' + idx, c.display === 'gain'
        ? (0, utils_1.dequote)(String(slot.valueApi.call('gain_display_string')))
        : (0, k4_controls_1.formatProp)(c, raw, slot.sampleLength));
}
// A choice made in one control can change another's list (Wavetable's
// category picks which tables its Table control offers): re-bind any other
// slot whose list Live now reports differently.
function refreshListSlots(changed) {
    slots.forEach(function (slot, i) {
        var c = slot.control;
        if (i === changed - 1 || slot.binding || !c || c.kind !== 'prop')
            return;
        if (!c.itemsFrom || !slot.objId)
            return;
        var now = (0, k4_controls_1.withItems)((0, k4_controls_1.controlFor)(hostType, slot.controlName), slot.valueApi);
        if (now && now.items.join('\n') !== c.items.join('\n')) {
            setControl(i + 1, slot.controlName);
        }
    });
}
// Attach the deferred watchers of every slot still waiting for them.
var WATCHER_DELAY_MS = 30;
var watcherTask = new Task(bindWatchers);
function bindWatchers() {
    slots.forEach(function (slot, i) {
        if (!slot.watchersPending)
            return;
        slot.watchersPending = false;
        var pid = slot.paramId;
        if (!pid || slot.control)
            return;
        var idx = i + 1;
        // Attaching fires each callback once with the current value; the guard
        // keeps that from re-emitting (and from re-pairing Auto XY on 'name').
        slot.binding = true;
        slot.nameApi = (0, liveApi_1.ensureObs)(slot.nameApi, pid, makeSlotCb(idx, 'name', onSlotNameChange), 'name');
        slot.autoApi = (0, liveApi_1.ensureObs)(slot.autoApi, pid, makeSlotCb(idx, 'automation_state', emitSlotAuto), 'automation_state');
        slot.stateApi = (0, liveApi_1.ensureObs)(slot.stateApi, pid, makeSlotCb(idx, 'state', emitSlotAuto), 'state');
        slot.binding = false;
    });
}
function parkObservers(slot) {
    slot.watchersPending = false;
    // id 0 rather than teardown — teardown leaks ~6 symbols each (CLAUDE.md)
    if (slot.valueApi)
        slot.valueApi.id = 0;
    if (slot.nameApi)
        slot.nameApi.id = 0;
    if (slot.autoApi)
        slot.autoApi.id = 0;
    if (slot.stateApi)
        slot.stateApi.id = 0;
}
// Bind slot (1-based) to a k4-controls control of the host device.
function setControl(idx, name) {
    var slot = slots[idx - 1];
    var c = (0, k4_controls_1.controlFor)(hostType, name);
    slot.binding = true;
    slot.paramId = 0;
    slot.maybeSteps = false;
    slot.steps = null;
    slot.control = c;
    slot.controlName = name;
    slot.objId = 0;
    slot.sampleLength = 0;
    parkObservers(slot);
    if (!c || !hostDeviceId) {
        slot.control = null;
        slot.binding = false;
        emitEmptySlot(idx);
        return;
    }
    if (c.kind === 'prop') {
        var objId = hostDeviceId;
        if (c.on === 'sample') {
            if (!hostApi)
                hostApi = new LiveAPI(consts_1.noFn, '');
            hostApi.id = hostDeviceId;
            var raw = hostApi.get('sample');
            objId = raw && raw.length > 1 ? parseInt(String(raw[1])) || 0 : 0;
        }
        if (!objId) {
            // A Simpler with no sample: its sample controls have nothing to show.
            slot.control = null;
            slot.binding = false;
            emitEmptySlot(idx);
            return;
        }
        slot.objId = objId;
        slot.valueProp = c.prop;
        slot.valueApi = (0, liveApi_1.ensureObs)(slot.valueApi, objId, makeValueCb(idx), c.prop);
        c = (0, k4_controls_1.withItems)(c, slot.valueApi);
        slot.control = c;
        if (c.on === 'sample') {
            slot.sampleLength = parseFloat(String(slot.valueApi.get('length'))) || 0;
        }
    }
    emitQuant(idx, c.items ? c.items.length : 0, c.items || []);
    (0, utils_1.osc)('/bval' + idx + 'color', slotColor);
    (0, utils_1.osc)('/bparam' + idx, name);
    (0, utils_1.osc)('/bparam' + idx + 'auto', 0);
    emitKind(idx, c.kind === 'selector' ? 'sel' : c.readOnly ? 'ro' : '');
    slot.binding = false;
    emitControlValue(idx);
}
exports.setControl = setControl;
function controlVal(idx, value) {
    var slot = slots[idx - 1];
    var c = slot.control;
    if (c.kind === 'selector') {
        var k = (0, deviceParam_1.propToStep)(value, c.items.length);
        (0, utils_1.osc)('/bval' + idx, (0, deviceParam_1.choiceProp)(k, c.items.length));
        (0, utils_1.osc)('/bvalStr' + idx, c.items[k]);
        selectorSet(slot.controlName, k);
        return;
    }
    if (!slot.objId || c.readOnly)
        return;
    slot.allowOscOut = false;
    slot.suppressTask.cancel();
    slot.suppressTask.schedule(OSC_SUPPRESS_MS);
    if (c.items) {
        slot.valueApi.set(c.prop, (0, k4_controls_1.enumRaw)(c, (0, deviceParam_1.propToStep)(value, c.items.length)));
    }
    else {
        var range = (0, k4_controls_1.propRange)(c, slot.sampleLength);
        var v = (0, deviceParam_1.propToValue)(value, range[0], range[1]);
        slot.valueApi.set(c.prop, c.int ? Math.round(v) : v);
    }
    // Echo the value Live kept (it may clamp), as the parameter path does.
    emitControlValue(idx);
}
function initSlots() {
    if (slots.length) {
        return;
    }
    var _loop_1 = function (i) {
        var slot = {
            valueApi: null,
            nameApi: null,
            autoApi: null,
            stateApi: null,
            paramId: 0,
            min: 0,
            max: 1,
            binding: false,
            allowOscOut: true,
            suppressTask: null,
            maybeSteps: false,
            steps: null,
            control: null,
            controlName: '',
            objId: 0,
            sampleLength: 0,
            valueProp: 'value',
            watchersPending: false,
        };
        // Reuse one suppression Task per slot (cancel() does not free, and val()
        // fires on every inbound OSC value). The LiveAPI observers are created
        // lazily on first valid bind (setParamIdx) with the real, resolvable path
        // — never with a placeholder, which [v8] would log as "invalid path".
        slot.suppressTask = new Task(function () {
            slot.allowOscOut = true;
        });
        slots.push(slot);
    };
    for (var i = 1; i <= exports.NUM_BLU_SLOTS; i++) {
        _loop_1(i);
    }
}
exports.initSlots = initSlots;
// Bind slot (1-based) to a device parameter by absolute index, or clear it
// when paramIdx <= 0. The `binding` guard prevents the observer callbacks --
// which fire synchronously when .path is reassigned -- from emitting with
// stale min/max before the new range has been read.
function setParamIdx(idx, paramIdx) {
    var slot = slots[idx - 1];
    slot.binding = true;
    slot.control = null;
    slot.controlName = '';
    slot.objId = 0;
    var targetId = paramIdx > 0 ? deviceParamIds[paramIdx] || 0 : 0;
    slot.maybeSteps = false;
    slot.steps = null;
    if (!targetId) {
        slot.paramId = 0;
        // A slot last bound to a control has a value observer but no name or
        // automation observer, so park each one that exists.
        parkObservers(slot);
        slot.binding = false;
        emitEmptySlot(idx);
        return;
    }
    // Lazy-create on first bind, re-point (free) thereafter.
    slot.valueProp = 'value';
    slot.valueApi = (0, liveApi_1.ensureObs)(slot.valueApi, targetId, makeValueCb(idx), 'value');
    var pid = (0, liveApi_1.apiId)(slot.valueApi);
    slot.paramId = pid;
    if (pid === 0) {
        slot.binding = false;
        emitEmptySlot(idx);
        return;
    }
    // The name, automation and enabled-state watchers only report LATER
    // changes (the bind reads all three from valueApi), so they're attached just
    // after the bank is bound: re-pointing them was most of a bank switch's cost.
    slot.watchersPending = true;
    watcherTask.cancel();
    watcherTask.schedule(WATCHER_DELAY_MS);
    var meta = (0, deviceParam_1.readParamMeta)(slot.valueApi);
    slot.min = meta.min;
    slot.max = meta.max;
    slot.maybeSteps = !meta.isQuantized && meta.min === 0 && meta.max === 127;
    slot.steps = probeSteps(slot);
    if (slot.steps)
        emitSteps(idx, slot.steps);
    else
        emitQuant(idx, meta.quantCount, meta.quantItems);
    (0, utils_1.osc)('/bval' + idx + 'color', slotColor);
    emitKind(idx, '');
    slot.binding = false;
    emitSlotName(idx);
    emitSlotValue(idx);
    emitSlotAuto(idx);
}
exports.setParamIdx = setParamIdx;
// new value received over OSC (0..1) -> write scaled to the param's range,
// suppressing the resulting value-observer echo back to OSC for a moment.
function val(idx, value) {
    var slot = slots[idx - 1];
    if (slot && slot.control) {
        controlVal(idx, value);
        return;
    }
    if (!slot || slot.paramId === 0) {
        return;
    }
    slot.allowOscOut = false;
    slot.suppressTask.cancel();
    slot.suppressTask.schedule(OSC_SUPPRESS_MS);
    slot.valueApi.set('value', slot.steps
        ? (0, deviceParam_1.stepValue)(slot.steps, (0, deviceParam_1.propToStep)(value, slot.steps.items.length))
        : (0, deviceParam_1.propToValue)(value, slot.min, slot.max));
    // read the value back (not the value we wrote) because some params round and
    // would report the wrong string for the value we set
    (0, utils_1.osc)('/bvalStr' + idx, (0, deviceParam_1.valueString)(slot.valueApi, parseFloat(slot.valueApi.get('value'))));
}
exports.val = val;
function setDefault(idx) {
    var slot = slots[idx - 1];
    if (slot && slot.control) {
        var c = slot.control;
        if (c.kind === 'prop' && c.default !== undefined && !c.readOnly) {
            // a marker's default is a fraction of the sample
            var v = c.display === 'marker' ? c.default * slot.sampleLength : c.default;
            slot.valueApi.set(c.prop, c.int ? Math.round(v) : v);
        }
        return;
    }
    if (!slot || slot.paramId === 0) {
        return;
    }
    slot.valueApi.set('value', parseFloat(slot.valueApi.get('default_value')));
}
exports.setDefault = setDefault;
// The Knobbler-mappable path of a slot bound to a property control
// ("<device path> ctl <name>", see knobblerCore Control slots), or ''.
function getControlPath(idx) {
    var slot = slots[idx - 1];
    if (!slot || !slot.control || slot.control.kind !== 'prop')
        return '';
    if (slot.control.readOnly || !hostDeviceId)
        return '';
    if (!hostApi)
        hostApi = new LiveAPI(consts_1.noFn, '');
    hostApi.id = hostDeviceId;
    var devicePath = String(hostApi.unquotedpath || '');
    return devicePath ? devicePath + ' ctl ' + slot.controlName : '';
}
exports.getControlPath = getControlPath;
function getParamId(idx) {
    var slot = slots[idx - 1];
    return slot ? slot.paramId : 0;
}
exports.getParamId = getParamId;
// Apply a single color (8-char hex, e.g. "a1b2c3ff") to every bound slot.
function setColor(colorVal) {
    slotColor = (0, utils_1.colorToString)(colorVal).toLowerCase() + 'ff';
    for (var i = 1; i <= exports.NUM_BLU_SLOTS; i++) {
        if (slots[i - 1].paramId !== 0 || slots[i - 1].control) {
            (0, utils_1.osc)('/bval' + i + 'color', slotColor);
        }
    }
}
exports.setColor = setColor;
// --- Bank prefetch -------------------------------------------------------------
// What the slots WOULD send for a bank that isn't bound, read once with no
// observers, so the app can fill that bank's page before the user switches to
// it (k4-bluhand sends these as /bPrefetch). Keys are device slot addresses, as
// the bound slots send them; values as the app caches them (quantItems as a
// JSON string). A slot that can't be read is left out, not blanked.
var snapApi = null;
function snapshotBank(entries) {
    if (!snapApi)
        snapApi = new LiveAPI(consts_1.noFn, '');
    var out = {};
    for (var i = 0; i < exports.NUM_BLU_SLOTS; i++) {
        var idx = i + 1;
        var entry = i < entries.length ? entries[i] : -1;
        try {
            if (typeof entry === 'string')
                snapControl(out, idx, entry);
            else
                snapParam(out, idx, entry);
        }
        catch (e) {
            // leave this slot to the live bind
        }
    }
    return out;
}
exports.snapshotBank = snapshotBank;
function snapEmpty(out, idx) {
    out['/bkind' + idx] = '';
    out['/bparam' + idx] = '';
    out['/bparam' + idx + 'auto'] = 0;
    out['/bval' + idx] = 0;
    out['/bvalStr' + idx] = '';
    out['/bval' + idx + 'color'] = INVALID_COLOR;
    out['/bquant' + idx] = 0;
    out['/bquantItems' + idx] = '[]';
}
function snapFields(out, idx, name, kind, items, prop, str, auto) {
    out['/bkind' + idx] = kind;
    out['/bparam' + idx] = name;
    out['/bparam' + idx + 'auto'] = auto;
    out['/bval' + idx] = prop;
    out['/bvalStr' + idx] = str;
    out['/bval' + idx + 'color'] = slotColor;
    out['/bquant' + idx] = items.length;
    out['/bquantItems' + idx] = JSON.stringify(items);
}
function snapParam(out, idx, paramIdx) {
    var id = paramIdx > 0 ? deviceParamIds[paramIdx] || 0 : 0;
    if (!id)
        return snapEmpty(out, idx);
    snapApi.id = id;
    if ((0, liveApi_1.apiId)(snapApi) === 0)
        return snapEmpty(out, idx);
    var meta = (0, deviceParam_1.readParamMeta)(snapApi);
    var v = parseFloat(snapApi.get('value'));
    var str = String((0, deviceParam_1.valueString)(snapApi, v));
    var auto = parseInt(snapApi.get('automation_state')) +
        (parseInt(snapApi.get('is_enabled')) ? 0 : 4);
    var name = (0, utils_1.dequote)(snapApi.get('name')[0]);
    var maybeSteps = !meta.isQuantized && meta.min === 0 && meta.max === 127;
    var steps = maybeSteps
        ? (0, deviceParam_1.macroSteps)(id, function (x) { return (0, utils_1.dequote)(String((0, deviceParam_1.valueString)(snapApi, x))); }, meta.min, meta.max)
        : null;
    if (steps) {
        var k = Math.max(0, steps.items.indexOf((0, utils_1.dequote)(str)));
        snapFields(out, idx, name, '', steps.items, (0, deviceParam_1.choiceProp)(k, steps.items.length), str, auto);
        return;
    }
    snapFields(out, idx, name, '', meta.quantItems, (0, deviceParam_1.valueToProp)(v, meta.min, meta.max), str, auto);
}
function snapControl(out, idx, name) {
    var c = (0, k4_controls_1.controlFor)(hostType, name);
    if (!c || !hostDeviceId)
        return snapEmpty(out, idx);
    if (c.kind === 'selector') {
        var k = selectorGet(name, c.items);
        snapFields(out, idx, name, 'sel', c.items, (0, deviceParam_1.choiceProp)(k, c.items.length), c.items[k], 0);
        return;
    }
    var objId = hostDeviceId;
    if (c.on === 'sample') {
        snapApi.id = hostDeviceId;
        var raw_1 = snapApi.get('sample');
        objId = raw_1 && raw_1.length > 1 ? parseInt(String(raw_1[1])) || 0 : 0;
    }
    if (!objId)
        return snapEmpty(out, idx);
    snapApi.id = objId;
    c = (0, k4_controls_1.withItems)(c, snapApi);
    var sampleLength = c.on === 'sample' ? parseFloat(String(snapApi.get('length'))) || 0 : 0;
    var raw = parseFloat(String(snapApi.get(c.prop)));
    if (isNaN(raw))
        return;
    var kind = c.readOnly ? 'ro' : '';
    if (c.items) {
        var k = (0, k4_controls_1.enumIndex)(c, raw);
        snapFields(out, idx, name, kind, c.items, (0, deviceParam_1.choiceProp)(Math.max(0, k), c.items.length), k < 0 ? '' : c.items[k], 0);
        return;
    }
    var range = (0, k4_controls_1.propRange)(c, sampleLength);
    snapFields(out, idx, name, kind, [], (0, deviceParam_1.valueToProp)(raw, range[0], range[1]), c.display === 'gain'
        ? (0, utils_1.dequote)(String(snapApi.call('gain_display_string')))
        : (0, k4_controls_1.formatProp)(c, raw, sampleLength), 0);
}
