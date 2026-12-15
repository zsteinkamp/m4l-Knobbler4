"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deviceParamMapFor = exports.pageName = void 0;
var utils_1 = require("./utils");
var k4_config_1 = require("./k4-config");
var log = (0, utils_1.logFactory)(k4_config_1.default);
var k4_bankTables_1 = require("./k4-bankTables");
// A page's name from its two banks: "Top / Bottom", or their shared stem
// when they're the same thing twice: "Engine A" over "Engine B" (Meld's A
// and B rows), or consecutive numbers ("LFO 1" over "LFO 2").
function pageName(top, bottom) {
    var a = top.lastIndexOf(' ');
    if (a > 0 && a === bottom.lastIndexOf(' ')) {
        var stem = top.slice(0, a);
        var x = top.slice(a + 1);
        var y = bottom.slice(a + 1);
        var pair = (x === 'A' && y === 'B') ||
            (/^\d+$/.test(x) && /^\d+$/.test(y) && +y === +x + 1);
        if (stem === bottom.slice(0, a) && pair)
            return stem;
    }
    return top + ' / ' + bottom;
}
exports.pageName = pageName;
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
    return ret;
}
exports.deviceParamMapFor = deviceParamMapFor;
