"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.bankTable = exports.tableAtLeast = exports.tableVersion = exports.setLiveVersion = exports.pickVersion = void 0;
// Which Live version's Push banks Bluhand uses. Push's banks change between
// Live versions (Live 13 renamed many parameters and added devices), so
// deviceParams has one table per major.minor (src/pushBanks/<version>.yaml).
// The running Live's own table wins; otherwise the closest older one, and for a
// Live older than every table, the oldest.
var consts_1 = require("./consts");
var deviceParams_1 = require("./deviceParams");
function parse(v) {
    return v.split('.').map(function (n) { return parseInt(n); });
}
function older(a, b) {
    return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
}
// Pure: the table key for Live major.minor among `keys`.
function pickVersion(keys, major, minor) {
    var live = [major, minor];
    var best = null;
    var oldest = null;
    keys.forEach(function (k) {
        var v = parse(k);
        if (!oldest || older(v, parse(oldest)))
            oldest = k;
        if (older(live, v))
            return;
        if (!best || older(parse(best), v))
            best = k;
    });
    return best || oldest;
}
exports.pickVersion = pickVersion;
var selected = null;
var selectedKey = null;
var forced = null;
// For tests (no Live to ask): use this version's table.
function setLiveVersion(version) {
    forced = version;
    selected = null;
}
exports.setLiveVersion = setLiveVersion;
// Is the table in use for this Live version or newer ("13.0")? Hand-written
// device controls (k4-controls) that changed with a Live version key on this,
// so they always agree with the banks.
function tableVersion() {
    bankTable();
    return selectedKey;
}
exports.tableVersion = tableVersion;
function tableAtLeast(version) {
    bankTable();
    return !older(parse(selectedKey), parse(version));
}
exports.tableAtLeast = tableAtLeast;
function liveVersion() {
    if (typeof LiveAPI === 'undefined')
        return null;
    var app = new LiveAPI(consts_1.noFn, 'live_app');
    if (+app.id === 0)
        return null;
    // @types/maxmsp types LiveAPI.call as void; it returns the result.
    var v = [
        parseInt(app.call('get_major_version')),
        parseInt(app.call('get_minor_version')),
    ];
    return isNaN(v[0]) || isNaN(v[1]) ? null : v;
}
function bankTable() {
    if (selected)
        return selected;
    var keys = Object.keys(deviceParams_1.BANK_TABLES);
    var key;
    if (forced) {
        key = pickVersion(keys, parse(forced)[0], parse(forced)[1]);
    }
    else {
        var v = liveVersion();
        // Unknown Live: the newest table.
        key = v ? pickVersion(keys, v[0], v[1]) : pickVersion(keys, 999, 0);
    }
    selected = deviceParams_1.BANK_TABLES[key];
    selectedKey = key;
    return selected;
}
exports.bankTable = bankTable;
