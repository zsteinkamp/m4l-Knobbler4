"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deviceParamMapFor = exports.pageNames = exports.pageName = void 0;
var utils_1 = require("./utils");
var k4_config_1 = require("./k4-config");
var log = (0, utils_1.logFactory)(k4_config_1.default);
var k4_bankTables_1 = require("./k4-bankTables");
// A page's name from its two banks: "Top / Bottom", or their shared stem
// when they're the same thing twice, a letter or number apart ("Engine A"
// over "Engine B": "Engine"; "LFO 1" over "LFO 2": "LFO").
function pairParts(top, bottom) {
    var a = top.lastIndexOf(' ');
    if (a <= 0 || a !== bottom.lastIndexOf(' '))
        return null;
    var stem = top.slice(0, a);
    if (stem !== bottom.slice(0, a))
        return null;
    var x = top.slice(a + 1);
    var y = bottom.slice(a + 1);
    var next = (/^[A-Z]$/.test(x) &&
        y.charCodeAt(0) === x.charCodeAt(0) + 1 &&
        y.length === 1) ||
        (/^\d+$/.test(x) && /^\d+$/.test(y) && +y === +x + 1);
    return next ? [stem, x, y] : null;
}
function pageName(top, bottom) {
    var p = pairParts(top, bottom);
    return p ? p[0] : top + ' / ' + bottom;
}
exports.pageName = pageName;
// Every page's name from the device's banks in order (two to a page). Two
// pages that would both shorten to one stem keep their range instead:
// Operator's "Osc A/B" and "Osc C/D".
function pageNames(banks) {
    var out = [];
    var parts = [];
    for (var i = 0; i < banks.length; i += 2) {
        if (i + 1 >= banks.length) {
            out.push(banks[i]);
            parts.push(null);
            continue;
        }
        var p = pairParts(banks[i], banks[i + 1]);
        parts.push(p);
        out.push(p ? p[0] : banks[i] + ' / ' + banks[i + 1]);
    }
    return out.map(function (n, k) {
        var p = parts[k];
        if (!p || out.filter(function (m) { return m === n; }).length < 2)
            return n;
        return p[0] + ' ' + p[1] + '/' + p[2];
    });
}
exports.pageNames = pageNames;
function deviceParamMapFor(deviceName) {
    var table = (0, k4_bankTables_1.bankTable)();
    var BANK_NAME_DICT = table.bankNames;
    var DEVICE_DICT = table.devices;
    var DEVICE_OPTIONS = table.options;
    if (!BANK_NAME_DICT[deviceName]) {
        return null;
    }
    if (BANK_NAME_DICT[deviceName].length !== DEVICE_DICT[deviceName].length) {
        log('oopsie len mismatch ' + deviceName);
        return null;
    }
    var ret = [];
    var options = DEVICE_OPTIONS[deviceName];
    //log('GOT HERE' + deviceName)
    for (var i = 0; i < BANK_NAME_DICT[deviceName].length; i++) {
        if (i % 2 === 0) {
            ret.push({
                name: BANK_NAME_DICT[deviceName][i],
                paramNames: DEVICE_DICT[deviceName][i].slice(),
                optionNames: options ? options[i].slice() : undefined,
                single: true,
            });
        }
        else {
            // odd numbered banks are appended to the prior one because knobbler has
            // 16 sliders and banks are in groups of 8
            var prev = ret[ret.length - 1];
            prev.single = false;
            prev.name = pageName(prev.name, BANK_NAME_DICT[deviceName][i]);
            for (var j = 0; j < DEVICE_DICT[deviceName][i].length; j++) {
                prev.paramNames[8 + j] = DEVICE_DICT[deviceName][i][j];
            }
            if (options) {
                for (var j = 0; j < 8; j++)
                    prev.optionNames[8 + j] = options[i][j];
            }
        }
    }
    var names = pageNames(BANK_NAME_DICT[deviceName]);
    ret.forEach(function (page, k) { return (page.name = names[k]); });
    return ret;
}
exports.deviceParamMapFor = deviceParamMapFor;
