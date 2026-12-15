"use strict";
// Pure bank-layout computation for bluhand. Given a device's parameter ids,
// its class name, and a LiveAPI handle to the device, produces the rows of
// parameter indices that each bluhand "bank" page displays. Imported by
// k4-bluhand (the [v8] entry); owns no Max I/O or observers.
var __spreadArray = (this && this.__spreadArray) || function (to, from, pack) {
    if (pack || arguments.length === 2) for (var i = 0, l = from.length, ar; i < l; i++) {
        if (ar || !(i in from)) {
            if (!ar) ar = Array.prototype.slice.call(from, 0, i);
            ar[i] = from[i];
        }
    }
    return to.concat(ar || Array.prototype.slice.call(from));
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getBankParamArr = exports.conditionProps = exports.conditionParamIds = exports.sampleIdOf = exports.pageNames = exports.pageName = void 0;
var consts_1 = require("./consts");
var k4_deviceParamMaps_1 = require("./k4-deviceParamMaps");
Object.defineProperty(exports, "pageName", { enumerable: true, get: function () { return k4_deviceParamMaps_1.pageName; } });
Object.defineProperty(exports, "pageNames", { enumerable: true, get: function () { return k4_deviceParamMaps_1.pageNames; } });
var k4_bankTables_1 = require("./k4-bankTables");
var deviceParams_1 = require("./deviceParams");
var k4_controls_1 = require("./k4-controls");
var k4_condSlots_1 = require("./k4-condSlots");
// Keyed by `${deviceId}_${paramCount}` — NOT device id alone. A device's
// parameter list can change in place (e.g. enabling Simpler's filter exposes
// the filter params), which shifts both names and indices; folding the count
// into the key rebuilds the map instead of serving a stale one.
var nameLookupCache = {};
var lookupApi = null;
function getLookupApi() {
    if (!lookupApi) {
        lookupApi = new LiveAPI(consts_1.noFn, 'live_set');
    }
    return lookupApi;
}
var sampleApi = null;
// The id of a Simpler's (or any device's) sample, or 0. get() returns ['id', n].
function sampleIdOf(deviceObj) {
    var raw = deviceObj.get('sample');
    return raw && raw.length > 1 ? parseInt(String(raw[1])) || 0 : 0;
}
exports.sampleIdOf = sampleIdOf;
// Value of a property control as Push names it: its enum label, or its number.
function propValueString(c, deviceObj) {
    var api = deviceObj;
    if (c.on === 'sample') {
        var sampleId = sampleIdOf(deviceObj);
        if (!sampleId)
            return null;
        if (!sampleApi)
            sampleApi = new LiveAPI(consts_1.noFn, '');
        sampleApi.id = sampleId;
        api = sampleApi;
    }
    var raw = parseFloat(String(api.get(c.prop)));
    if (isNaN(raw))
        return null;
    c = (0, k4_controls_1.withItems)(c, api);
    if (c.items) {
        var k = (0, k4_controls_1.enumIndex)(c, raw);
        return k < 0 ? null : c.items[k];
    }
    return String(raw);
}
// A parameter's value as its display item ("On", "Lowpass", "Free"), or its
// number for a continuous one.
function paramValueString(paramId) {
    var api = getLookupApi();
    api.id = paramId;
    var value = parseFloat(String(api.get('value')));
    if (String(api.get('is_quantized')) === '1') {
        var items = api.get('value_items');
        var item = items[Math.round(value)];
        if (item !== undefined)
            return String(item);
    }
    return String(value);
}
function controlLookup(deviceType, deviceObj, paramIds, paramNameToIdx, selector) {
    return function (name) {
        var c = (0, k4_controls_1.controlFor)(deviceType, name);
        if (c) {
            if (c.kind === 'selector')
                return selector(name, c.items);
            return propValueString(c, deviceObj);
        }
        var idx = paramNameToIdx[(0, k4_controls_1.paramNameFor)(deviceType, name)];
        if (idx === undefined || !paramIds[idx])
            return null;
        return paramValueString(paramIds[idx]);
    };
}
function getMaxBanksParamArr(bankCount, deviceObj) {
    var rawBanks = [];
    for (var i = 0; i < bankCount; i++) {
        var bankName = deviceObj.call('get_bank_name', i);
        var bankParams = deviceObj.call('get_bank_parameters', i);
        rawBanks.push({ name: bankName, paramIdxArr: bankParams });
    }
    var ret = [];
    for (var i = 0; rawBanks[i]; i++) {
        var oddBank = rawBanks[i];
        var evenBank = rawBanks[++i];
        if (oddBank && evenBank) {
            ret.push({
                name: (0, k4_deviceParamMaps_1.pageName)(oddBank.name, evenBank.name),
                paramIdxArr: __spreadArray(__spreadArray([], oddBank.paramIdxArr, true), evenBank.paramIdxArr, true),
            });
        }
        else {
            ret.push(oddBank);
        }
    }
    var names = (0, k4_deviceParamMaps_1.pageNames)(rawBanks.map(function (b) { return b.name; }));
    ret.forEach(function (page, k) { return (page.name = names[k]); });
    return ret;
}
function getBasicParamArr(paramIds) {
    var ret = [];
    var currBank = 0;
    var blankRow = function () {
        return {
            name: 'Page ' + ++currBank,
            paramIdxArr: [],
        };
    };
    var currRow = null;
    var idx = 0;
    paramIds.forEach(function (paramId) {
        // set up a new row for the first one
        if (idx % 16 === 0) {
            if (currRow) {
                ret.push(currRow);
            }
            currRow = blankRow();
        }
        if (paramId === 0) {
            // special case filler
            currRow.paramIdxArr.push(-1);
        }
        else {
            currRow.paramIdxArr.push(idx + 1);
            idx++; // only increment here
        }
    });
    if (currRow) {
        ret.push(currRow);
    }
    else {
        ret.push(blankRow());
    }
    return ret;
}
// cache id to name mapping because it is super slow with giant devices like
// Operator and honestly it should just be a compile-time step of the data
// files that need this information.
function getParamNameToIdx(deviceObj, paramIds) {
    var lookupCacheKey = deviceObj.id + '_' + paramIds.length;
    var paramNameToIdx = nameLookupCache[lookupCacheKey];
    if (!paramNameToIdx) {
        paramNameToIdx = {};
        var param_1 = getLookupApi();
        var seen_1 = {};
        paramIds.forEach(function (paramId, idx) {
            if (paramId <= 0) {
                return;
            }
            param_1.id = paramId;
            // A few devices repeat a display name (Corpus has two "Width"s,
            // Transient Shaper two "S/C Gain"s). The first keeps the plain name and
            // later ones are "Width#2", "Width#3", so a layout can reach each.
            var name = param_1.get('name').toString();
            var n = (seen_1[name] = (seen_1[name] || 0) + 1);
            paramNameToIdx[n === 1 ? name : name + '#' + n] = idx;
            // Push names some devices' parameters by their original (internal)
            // name, e.g. Meld's "MeldVoice_EngineA_Oscillator_Macro1" for "A Osc
            // Shape". A display name wins where the two collide.
            var orig = String(param_1.get('original_name') || '');
            if (orig && paramNameToIdx[orig] === undefined)
                paramNameToIdx[orig] = idx;
        });
        nameLookupCache[lookupCacheKey] = paramNameToIdx;
    }
    return paramNameToIdx;
}
// Ids of the PARAMETERS a device's conditional slots read (Simpler's "L Sync",
// "Filter Type", ...), for k4-bluhand to observe so the layout follows them.
// Controls (Mode, Warp, ...) are watched separately (conditionProps).
function conditionParamIds(deviceType, deviceObj, paramIds) {
    var deviceParamMap = (0, k4_deviceParamMaps_1.deviceParamMapFor)(deviceType);
    if (!deviceParamMap)
        return [];
    var names = [];
    deviceParamMap.forEach(function (nameBank) {
        nameBank.paramNames.forEach(function (n) {
            if (typeof n !== 'string')
                return;
            (0, k4_condSlots_1.condNames)(n).forEach(function (c) {
                if ((0, k4_controls_1.controlFor)(deviceType, c))
                    return;
                if (names.indexOf(c) < 0)
                    names.push(c);
            });
        });
    });
    if (names.length === 0)
        return [];
    var paramNameToIdx = getParamNameToIdx(deviceObj, paramIds);
    var ids = [];
    names.forEach(function (n) {
        var idx = paramNameToIdx[(0, k4_controls_1.paramNameFor)(deviceType, n)];
        if (idx !== undefined && paramIds[idx])
            ids.push(paramIds[idx]);
    });
    return ids;
}
exports.conditionParamIds = conditionParamIds;
// The property controls a device's slot conditions read, by the object they
// live on, for k4-bluhand to observe (Simpler's Mode on the device, Warp on its
// sample). Selectors aren't here: only Bluhand changes them.
function conditionProps(deviceType) {
    var out = { device: [], sample: [] };
    var deviceParamMap = (0, k4_deviceParamMaps_1.deviceParamMapFor)(deviceType);
    if (!deviceParamMap)
        return out;
    deviceParamMap.forEach(function (nameBank) {
        nameBank.paramNames.forEach(function (n) {
            if (typeof n !== 'string')
                return;
            (0, k4_condSlots_1.condNames)(n).forEach(function (name) {
                var c = (0, k4_controls_1.controlFor)(deviceType, name);
                if (!c || c.kind !== 'prop')
                    return;
                var list = c.on === 'sample' ? out.sample : out.device;
                if (list.indexOf(c.prop) < 0)
                    list.push(c.prop);
            });
        });
    });
    return out;
}
exports.conditionProps = conditionProps;
function firstSelectorItem(name, items) {
    return items[0];
}
// A slot entry is a parameter index (1-based, as `<device> parameters N`
// minus Device On), -1 for an empty slot, or a k4-controls name for a control
// that isn't a parameter.
function getBankParamArr(paramIds, deviceType, deviceObj, selector) {
    if (selector === void 0) { selector = firstSelectorItem; }
    if (deviceParams_1.MAX_DEVICES.indexOf(deviceType) > -1) {
        // Max device, look for live.banks
        var bankCount = deviceObj.call('get_bank_count') || 0;
        if (bankCount > 0) {
            var banks = getMaxBanksParamArr(bankCount, deviceObj);
            // Bank indices count Device On as 0, so `paramIds` (Device On removed)
            // ends at index paramIds.length. Some of Live's own Max devices (Shaper)
            // bank parameters the API doesn't expose — Shaper's banks name indices up
            // to 49 against 14 parameters — and trusting them left most slots empty.
            // Then the banks can't be trusted at all: lay out every parameter instead.
            var valid = banks.every(function (bank) {
                return bank.paramIdxArr.every(function (idx) { return idx <= paramIds.length; });
            });
            if (valid)
                return banks;
        }
    }
    // deviceParamMap is custom or crafted parameter organization
    var deviceParamMap = (0, k4_deviceParamMaps_1.deviceParamMapFor)(deviceType);
    if (!deviceParamMap) {
        // nothing to customize, return the basic array
        return getBasicParamArr(paramIds);
    }
    var paramNameToIdx = getParamNameToIdx(deviceObj, paramIds);
    // A device whose banks use conditional slots, or that has option buttons,
    // is laid out by POSITION, like Push: a slot with nothing to show stays
    // empty instead of closing up (and an option button can take it).
    var positional = (0, k4_bankTables_1.bankTable)().layouts.indexOf(deviceType) > -1 ||
        deviceParamMap.some(function (nameBank) {
            return !!nameBank.optionNames ||
                nameBank.paramNames.some(function (n) { return typeof n === 'string' && (0, k4_condSlots_1.isConditionalSlot)(n); });
        });
    var lookup = positional
        ? controlLookup(deviceType, deviceObj, paramIds, paramNameToIdx, selector)
        : null;
    // One slot's entry: a parameter index, a control name, or -1 for nothing.
    function entryFor(paramName) {
        if (paramName === undefined || paramName === null)
            return -1;
        // can specify a param index instead of a name in the data structure
        if (typeof paramName === 'number')
            return paramName;
        var name = String(paramName);
        if (positional) {
            name = (0, k4_condSlots_1.resolveSlot)(name, lookup);
            if (name === null)
                return -1;
        }
        // can have multiple options pipe-separated (e.g. for meld)
        for (var _i = 0, _a = name.split('|'); _i < _a.length; _i++) {
            var singleName = _a[_i];
            // A control of that name wins over a parameter, as on Push. A
            // read-only one (Multi Sample) is for conditions only.
            var c = (0, k4_controls_1.controlFor)(deviceType, singleName);
            if (c)
                return c.kind === 'selector' || !c.readOnly ? singleName : -1;
            var pIdx = paramNameToIdx[(0, k4_controls_1.paramNameFor)(deviceType, singleName)];
            if (pIdx !== undefined)
                return pIdx + 1;
        }
        // the world of parameters is a complicated one
        return -1;
    }
    // Can this name ever show something on this device (a writable control or
    // a parameter)? Zoom can't: Push-only, nothing in Live behind it.
    function canShow(name) {
        var c = (0, k4_controls_1.controlFor)(deviceType, name);
        if (c)
            return c.kind === 'selector' || !c.readOnly;
        return paramNameToIdx[(0, k4_controls_1.paramNameFor)(deviceType, name)] !== undefined;
    }
    // A slot that is empty in EVERY state of the device. Only those take an
    // option button: a slot that is merely empty right now (Simpler's Loop Fade
    // with Warp on) would otherwise flip between the option and its parameter.
    function alwaysEmpty(paramName) {
        if (paramName === undefined || paramName === null)
            return true;
        if (typeof paramName === 'number')
            return false;
        return !(0, k4_condSlots_1.slotNames)(String(paramName)).some(canShow);
    }
    var ret = [];
    var shown = [];
    // Whether the last page holds only one bank of 8, so another can pair in.
    var lastHalf = false;
    deviceParamMap.forEach(function (nameBank) {
        var options = nameBank.optionNames || [];
        var row = { name: nameBank.name, paramIdxArr: [] };
        // paramNames can be sparse (k4-deviceParamMaps writes the second bank of
        // a pair at 8+), so walk by index.
        var n = Math.max(nameBank.paramNames.length, options.length);
        for (var slot = 0; slot < n; slot++) {
            var entry = entryFor(nameBank.paramNames[slot]);
            // A knob that never shows anything takes the option button above it.
            if (entry === -1 && alwaysEmpty(nameBank.paramNames[slot])) {
                var option = entryFor(options[slot]);
                if (option !== -1 && shown.indexOf(option) < 0)
                    entry = option;
            }
            if (entry === -1 && !positional)
                continue;
            if (entry !== -1)
                shown.push(entry);
            row.paramIdxArr.push(entry);
        }
        // A page of Push-only controls Bluhand can't show (Simpler's Warp page
        // with no sample) would be all empty slots: leave it out.
        if (positional && row.paramIdxArr.every(function (e) { return e === -1; }))
            return;
        ret.push(row);
        lastHalf = !!nameBank.single;
    });
    // Option buttons with no empty slot under them go on Options pages after the
    // banks, closed up. Push's actions (Simpler's Reverse, Wavetable's Add to
    // Matrix) resolve to nothing and drop out.
    var leftover = [];
    deviceParamMap.forEach(function (nameBank) {
        ;
        (nameBank.optionNames || []).forEach(function (name) {
            var e = entryFor(name);
            if (e !== -1 && shown.indexOf(e) < 0 && leftover.indexOf(e) < 0) {
                leftover.push(e);
            }
        });
    });
    // They make banks of 8 like any other (Options, Options 2, ...), paired two
    // to a page, the first one pairing into a last page that has one bank only
    // (Utility: "Main / Options").
    for (var i = 0, k = 1; i < leftover.length; i += 8, k++) {
        var bank = leftover.slice(i, i + 8);
        while (bank.length < 8)
            bank.push(-1);
        var name = k === 1 ? 'Options' : 'Options ' + k;
        if (lastHalf) {
            var page = ret[ret.length - 1];
            while (page.paramIdxArr.length < 8)
                page.paramIdxArr.push(-1);
            page.name += ' / ' + name;
            page.paramIdxArr = page.paramIdxArr.concat(bank);
            lastHalf = false;
        }
        else {
            ret.push({ name: name, paramIdxArr: bank });
            lastHalf = true;
        }
    }
    return ret;
}
exports.getBankParamArr = getBankParamArr;
