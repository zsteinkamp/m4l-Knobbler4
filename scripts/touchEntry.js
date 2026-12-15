// Max's autowatch reloads the device's code only when the ENTRY file
// (Project/knobbler.js) changes; a module it requires (deviceParams.js after a
// layout edit, k4-controls.js, ...) can change without it, and the running
// device keeps the old code. Watch Project/ and rewrite knobbler.js (same
// bytes, new modify event) whenever another of its modules changes. Runs in
// `yarn dev` beside tsc --watch.
//
// A reloaded entry runs no init() (Max calls none), so the device would
// receive but send nothing. After the reload, send it /btnRefresh, the same
// refresh the app's button runs. Done from here, not from the device: the
// device can't tell a code reload from being dropped on a track, and any Live
// API call before live.thisdevice fires logs "Live API is not initialized".
// The device listens on K4_PORT (2346) on the Mac, which the container
// reaches as host.docker.internal (K4_HOST).
const fs = require('fs')
const path = require('path')
const dgram = require('dgram')

const dir = path.join(__dirname, '..', 'Project')
const entry = path.join(dir, 'knobbler.js')
// Not part of the [v8] entry: node.script's own bundle.
const IGNORE = ['knobbler.js', 'k4-advertise.js']
const HOST = process.env.K4_HOST || 'host.docker.internal'
const PORT = parseInt(process.env.K4_PORT || '2346')

// "/btnRefresh" with no arguments: address and an empty type tag, each
// null-terminated and padded to 4 bytes.
function oscBare(address) {
  const str = (s) => {
    const b = Buffer.from(s, 'utf8')
    return Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))])
  }
  return Buffer.concat([str(address), str(',')])
}

function refresh() {
  const sock = dgram.createSocket('udp4')
  sock.send(oscBare('/btnRefresh'), PORT, HOST, (err) => {
    if (err) console.error('touchEntry: refresh: ' + err.message)
    sock.close()
  })
}

let timer = null
fs.watch(dir, (event, file) => {
  if (!file || !file.endsWith('.js') || IGNORE.indexOf(file) > -1) return
  clearTimeout(timer)
  // tsc emits several files per change: touch once, after it settles.
  timer = setTimeout(() => {
    try {
      fs.writeFileSync(entry, fs.readFileSync(entry))
      console.log('touchEntry: ' + file + ' changed, reloading knobbler.js')
      // Give Max a moment to pick the new file up.
      setTimeout(refresh, 1500)
    } catch (e) {
      console.error('touchEntry: ' + e.message)
    }
  }, 800)
})
console.log('touchEntry: watching ' + dir + ', refreshing ' + HOST + ':' + PORT)
