// Max's autowatch reloads the device's code only when the ENTRY file
// (Project/knobbler.js) changes; a module it requires (deviceParams.js after a
// layout edit, k4-controls.js, ...) can change without it, and the running
// device keeps the old code. Watch Project/ and rewrite knobbler.js (same
// bytes, new modify event) whenever another of its modules changes. Runs in
// `yarn dev` beside tsc --watch.
const fs = require('fs')
const path = require('path')

const dir = path.join(__dirname, '..', 'Project')
const entry = path.join(dir, 'knobbler.js')
// Not part of the [v8] entry: node.script's own bundle.
const IGNORE = ['knobbler.js', 'k4-advertise.js']

let timer = null
fs.watch(dir, (event, file) => {
  if (!file || !file.endsWith('.js') || IGNORE.indexOf(file) > -1) return
  clearTimeout(timer)
  // tsc emits several files per change: touch once, after it settles.
  timer = setTimeout(() => {
    try {
      fs.writeFileSync(entry, fs.readFileSync(entry))
      console.log('touchEntry: ' + file + ' changed, reloading knobbler.js')
    } catch (e) {
      console.error('touchEntry: ' + e.message)
    }
  }, 800)
})
console.log('touchEntry: watching ' + dir)
