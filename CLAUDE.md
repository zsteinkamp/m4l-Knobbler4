# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Knobbler4 is a Max for Live device that transforms a tablet/phone into an auto-labeling, multitouch parameter control surface for Ableton Live. It communicates with mobile apps via OSC (Open Sound Control) protocol and uses the Ableton Live API to interact with tracks, devices, and parameters.

## Development Environment

Code editing happens in a **VSCode Devcontainer** environment. The TypeScript source files in `src/` are edited within the container, which provides a Node.js 20 development environment with Prettier and ESLint extensions pre-configured.

**Opening the devcontainer:**
```bash
# From the repository root
dc  # Shell alias for 'devcontainer open .'
# Or manually:
devcontainer open .
```

**Container setup:**
- Based on `node:20` Docker image
- Mounts the repository to `/app` inside the container
- Automatically runs `npm run dev` (TypeScript watch mode) on startup
- Uses a Docker volume for `node_modules` to improve performance
- Pre-configured VSCode extensions: Prettier-ESLint, Prettier, Makefile Tools

**Workflow:** Edit TypeScript files in `src/` within the devcontainer → auto-compile via watch mode → compiled `.js` files appear in `Project/` → test changes in Ableton Live with the device reloaded.

**IMPORTANT — run node/build/test inside the devcontainer, never on the host.** The container is `m4l-knobbler4-node-1` (repo mounted at `/app`). Examples:
```bash
docker start m4l-knobbler4-node-1                      # if stopped
docker exec m4l-knobbler4-node-1 sh -c "cd /app && yarn build"
docker exec m4l-knobbler4-node-1 sh -c "cd /app && yarn tsc --noEmit"
docker exec m4l-knobbler4-node-1 sh -c "cd /app && yarn test"
```
The container usually runs `npm run dev` (tsc --watch) on startup, so saving a `src/*.ts` edit auto-recompiles into `Project/`. **But the watch can miss an edit** (a lost bind-mount event): on 2026-12-14 it recompiled the module that USED a new export and not the module that defined it, so Max threw `(0 , k4_controls_1.paramNameFor) is not a function`. After editing several files, run one `yarn -s tsc` in the container (it emits everything) before reloading the device, or check that no `src/X.ts` is newer than `Project/X.js`.

**Run builds ONE AT A TIME — the devcontainer VM is memory-tight.** Docker Desktop's VM here is ~3.8 GiB and the `tsc --watch` dev chain idles near ~1 GiB, leaving only ~2.8 GiB headroom. A single `tsc` compile of this project (the generated 3000+-line `deviceParams.ts`) runs ~0.5–0.8 GiB, which is fine — but stacking several concurrent `yarn build`/`yarn tsc` invocations exhausts the VM, and the Linux OOM killer reaps `tsc --watch` (stops the container) and can destabilize `dockerd`/the bind-mount sync (symptoms: container exits with `did not receive an exit event`, or a *stale* `/app` mount where the container sees old source). Recovery: `docker restart` (re-syncs the mount); avoid `docker kill`. Prefer just saving the file and letting the watch recompile, or run one `yarn build` and wait for it. Optionally raise Docker Desktop memory to 6–8 GiB for headroom.

**A stale mount reports SUCCESS.** When `/app` goes stale, `yarn build` prints its
normal `Done in 2.1s.` while compiling the *old* source — so `Project/*.js` keeps
the previous logic and nothing signals a problem. **Always verify the compiled
output actually changed** (`grep` the new symbol in `Project/<mod>.js`, or
`git status`) before concluding a build worked; a clean build whose output didn't
change means the mount is stale, not that the edit was a no-op. Once wedged, the
container also hangs on any `docker exec` (even `grep`) and `docker restart` fails
with `did not receive an exit event` — at that point only restarting Docker
Desktop clears it.

**A compiled change now reloads the running device by itself.** Max's
autowatch watches only the entry (`Project/knobbler.js`), so a change to a
module it requires (a layout edit regenerates `deviceParams.js`) used to leave
the device on old code until it was deleted and re-added. `yarn dev` runs
`scripts/touchEntry.js`, which rewrites `knobbler.js` (same bytes) whenever
another `Project/*.js` changes, then sends the device `/btnRefresh` (to
host.docker.internal:2346) 1.5s later, since a reloaded entry runs no init().
The refresh is sent from the watcher, not scheduled by the device: the device
can't tell a code reload from being dropped on a track, and a device-side
attempt either refreshed a fresh device before it was set up ("no valid object
set") or logged "Live API is not initialized" by asking. History,
from before that:

**Editing ANY module can silently reset the running device.** The watcher
re-emits `Project/knobbler.js` even when only another module changed (edit
`k4-debug.ts` and `knobbler.js` gets a fresh mtime too), and `knobbler.ts` sets
`autowatch = 1`, so Max reloads the entry's JS — WITHOUT calling `init()`. Every
module is left with no `ctx` and no OSC sink: the device receives messages but
sends nothing, not even the `/loop` reply to a `/connect`, and a connected app
freezes. It looks like a broken route or a network problem. A `/btnRefresh`
(e.g. `node tools/osc-probe.js --no-connect --wait 0 /btnRefresh`) runs the init
chain and brings it back without touching Live; reloading the device works too.

## Development Commands

### Build & Development

```bash
# Install dependencies
yarn install --frozen-lockfile

# Build TypeScript to JavaScript (compiles src/*.ts → Project/*.js)
yarn build

# Watch mode for development (auto-rebuild on changes)
yarn dev
```

### Code Quality

```bash
# Lint TypeScript files
npx eslint src/**/*.ts

# Format code with Prettier
npx prettier --write src/**/*.ts
```

Format with THIS repo's Prettier, inside the devcontainer (`docker exec
m4l-knobbler4-node-1 sh -c "cd /app && npx prettier --write src/<file>.ts"`) —
not the knobbler-native app's. The app's Prettier is a different version and
re-wraps untouched code here (arrays of object literals in `utils.test.ts`), so
a one-line change arrives with unrelated reformatting.

## Architecture Overview

### TypeScript → Max/MSP Compilation Pipeline

TypeScript source files in `src/` compile to JavaScript in `Project/` directory. The compiled `.js` files are loaded by `[js]` objects in Max patches. TypeScript provides type safety and IDE support while Max's JavaScript engine executes the compiled CommonJS output.

**Key compilation setting**: `tsconfig.json` targets ES5 with CommonJS modules, output to `Project/` directory.

### Single-`[v8 knobbler]` architecture (current — May 2026)

The device is ONE `[v8 knobbler]` object (`src/knobbler.ts`) — the old `[v8 router]` and the per-feature `[v8]` objects were consolidated into it (only `[v8 k4-discovery]` stays separate).

`knobbler.ts` is the orchestrator/entry. It owns inbound OSC dispatch via a **route registry** (each feature module exports a `routes: Route[]` table; the entry merges them and calls `fn(...)` directly — no outlet fan-out) and builds an **`AppContext` (`ctx`)** that it hands to every module's `init(ctx)`. Modules reach siblings/services **through `ctx`** (`ctx.settings`, `ctx.osc`, `ctx.gotoTrack`, `ctx.gotoDevice`, `ctx.knobbler.bkMap`, …), never by importing each other.

**Why ctx and not imports:** Max `require()` does **not** cache modules — each file that imports another gets a *separate, dead* instance. So inter-module calls go through the single live instances the entry wired into `ctx`. The same tax means each module gets its own `utils` instance, so its `osc()` won't batch until `init` calls `setOscSink(ctx.osc)`.

**Adding a feature module (`k4-foo`):**

1. `src/k4-foo.ts` exports a `routes` table + an `init`:
   ```ts
   export const routes: Route[] = [{ prefix: '/foo', parse: 'val', fn: doFoo }]
   export function init(c: AppContext) {
     setOscSink(c.osc)   // required: own utils instance, see above
     ctx = c             // stash for ctx.settings / ctx.gotoTrack / etc.
     // observers, initial state push…
   }
   ```
   `parse` is one of `bare | val | slot | slotVal | custom` (see the `Route` type in `types/index.d.ts`).
2. In `knobbler.ts`: `import * as foo from './k4-foo'`, add `foo.routes as any` to the `ROUTES` concat, add `foo.init(ctx)` to `init()`.
3. Reach siblings/services only via `ctx`. Patcher work is only needed if the module has its own UI or non-OSC outlets.

### Core Module Responsibilities

**`knobbler.ts`** - The `[v8 knobbler]` entry / orchestrator

- Receives all inbound OSC from `[udpreceive]`, disassembles `/batch`, and dispatches by prefix via the merged route registry (direct `fn(...)` calls — no outlet fan-out)
- Builds the `AppContext` and calls each module's `init(ctx)`; owns the singletons modules reach through `ctx`
- Hosts the inbound coalescing (leading-edge, ~15ms) and a few entry-owned routes (page dispatch)

**`knobblerCore.ts`** - Core parameter mapping engine (1300+ lines)

- Manages up to 256 parameter "slots" (16 named pages of 16) that users map to Ableton device parameters
- **Pages** (capability `kPages`): an ordered list of page NAMES per set (`ctx.settings` key `kPages`, broadcast as `/kPages` and into the device's page menu, default `['Knobbler 1','Knobbler 2']`, `defaultPageName` — keep in step with the app's). Page k owns slots `16k+1..16k+16`, so a page is only a name and slot index stays a fader's identity. `/kMove '[from,to,width]'` moves a fader (width 1) or XY pad (width 2) by REWRITING slots from snapshots (`rewriteSlots` → `applySnapshot`), and `/kPageOrder '[old indices]'` reorders/deletes pages the same way in blocks. Rewrites re-point the slot's existing observers (`reArmSlot`), so moving faders never tears an observer down. The app mirrors `moveCells`' rules in `knobbler-native/lib/knobblerPages.ts` (`canMove`/`movePlan`, and `reorderPlan` for `rearrangePages`) — change both together. Multi-argument routes take one JSON-array string because `anything()` only sees the first OSC argument.
- **Variation slots** (capability `kVar`): a slot whose stored path is a DEVICE (`isDevicePath`, `… devices N`) holds that rack's macro variations instead of a parameter (`bindVariations`; `bindParam` is the parameter case, and `setPath` shares everything after the bind). Because the path is the identity, persistence, moves, swaps and structure watchers needed no changes. It reports through the ordinary slot addresses plus `/kindN 'var'`: `/quantN` = variation count, `/quantItemsN` = labels, `/valN` = the selection in the app's `MultiButton` index encoding (−1 = none). A `/valN` from the app recalls (`recallVariation`); a Knobbler page never stores or deletes. **Modified** (`*` on the label): the API can't read a variation's stored values, so the 16 macro params are observed (pooled, parked by `parkMacros`) and snapshotted at each recall; a macro that later differs marks it modified. A recall made in Live shows up as `selected_variation_index` changing, read in a 50ms settle after the macro events. Mapped through `/mkMap <slot> /blu/variations`, which resolves `ctx.focus.devicePath()`. `xyJoin` refuses variation slots, and binding one splits any pair it was in.
- Maintains parallel arrays tracking: parameter objects, names, device info, track info, colors, values
- Implements LiveAPI observers/watchers for real-time parameter updates
- Handles debouncing to prevent feedback loops between OSC and Ableton
- Scales values between OSC range (0-1) and Ableton parameter ranges
- **`ctx.settings` (`---settingsDict`) is the ONLY store for knobbler config:** per-slot `slot_<N>_path/min/max/customName`, `kPages`, `xyPairs`. Nothing is written to bpatcher parameters any more. `hasSetting` distinguishes "never configured" (key absent) from "deliberately emptied" (`''`) — the legacy importers depend on that.
- **A mapped slot follows its parameter by OBSERVERS, not a poll.** A deleted device or a moved path (track inserted above, device dragged) can only come from a change to a LIST along the parameter's path, so each list on a mapped path is observed (`structureKeys` in utils, refcounted by `<object path>|<list>`) and any change re-runs `checkAllDevicesPresent` after a 50ms settle. It replaced a 1s poll that read two LiveAPI paths per mapped slot every second — 512 reads/s with 16 full pages. Watchers are re-pointed and parked, never dropped (observer teardown leaks symbols).
- **Device UI (Knobbler tab):** ONE Knobbler tab (the `Page` live.tab is `Knobbler, Bluhand, Clips, Mixer, Session` — the 6→5 change shifted existing Page automation by one entry, accepted) with a page menu (`kPageMenu` umenu) under it and 16 **view** bpatchers (`knobView-bpatcher.maxpat`, varnames `view1..16`). A view has NO slot and stores nothing (its min/max `live.numbox`es are Hidden parameters — `parameter_invisible 2`, not stored or automatable — because a live.numbox with parameter mode OFF doesn't render; everything else has parameter mode off): it listens on `---<1000+pos>-SLOT` (`VIEW_TARGET_BASE`; the patcher's one numeric forwarder) and reports edits by position (`viewMin/viewMax/viewName/viewClearName/viewUnmap`), which knobblerCore maps to slots through `uiPage`; a page switch is `refreshViews()`. `sendMsg(slot, …)` reaches a view only if the slot is on the page showing. The menu is filled with `kmenu clear/append/set` on OUTLET_PAGE (`r ---PAGE` → `route page kmenu kparam`) and reports `uiPage <idx>`.
- **Page sync and automation:** the app and device keep the shown page in step with `/kShow <idx>` both ways (an older app's `/page/knobbler1|2` still selects page 1/2). The page is automatable through a hidden `live.numbox` "Knobbler Page" (1–16, in the parameter bank): `setUiPage` offers it as `kparam`, applied with `set` (records, no echo), and its playback arrives as `uiPage` — both through gates driven by **Automate Page Chg**, exactly like the Page tab.
- **Legacy importers (remove after 2028-05-21):** the 32 old `knobSlot-bpatcher.maxpat` bpatchers stay, hidden and out of presentation, only so a set last saved before v61 (2026-05-21, when slot config moved to the settings dict) still loads its mappings. Their restored parameters arrive as `setPath/setMin/setMax/setCustomName` and are IMPORTED only into a slot with no setting at all; an imported or overruled path/name is then cleared in the bpatcher so the saved set carries nothing stale. See "Legacy importers" in knobblerCore for why min/max aren't cleared and what to delete on the removal date.
- **The device patcher change was scripted:** `scripts/migrations/2026-10-knobbler-view.py` (asserts the pre-change state). `scripts/maxjson.py` serializes `.amxd` JSON byte-identically to Max (verified on both devices), so a load→edit→dump round trip diffs only what changed — use it for future scripted patcher edits.

**`k4-bluhand.ts`** - Device control ("bluhand")

- Transport, parameter banks, rack variations/macros, the 16 device-parameter slots (delegated to `k4-bluhandSlots.ts`), and navigation (`gotoTrack`/`gotoDevice`/`gotoChain` — `gotoTrack`/`gotoDevice` exposed via `ctx`)
- Its "current track/device" observers (name/color, `paramsWatcher`, `variationsWatcher`, `selectedDeviceApi`) bind via `ctx.focus.trackPath()`/`devicePath()` and re-point on `ctx.focus.onChange` — they do NOT hardcode Live's selection paths. See `k4-focus.ts`.
- **Pin (`/bPin <0|1>`, capability `bPin`) holds bluhand on the device it shows while the focus moves on** — the app's Bluhand lock button. `setPin` re-binds those same observers to the shown device BY ID (`repointId`, mode 0: follows the object, so a device inserted ahead of it doesn't shift it), and `rebindFocusHandles` returns early while pinned; unpinning just runs it again. This is NOT the global Follow Sel (`/focusLock`): focus, navigation, and the mixer keep following. Not persisted (a device id doesn't survive a set reload), and a deleted pinned device unpins itself from `onParameterChange`.

**`k4-focus.ts`** - Knobbler's "current target" (the lock feature)

- Single source of truth for which track/device the device surface points at, which may differ from Live's `selected_track`/`selected_device`. Exposed as `ctx.focus`.
- **Locked (default):** `trackPath()`/`devicePath()` return Live's selection paths (observers auto-follow); `selectTrack`/`selectDevice` write Live's selection → bidirectional sync (legacy behavior).
- **Unlocked:** holds its own pointer; navigating in Knobbler retargets it WITHOUT writing Live's selection, and `onChange` listeners re-point their id-bound observers. Pointer persists as canonical PATHS (positional, like mapped-slot paths; stale paths fall back to Live's selection).
- `/focusLock <0|1>` toggles; lock state + pointer persist in `ctx.settings`. All in-Knobbler nav must funnel through `ctx.gotoTrack`/`gotoDevice` (→ focus) — a direct `set('selected_track', …)` would leak and move Live's selection in unlocked mode.
- **`trackPath()`/`devicePath()` return canonical, APPENDABLE paths** (so consumers append ` mixer_device volume`, ` parameters N`, etc.). Locked → Live's selection paths (auto-follow); unlocked → the pinned canonical path (`devicePath()` may be `''` = no device, treat as cleared).
- **No module hardcodes `live_set view selected_track[…]` anymore** — every current-track/device observer/read goes through `ctx.focus`, and observer modules re-point on `ctx.focus.onChange`: `k4-bluhand` (+`k4-bluhandSlots` via `setDevicePath`), `k4-tracksDevices` (nav tree), `k4-sidebarMixer` (track strip), `k4-shortcuts` + `knobblerCore` (scratch reads). `k4-currentParam` intentionally still follows Live's `selected_parameter`.
- App side: gated on the **`focus` capability** (`REPLY_CAPS` in `k4-system.ts` ↔ `CAPABILITY_FOCUS`); the "Follow Sel" toolbar button drives `/focusLock`.

#### The blue hand: `appointed_device` vs `selected_device` (v69)

Live has **TWO** "current device" pointers, and they **diverge inside racks**:

| Path | Follows a click on a rack CHAIN? |
|---|---|
| `live_set view selected_track view selected_device` | **NO** — stays on the rack |
| `live_set appointed_device` (the BLUE HAND) | **yes** — moves to the chain's device |

Measured in Live 12.4 by polling both paths over OSC while clicking a chain row
in a rack (a temporary `/debug/sel` route, since removed — re-add one like it if
you need to re-measure):

```
clicked rack title : selDevice=103 tracks 1 devices 0   appointed=103 tracks 1 devices 0        agree
clicked chain row  : selDevice=103 tracks 1 devices 0   appointed=401 …devices 0 chains 1 devices 0   DIVERGED
```

Note the asymmetry: clicking a device *inside* a chain directly DOES move
`selected_device`, so a point-in-time probe can look perfectly healthy — only the
chain-row click diverges. That's what made the original bug report ("bluhand
sticks to whichever device I click first") hard to reproduce.

So `devicePath()` binds to **`live_set appointed_device`** when a control surface
is configured, and falls back to `selected_device` otherwise. A Song-level
`appointed_device` observer re-decides on every blue-hand move and `emit()`s on a
flip, so a set that starts with nothing appointed switches over as soon as Live
appoints something, and a surface added/removed in Preferences is picked up
mid-session.

**The control-surface gate is REQUIRED — "does appointed_device resolve?" is not
a sufficient test.** With zero surfaces configured, `appointed_device` still
*resolves* (it holds whatever was last appointed) but Live stops *maintaining*
it: clicking a device leaves it stale while `selected_device` moves. Measured
with all Preferences slots set to None:

```
clicked rack title : selDevice=103 (moved)   appointed=547 (STALE — did not move)
clicked chain row  : selDevice=103 (stuck)   appointed=401 (moved)
```

Only chain clicks still move it there. Shipping without the gate froze the
bluhand page for no-control-surface users on everything except chain clicks —
i.e. "doesn't work at all". Read a timeline carefully before concluding the blue
hand is live: a pointer that moves on SOME interactions is not a maintained one.

Consequence: users with no control surface still can't follow chain selection
(there is no pointer that tracks it for them) — they get the legacy
`selected_device` behavior. A possible future fix is to bind BOTH and take
whichever changed most recently, since the two are complementary there.

(For reference, since it looks like a bug otherwise: `live_app` →
`control_surfaces` reads back **`id -1` for a CONFIGURED slot** — a control
surface is not a LOM object — and `id 0` for an empty one. So any test on that
list must be `!== 0`, NOT "is a valid id".)

**Write side:** `Song.View.select_device` hands over the blue hand *"only if its
track is selected"* (LOM). `gotoDevice` selects the owning track first, so this
works — verified over OSC across 14 devices incl. cross-track, return and master
tracks. `gotoChain` therefore routes through `gotoDevice` rather than calling
`focus.selectDevice` directly; calling focus directly would move the selection
but not the blue hand the surface now follows.

**`k4-system.ts`** - Connection + system passthroughs (former router bits)

- Handshake (`/syn`→`/ack`, `/ping`→`/pong`, `/connect`, `deviceVersion`) and the loose Max-side sends (`---REFRESH_LOGIC`/`---CONFIGURE`). On `/connect` it also fires the JS feedback-loop probe (`ctx.loopProbe()` — see Message Flow / `/loop` guard)

**`k4-settings.ts`** - Per-instance persistence service

- ONE `Dict` ref to `---settingsDict` exposed as `ctx.settings`; plus the read-only legacy `[dict settingsDict]` bridge for migrating pre-`[v8]` sets (slated for post-v65 removal)

**`k4-shortcuts.ts`** - 8 device-recall shortcuts (former `[poly~ shortcutPoly]`)

**`k4-tracksDevices.ts`** - Track/device navigation tree builder

- Builds hierarchical structures for tracks, returns, and master
- Generates display data for tablet's navigation browser
- Watches for changes to track counts, names, colors, and folding states

**`k4-bluhandBanks.ts`** - Device parameter bank management

- Manages parameter banks for controlling selected devices
- Handles Ableton instruments with multiple parameter pages
- Imports device bank definitions from `deviceParams.ts`

**`k4-bluhandXY.ts`** - Auto XY (capability `aXY`, setting `/autoXY`, on by default)

- Pure matcher: adjacent bank parameters whose names form a fixed pairing (Freq/Cutoff + Res/Q, X + Y, Pan + Tilt, Time + Feedback; whole words, case-insensitive) become one XY pad in the app. Never across the two rows of 8, never overlapping.
- `k4-bluhand` reads every bank's names on each device/parameter-list change (one `.id =` + `get('name')` per parameter, no symbols) and sends `/bxyPairs` in APP slot numbering (bank k = `16k+1..`) from `sendBankNames`, ahead of `/bBanks`. Deliberately no per-user overrides: a new pairing is a device release.
- **Envelopes (`/bEnvs`).** Four adjacent slots in one row named Attack, Decay, Sustain, Release with the same prefix (`Ve Attack`..`Ve Release`; `Time`/`Level` ignored) are sent as `/bEnvs` (first slot, app numbering) just before `/bxyPairs`, and the app draws them as one envelope control. `allControls` finds envelopes first, and their slots never also form a pad. Switched by its own `/autoEnv` setting (capability `aEnv`, OFF by default, persisted like `autoXY`); with envelopes off their slots are free to form pads. An app that doesn't know `/bEnvs` just shows the four sliders.
- **Renames re-pair live.** Renaming a parameter fires no `parameters` change, so the slot `name` observers (`k4-bluhandSlots`, via `setRenameHandler`) trigger a 50ms-debounced recompute that sends `/bxyPairs` alone, and only if the pairing changed: renaming two macros to "X"/"Y" joins them at once, renaming away splits them. Only the on-screen bank is observed (that covers rack macros); renames in other banks show on the next device/parameter change. The bind-time observer fire is skipped by the slot's `binding` guard.

**`k4-sidebarMixer.ts`** - Single-track mixer (the selected track)

- Volume, pan, sends, mute, solo, arm, crossfade-assign, record; meters
- Holds the operational `selected_track` handle and the master-track detach gotchas for mute/xfade
- Shared command helpers live in `mixerUtils.ts`

**`k4-clipView.ts`** - Session clip grid (windowed clip-slot/scene observers)

**`k4-currentParam.ts`** - Selected parameter display

- Follows Live's `selected_parameter` view property (mode=1 observer)
- Pushes parameter name, device name, track name, track color, value, and min/max strings to the app
- Supports lock/unlock to freeze the display on a specific parameter
- Observes value changes and track color changes in real time

**`k4-multiMixer.ts`** - Multi-track mixer

- Full-screen, horizontally scrollable mixer with per-strip observers
- Windowed approach: observers only active for visible strips
- Per-strip observers for volume, pan, mute, solo, arm, color, sends, meters, and volume automation state
- Batched meter output via `/mixer/meters` JSON array

**`k4-oscBatch.ts`** - Outbound OSC batching (in-process)

- Folded in: `utils.osc()` feeds `oscBatch.send` via the `setOscSink(ctx.osc)` hook (not a wire)
- Batches NUMERIC values into a single `/batch` JSON payload (batch-capable clients), else per-address throttle; non-numeric payloads go straight out as their own packet
- Flushes every 10ms / >1KB; bypasses chunked + meter messages
- **Chunking is a pipeline stage here, not a caller concern.** A large array `osc(addr, arr)` is split into `addr/start` + `addr/chunk…` + `addr/end` (checksum = `simpleHash`) automatically — callers never call a chunk helper. Gated by capability: `chunkAny` apps get *any* address chunked (the app reassembles + dispatches generically); `cNav`-only apps get only `LEGACY_CHUNK_ADDRS` chunked (they reassemble those into `oscDataRef[prefix]`); others get the array whole. The app re-dispatches a reassembled chunk through its normal handler, so a chunked and a whole message are equivalent.

**`k4-discovery.ts`** - Network device discovery

- Discovers and filters available Knobbler apps on the network. The one feature that stays a **separate `[v8]`** (own `[udpsend]`/`[udpreceive]` for the discovery protocol)

### Supporting Modules

**`deviceParams.ts`** (3000+ lines) - Comprehensive device parameter bank definitions sourced from Ableton's MIDI control scripts. Covers stock Live devices and Max for Live devices.

**`utils.ts`** - Helper functions including logging factory, path validation, color conversion, string truncation, debounced task management.

**`consts.ts`** - Constants and type definitions including `MAX_SLOTS` (`MAX_PAGES × SLOTS_PER_PAGE` = 256) and `LEGACY_UI_SLOTS = 32`, track types, the `[v8 knobbler]` entry outlet indices, default colors.

**`toggleInput.ts`** - Track input routing enable/disable functionality.

### Message Flow Architecture

```
inbound:  Tablet (OSC) → [udpreceive] → [v8 knobbler] anything()
              → /batch disassembly → route registry (dispatch by prefix) → module fn(...)
                  → LiveAPI ↔ Ableton Live (real-time sync)
outbound: module osc() → ctx.osc → k4-oscBatch.send (in-process batch/throttle)
              → entry outlet 0 → [udpsend] → Tablet
                  ≥9.1.0: rawbytes <byte…>  (packet built in JS, no interning)
                  <9.1.0: native `addr value` (udpsend OSC-formats; batching off)
```

**Outbound is version-gated (`RAWBYTES_OK` in `utils.ts`).** `[udpsend]`'s
`rawbytes` message — ship a JS-built OSC packet as a byte list, no string
interning, no app-side crash — only exists in **Max 9.1.0+ (Live 12.4+)**. Below
that it's OSC-formatted as a literal address and crashes the app's parser. So:

- **≥ 9.1.0:** `k4-oscBatch` builds the packet (`buildOscPacket`) and emits
  `rawbytes <byte…>`; batching on (the `/batch` JSON rides as bytes).
- **< 9.1.0:** emit native `addr value` for `[udpsend]` to format; batching
  **off** (its per-flush `/batch` JSON would be the big interning source).
  Numerics don't intern; only low-churn strings (names/colors) do.

`max.version` is a per-component hex string (`9.0.10 → "90a"`, `9.1.0 → "910"`),
so compare major/minor by character — NOT `parseInt` the whole string. We removed
the old `[node.script]`+`dgram` sender (it fought M4L's per-set lifecycle: fresh
~1s boot + no re-handshake on set switch). `[udpsend]` is native and instant, and
gets its target from the persisted host/port fields on load — so a **set switch
repopulates the tablet with no handshake** (no 'Test' tap). `k4-discovery` keeps
its own `[udpsend]`/`[udpreceive]` for the discovery protocol.

**Feedback-loop guard (`/loop`):** lives entirely in JS. On `/connect`,
`k4-system` pings `/loop` to the configured target; if output host:port == our
own `[udpreceive]`, the ping echoes back as inbound `/loop` and
`oscBatch.setOutputBlocked(true)` stops the storm (a fresh `/connect` re-probes).
`/page` (device→app page sync) is tapped off the `---UDPSEND` bus into the entry
(`[prepend udpSend]` → `udpSend()` → `osc()`).

**Set-switch gotcha:** the device does an HTTP version check on load via
`[maxurl]` (`plugins.steinkamp.us/version/...`). An in-flight `maxurl` racing the
set teardown crashes Max **9.0.x** (fixed in 9.1.0). It's deferred `[delay 5000]`
so a quick set switch cancels it on unload before it fires.

### `src/liveApi.ts` — the LiveAPI helper module

Stateless helpers shared by every module (pure functions, so a direct import is
safe despite `require()` not caching — there is no per-instance state to
diverge, unlike `utils`' `oscSink`/Dict or the singletons on `ctx`):

| helper | use |
|---|---|
| `apiId(api)` / `apiValid(api)` | read `.id` safely — see the `.id`-is-a-string note below |
| `obsById(id, cb, prop?)` | create an observer bound BY ID (no path interning) |
| `reArm(api, id, prop)` | re-point an existing observer — free |
| `ensureObs(api, id, cb, prop)` | re-point if it exists, else create |
| `disableObs(api)` | park (`property = ''`) without tearing down |
| `repointPath(api, target, prop)` | re-point a mode-1 observer at a PATH (for the focus-following handles, which must path-follow Live's selection) |
| `detach(api)` | real teardown — **leaks ~6 permanent symbols**, so only in full rebuilds |

**Never build an `'id ' + n` path string.** It is a STRING, so it interns a
permanent symbol per distinct object, and `.path` rejects it anyway on
re-point — use `.id = n` (numeric, interns nothing). Same for
`'<devicePath> parameters N'`: resolve the index against a non-interning
`.get('parameters')` id list and bind by id (what `k4-bluhandSlots` does).

**Per-event `new Task(...)` is a leak.** `cancel()` does not free the peer, so a
debounce that allocates a Task per event abandons the previous one. Create ONE
Task per debounce and `cancel()` + `schedule()` it (see
`k4-tracksDevices.scheduleNavRefresh`), or route through `utils.debouncedTask`,
which cancels AND `freepeer()`s.

**A module's `init(ctx)` re-runs on EVERY app connect** (`/syn` → `---REFRESH` →
`[init(` → the entry), not just on load. So `init` must be idempotent: create
observers once and re-push state explicitly (`pushState()`), never null the
handles and rebuild. Rebuilding drops still-ARMED LiveAPI objects for GC, which
both leaks symbols and can fire a callback mid-finalization.

### Key Architectural Patterns

1. **Route-registry dispatch**: each module exports a `routes: Route[]` table; the entry merges them and calls `fn(...)` directly (replaces the old outlet fan-out)
2. **`ctx` orchestration + require()-no-cache**: modules reach siblings/services through the `ctx` the entry injects in `init(ctx)`, never via direct imports (a direct import would be a separate dead instance); each module wires `setOscSink(ctx.osc)` for the same reason
3. **LiveAPI Observer Pattern**: extensive use of Ableton LiveAPI observers to push real-time updates; distinguish *identity observers* (dedupable) from *operational handles* (per-module, kept)
4. **Slot Parallel Arrays (indexed 1..MAX_SLOTS)**: core parameter mapping uses indexed parallel arrays
5. **Debouncing Strategy**: multiple debouncing approaches prevent feedback loops between OSC input and direct manipulation in Live
6. **Module exports**: the entry (`knobbler.ts`) keeps the `const module = {}; export = {}` boilerplate so tsc emits valid CommonJS for the `[v8]` object; folded feature modules use plain named exports (`export { routes, init }`)

## OSC Protocol

The device communicates via OSC messages. See `docs/OSC-API.md` for complete protocol documentation including:

- Parameter mapping (`/valN`, `/unmapN`, `/defaultN`)
- Device control (Bluhand banks: `/bvalN`, `/bbankNext`, `/bbankPrev`)
- Navigation (`/gotoTrack`, `/gotoDevice`, `/gotoChain`)
- Mixer controls (`/mixer/vol`, `/mixer/pan`, `/mixer/sendN`)
- Toolbar/transport (`/tempo`, `/metronome`, `/isPlaying`)

## Max/MSP Integration Details

**Main Device**: `Project/Knobbler4.amxd` is the Max for Live audio device (added to Master track)

**Key Max Objects**:

- `[v8 knobbler]` - Loads `knobbler.js`, the single entry/orchestrator (all feature modules `require`d in-process). The old `[v8 router]` and per-feature `[v8]` objects are gone.
- `[v8 k4-discovery]` - The one remaining separate feature object (network discovery; keeps its own `[udpsend]`/`[udpreceive]`)
- `[udpsend]` / `[udpreceive]` - Network I/O. Outbound is version-gated (`rawbytes` vs native — see Message Flow Architecture); the target comes from the persisted host/port fields on load.
- `[poly~ finger]` - Multi-touch gesture detection
- bpatchers - Repeating UI elements for parameter slots; `[dict ---settingsDict @parameter_enable 1]` persists per-instance settings

## Answering "does the LOM expose X?" (grep Live, not the Max docs)

**Max's bundled LOM reference lags Live and is not authoritative.** Live 12.4.3
added `PluginDevice.is_editor_open`; nothing under
`Max.app/Contents/Resources/C74` mentions it, so "it's not in the docs" is not
evidence it isn't there. The real whitelist for what `[v8]` LiveAPI can reach is
inside the Live bundle:

```bash
L="/Applications/Ableton Live 12 Suite.app/Contents/App-Resources/MIDI Remote Scripts"
grep -rla "is_editor_open" "$L"          # -a: these are .pyc, binary to grep
#   $L/_MxDCore/LomTypes.pyc                       <- the M4L LOM whitelist
#   $L/ableton/v3/control_surface/components/device.pyc
```

- A hit in **`_MxDCore/LomTypes.pyc`** means M4L can see the member at all. No
  hit there and it's Python-only, whatever the Live binary contains.
- Hits elsewhere in **`MIDI Remote Scripts`** show how Live's own surfaces use
  it, which is the cheapest read/write hint — `device.pyc` carries an
  `__on_is_editor_open_changed` handler, i.e. the property is *observable*.
- **The string pool does NOT tell you settable vs read-only** (a read and a
  write reference the same name). Neither does the LOM docstring wording,
  though "Access to…" vs "Get the…" correlates. Only a runtime write settles
  it: `is_editor_open` turned out to be settable, verified in Live 12.4.5.
- Sanity-check the method first with a member you know exists
  (`appointed_device`, `selected_preset_index`) — a silent miss usually means a
  forgotten `-a`.

**Then gate on the LOM, not on a version compare.** `api.info` lists the
object's actual members, so one read answers "is this the right device type?"
*and* "is this Live new enough?" at once, and never provokes a console error by
probing a property the object doesn't have:

```ts
// k4-pluginWindow: only PluginDevice carries is_editor_open, and only on
// Live 12.4.3+ — so this is both gates in one non-interning string read.
return /\bis_editor_open\b/.test(api.info)
```

Same trick as `utils.isDeviceSupported` (`obj.info.match(/property/)`). Keep a
version read (`live_app` → `get_major_version`/`get_minor_version`/
`get_bugfix_version`) only for what must be answered *before* a suitable object
is in hand — e.g. telling the app to disable a control at handshake.

## Bluhand banks: Push's layouts, overrides, and device controls

**Direction (decided 2026-12-15): Bluhand's own layouts.** Push's banks are
written for Push's hardware (a button row, a screen, view switches) and pair
badly into Bluhand's 16-slot pages, so devices are moving one at a time to
hand-written layouts in `src/bluhandLayouts/<DeviceClass>.yaml`: Push is
inspiration for grouping, Bluhand's surface decides. The format, the layout
rules and the update procedure are in that folder's README. A device with a
layout ignores Push's banks, overrides, options and aliases, and is laid out by
position as written (`BankTable.layouts`). One layout serves every Live
version. `src/bluhandLayouts.test.ts` checks each against `src/liveParams/
<version>.yaml` (every parameter shown or omitted, every name real, nothing
twice on a page); those lists come from `/debug/audit`, which inserts every
built-in device into scratch tracks and records its parameters (Live's legacy
devices, not in the browser, can't be audited and keep Push's banks). The Push
import stays as a canary: after a Live update, a device whose Push banks
changed is one to review. Everything below describes the Push path, which
devices without a layout still use.

Bluhand lays devices out the way Push does, from three files merged by
`scripts/generateDeviceParams.js` into `src/deviceParams.ts`:

- **`src/pushBanks/<major.minor>.yaml` (generated, never edited):** Push's own
  banks for one Live version, transcribed by `scripts/push-banks/import.sh
  "<Live.app>"` (run on the Mac; it starts a Python container matching the
  bytecode's magic number: 3.11 for Live 12, 3.14 for Live 13, whose Push
  scripts live in `Contents/Helpers/Push3.app/.../python/Push2`). Push's banks
  really differ between versions (Live 13 renamed many parameters, e.g. Drift's
  "Voice Mode" is "Global_VoiceMode", and added devices), so deviceParams holds
  one table per version (`BANK_TABLES`) and `k4-bankTables` picks the running
  Live's major.minor, else the closest older one, else the oldest. Re-import
  after each Live update (and each beta) and review the diff. Racks are
  skipped: k4-bluhand lays them out from their macros.
- **`src/bankOverrides.yaml`:** our deliberate changes to Push's banks: replace
  a slot (`6: '...'`), replace a bank (a list), or reorder banks (`_order`).
  Top-level devices apply to every Live version that has them; a top-level
  `'13.0':` section applies to that version only. Their main use is moving a
  Push option button into a slot that is empty in every state of the device,
  next to the knobs it switches (FilterEQ3's band switches; Live 13's sidechain
  banks, whose first three slots are Push-only routing selectors). A slot may
  name an option by its Push label ('External'); it resolves through the
  aliases like any slot name.
  The generator throws when an override no longer matches the base, so a Live
  update that renames a bank fails the build instead of silently dropping it.
- **`src/deviceBanks.yaml`:** devices a version's Push doesn't define (Live
  12's lacks Auto Filter 2 and Auto Pan 2; Live 13's has them, and its own
  definition wins). Overrides apply to every version that has the device, and
  one that no longer matches a version's banks fails the build.

**Conditional slots (`k4-condSlots`).** 43 of Push's devices pick a slot's
parameter by device state: `"A @ cond ; B @ cond ; C"`, first true case wins,
`-` is an empty slot. A device with any conditional slot is laid out by
POSITION (an unresolvable slot stays empty instead of closing up, so the rest
keep Push's places), a page that resolves to all-empty is dropped, and
k4-bluhand observes exactly what the conditions read (parameters via
`conditionParamIds`, properties via `conditionProps`) and re-lays out when one
changes, re-sending the bank only if the layout actually changed.

**Device controls (`k4-controls`).** Push's device DECORATORS
(`ableton/v2/control_surface/*_decoration`, `Push2/<device>.py`) add controls
that aren't parameters; Push's banks name them like parameters, in slots and in
conditions. `DEVICE_CONTROLS` describes them per device class, and a control
wins over a parameter of the same name, as on Push. Two kinds:
- **prop:** a property of the device or its sample (Simpler's Start =
  `sample.start_marker`, Warp Mode = `sample.warp_mode`). A Bluhand slot binds
  to it like a parameter (`Slots.setControl`), and it maps onto Knobbler: the
  stored path is `"<device path> ctl <name>"` (knobblerCore "Control slots"),
  so persistence, moves, swaps and the structure watchers need nothing new.
  A sample control re-binds when the device loads another sample.
- **selector:** Push-only UI state that picks what a bank shows (Simpler's
  Env. Type). Kept by k4-bluhand per device id for the session, as Push does
  (lost on set reload, like the Bluhand lock). Shown as buttons; never mapped
  to Knobbler.
Push-only controls with nothing in Live behind them (Zoom, Nudge) aren't listed
and resolve to an empty slot. **To find a device's properties, run
`/debug/audit`**: besides parameters it records every property `info` lists,
with its current value (`props` in `/tmp/k4_audit.json`), which is where the
Drift (13.0 only, named as Live 12's parameters so one layout serves both),
Roar, Hybrid Reverb, Looper, Shifter, Transmute, Drum Sampler and Wavetable
controls came from. A Push decorator (`dis` the pyc) gives ranges the audit
can't (bend range 0..12 on Drift, 0..24 on Shifter/Transmute). **Store an
enum's labels in the definition** (`items`); only a list that changes at run
time reads Live's with `itemsFrom` (Wavetable's tables follow the category,
Hybrid's IR files the IR category, and both include the user's own files):
`withItems` fills `items` per bound slot, and `refreshListSlots` re-binds such
a slot when another enum on the device changes. Labels Live doesn't report
(Shifter's/Transmute's Pitch Mode: Internal/MIDI) are a best guess; check them
on a device. Glue's Listen, Clipper's Delta, Pitch's Step Up/Down and Auto
Shift's MIDI In / Live Mode have no property, so they stay off Bluhand. Simpler's voice counts come from
`Live.SimplerDevice.get_available_voice_numbers`, which M4L can't call, so
that list is hand-written.

**Live 13's decorators add options through base-class helpers**
(`self._add_on_off_option(name=, pname=)` / `_add_switch_option`), not
`DeviceOnOffOption` directly, so `options.py` gives the stub base class
recording versions of both. Without them every such rename was silently
dropped (most "X On" toggles, and External/Listen on every sidechain). Live
13's sidechain routing (Input Type, Input Channel, Position, and `MIDI `
variants) comes from Push2/device_routing_parameter_provider: Push builds those
controls itself, so they are empty slots on Bluhand.

**Option buttons (`_options`, `_aliases`).** Push gives each bank up to 7
buttons in its upper row (toggles, page switches, actions); option *i* sits over
knob *i + 1*. Bluhand puts an option into its bank's slot only when that slot is
empty in EVERY device state (`alwaysEmpty`: every name it could show is
unknown to the device), so nothing flips between an option and a parameter;
the rest close up into Options banks of 8 that pair like any other bank (Utility
reads "Main / Options"). Actions resolve to nothing and drop out. Push often
names an option differently from its parameter ("L Delay Sync" = Delay's
"L Sync"): `scripts/push-banks/options.py` runs every Push2 decorator's
`__init__` against recording stubs, maps decorators to device classes through
Push2's `device_decorator_factory`, and import.sh writes the result as
`_aliases` (→ `DEVICE_ALIASES`, read by `paramNameFor`). Options whose
parameter follows a selector (Wavetable's Osc) aren't fixed aliases and are
described by hand in k4-controls.

**Value encoding traps.** A two-choice control or parameter draws as a toggle in
the app, which treats any nonzero value as on, so it must be sent as exactly
0/1 (`choiceProp`), never MultiButton's `(k + 0.01)/(n - 1)`. And a LiveAPI
observer fires when it's armed: set a slot's kind flags (`isVariations`,
`ctlDef`) only once the handle the callback reads is stored, or that first
call reads a half-built slot.

## Live 13 differences (found in the beta, Nov 2026)

- **Return tracks report `can_be_armed = 1`** but have no input routing:
  reading `available_input_routing_types`/`input_routing_type` logs "not
  available on return tracks" and returns nothing. `can_be_armed` no longer
  implies "has input routing" — `getTrackInputStatus` (`toggleInput.ts`) skips
  returns by path first. `arm` itself reads fine on returns.
- **Racks can have up to 32 macros** (`visible_macro_count` up to 32). Code that
  assumed ≤16 (two rows of 8) broke: the bluhand macro padding computed
  `Array(8 - count/2)` and threw a RangeError. Above 16 it now lists the macros
  straight through and banks page them. **Which half Live shows (1–16 vs
  17–32) is NOT readable** — no rack or rack-view member for it.
- **"Show Macro As Button" is invisible to the LOM** except through the value
  text: the macro stays `is_quantized 0`, range 0–127, no new member, and
  nothing observable fires on the switch (`/debug/watch` watched value, name,
  state, min, max, is_quantized, value_items and the rack's `parameters`).
  `str_for_value` becomes "Off"/"On".
- **A Live 13 macro reads its TARGET's value text**: mapped to a filter type it
  says "Low Pass"/"High Pass"/… where Live 12 said "0".."127". Same invisibility
  (`is_quantized 0`, 0–127, no `value_items`). `probeMacroSteps` (`deviceParam`)
  finds the steps from `str_for_value` alone (two reads reject numeric text,
  three more reject dense text, otherwise a bisection of ~7 reads per step, up
  to `MAX_MACRO_STEPS`), and both Bluhand and Knobbler slots report such a macro
  as quantized with those items, translating MultiButton's index encoding to and
  from each step's run (Off/On is the 2-step case). Probed at bind and again
  when a value's text isn't the expected step, so a remap or a Show-As-Button
  switch made in Live shows on the macro's next value change.
  Results are cached per parameter id (`macroSteps`), trusted only while the
  text at both ends of the range is unchanged, so a re-bind costs 2 reads; the
  per-value check re-probes past the cache. Ids don't survive a set load, but
  the cache doesn't either: the device reloads with the set.
  **There is no property for the steps — checked with `/debug/info` on a Live
  13 rack (2026-11-25).** A macro's whole member list is `automation_state`,
  `default_value`, `display_value`, `is_enabled`, `is_quantized`, `max`, `min`,
  `name`, `original_name`, `state`, `value`, `str_for_value`: no `value_items`
  member at all, and `is_quantized` 0 even when mapped to a filter type.
  `display_value` is the TARGET's value in its own units (Meld's oscillator
  type → `12`, "Squelch"; a filter type → `1`, "Highpass"; a decay → `493`,
  "493 ms"), so for a quantized target it's the step index — but it gives
  neither the count nor the names, and can't tell a step index from a
  continuous value. An unmapped Live 13 macro reads "0.00 %", not "0".
- **The probe port varies per set:** `[udpreceive]` can bind 2355 etc., not
  2346. Find it with `lsof -nP -iUDP | grep ^Live` and pass `--to <port>` to
  `tools/osc-probe.js`, or every probe silently goes nowhere.
- **Stale ids after a set switch (not Live-13-specific, surfaced while testing):**
  the device reloads with no new handshake, so the app can send ids from the
  previous set, and a stale id can resolve to an unrelated object (the Song).
  Gate any id from the wire on its LOM type — `isTrack`/`isDevice`/`isChain`
  in `liveApi.ts` — never on `apiValid` or `isDeviceSupported` alone (both
  accept the Song and tracks). A stale id landing on a *same-type* object is
  still undetectable device-side.

## Release Process

The `frozen/` directory contains historical releases (`.amxd` device files and `.tosc` TouchOSC templates). Current development happens in `src/` and `Project/`. After building, the `Project/Knobbler4.amxd` file is the distributable device.

Version numbers are manually updated in the changelog and device itself. Releases include the compiled `.amxd` file published to GitHub releases.

**GitHub release assets: only the `.zip` — never images.** plugins.steinkamp.us
serves the device download from `release.assets[0].browser_download_url` (see
`plugins/components/KnobblerSite.tsx` and `DownloadButton.tsx`), i.e. the first
asset. If an announcement image is uploaded as a release *asset*, it can sort
ahead of the `.zip` and the site will hand out the PNG as the device download.
Embed announcement images as GitHub *attachments* (`gh`/API can't create these —
upload via the web release editor, which yields a `github.com/user-attachments/…`
URL) or reference a `raw.githubusercontent.com` URL; do not `gh release upload`
them. `scripts/release.sh <vNN>` builds the correct zip (README.txt + the
`frozen/Knobbler4-<vNN>*.amxd` devices); the zip is uploaded to the release, not
committed to the repo.

**The site picks up a new release within 4 hours, not instantly.**
plugins.steinkamp.us serves release data (the `/version/m4l-Knobbler4` check the
device polls, and the download button) from a file cache refreshed by a cron on
the prod host (`0 */4 * * *` → `npm run sync`; no webhook, no revalidation). To
publish immediately after `gh release create`, run
`ssh lightsail "cd dev/plugins && make sync"` (syncs every plugin and rebuilds the
category bundles), then confirm with
`curl -s https://plugins.steinkamp.us/version/m4l-Knobbler4`.

**`Knobbler4-P3SA.amxd` (Push 3 standalone)** is identical to `Knobbler4.amxd`
except for one group of objects built around the `zero.*` externals (zeroconf
discovery), which Push 3 standalone doesn't support. To regenerate it after a
`Knobbler4.amxd` change: open `Knobbler4`, select that `zero` group, delete it,
and Save As `Knobbler4-P3SA`. (Both load the same compiled `Project/*.js`, so JS
changes apply to both automatically — only patcher edits need this re-sync.)

**Push 3 standalone CAN advertise discovery, through avahi's D-Bus API (proven
2026-11-20).** The publisher is `src/node/k4-advertise.ts`, built by
`yarn build:node` (typecheck via `src/node/tsconfig.json`, then esbuild) into ONE
bundled `Project/k4-advertise.js`, so the frozen device needs no `node_modules`.
It lives outside the root `tsconfig` because it runs under Node 22, not Max's ES5
`[js]`. **Patch wiring (P3SA variant only):** `[node.script k4-advertise.js
@autostart 1]` (`obj-11`), fed by `[live.numbox listenPort]` → `[int]`
(`obj-166`) → `[prepend port]` (`obj-168`); it takes `port <n>` and re-publishes
on change. **Its left outlet goes through `[route ready]` back to that `[int]`'s
left inlet, and the device does not advertise without it.** The patch sends `port`
once, while the device loads, which is before Node has started the script, so
Node for Max drops it and the script waits for a port forever (running process, no
D-Bus connection). The script sends `ready` on start, and the bang re-sends the
stored port (also rebinding `[udpreceive]` to the same port, once). A first test
that worked without this was the race going the other way.

**A port change can leave a stale row on a tablet for up to ~2 minutes, and that
is accepted.** The name carries the port, so a change withdraws the old name and
announces a new one. Captured from the Mac on 2026-11-20: avahi sends the old
name's goodbye (PTR/SRV/TXT, TTL 0) immediately but only ONCE, while the new name
is announced three times. A tablet that misses the single goodbye keeps the old
row until the 120 s SRV TTL runs out. Dropping the port from the name (so a change
only re-announces the SRV) would fix it, but the author chose to keep the port:
it tells several Knobblers on one host apart, and the port rarely changes.
`setPort` also waits 500 ms for the encoder to settle, because re-registering on
every step tripped avahi's rate limit and left the Push unlisted for about a
minute. The name copies the desktop's
`"<host> - Knobbler4 Device :<port>"`. Verified on the Push as `ableton`:
publish, withdraw-on-exit, and rename to `… #2` on a collision. **A collision
with a name on the SAME avahi daemon is an `AddService` error
(`org.freedesktop.Avahi.CollisionError`), not a `StateChanged` collision**; the
script handles both. Identical records from two publishers are NOT a collision
(mDNS conflicts only on differing rdata). On a Mac it logs "system D-Bus
unavailable" and does nothing. The Push runs `avahi-daemon` with no
interface restrictions, and its D-Bus policy lets ANY user call
`EntryGroupNew` → `AddService` → `Commit` (only `SetHostName` is denied). Live
runs as `ableton` (uid 1000), which can't write `/etc/avahi/services` (root-owned)
but can reach the world-writable system bus socket. Node for Max ships on the
Push (`node` v22.18.0 under `.../packages/Node for Max/source/bin/linux/node/`).
A `dbus-next` script bundled with esbuild (`--external:usocket --external:x11`),
run as `ableton`, published `_osc._udp` on an arbitrary port, and the Mac resolved
it at `push.local:<port>`. **The entry group belongs to the publishing bus
connection**, so avahi withdrew it ~0s after the process exited: the
advertisement lives exactly as long as the node process, which tracks the device.
So a `[node.script]` in the P3SA variant can advertise the user's chosen port and
re-publish on a port change (`EntryGroup.Reset` + `AddService` + `Commit`). The
name must contain "Knobbler" for the app to list it; handle the group's
`StateChanged` collision state (two Pushes on one LAN) with
`Server.GetAlternativeServiceName`. A static `/etc/avahi/services/knobbler.service`
(root via SSH) also works, but it hard-codes the port, lists the Push whether or
not the device is loaded, and is likely wiped by a firmware update.

**After freezing the P3SA device, run `python3 scripts/strip-n4m.py
frozen/Knobbler4-vNN-P3SA.amxd` BEFORE committing it.** Freezing a device that
contains a `node.script` makes Max embed the entire Node for Max package (docs,
examples, npm and its `node_modules`) as a `pkg@` entry, "Node for Max/zipfolder":
v76 went from 1 MB to 83 MB, over GitHub's 50 MB warning. Live already ships Node
for Max (the Push too), so the script cuts that entry out and leaves every other
embedded file byte-identical. No Max setting to exclude it was found. It has to
happen before the commit, because a committed 83 MB blob stays in git history (v76's
was removed by rewriting history). `scripts/release.sh` refuses a device that still
embeds a package (`strip-n4m.py --check`). An UNFROZEN device only references
`k4-advertise.js` by name, so a device for the Push must be frozen.

## Editing `.amxd` device files

`.amxd` files are a binary header followed by the patcher JSON and a trailing NUL
(the JSON byte-length is a little-endian uint32 in the 4 bytes right before the
first `{`). **Never edit a `.amxd` with a text editor / Read+Edit — UTF-8
round-tripping corrupts the binary header.** Use the helper instead:

```bash
# extract the JSON to a plain file you can Read/Edit/jq/diff freely
python3 scripts/amxd.py unpack Project/Knobbler4.amxd /tmp/k4.json
# ...edit /tmp/k4.json with any tool...
python3 scripts/amxd.py pack /tmp/k4.json Project/Knobbler4.amxd   # rebuild in place

# or one-shot a jq filter straight into the device (also in place):
python3 scripts/amxd.py jq Project/Knobbler4.amxd '.patcher.parameters."obj-9" = ["Foo","Foo",0]'
```

The header is never reconstructed — `pack`/`jq` copy it verbatim from an existing
`.amxd` (the target itself, or `pack ... --from REF.amxd` to borrow one when
writing a fresh device), patch only the 4-byte length field, and validate the
JSON before writing.
unpack→pack is byte-identical, so it's safe to keep in the loop. Adding/altering
**parameters** (the `patcher.parameters` registry, `parameterbanks`, modulation
indices) is fiddly and interlocks — prefer doing parameter changes in the Max
editor; use this tool for boxes/lines/attributes and inspection.

**Minimal diffs when editing the JSON with Python:** Max's native `.amxd`/`.maxpat`
JSON is 4-space indent, **insertion-ordered keys** (NOT sorted), scalar arrays
inline as `[ a, b, c ]`, empty dict as `{<indent-spaces>}`, and **no trailing
newline**. `json.dump(..., indent=N)` does NOT match this and reformats the whole
file (20k-line diff for a one-attr change). For surgical edits prefer raw-text
`str.replace` on the unpacked JSON; if you must round-trip through `json.load`,
re-serialize with a matching pretty-printer (`json.load` already preserves key
order) and verify it reproduces the unmodified file byte-for-byte before trusting
it.

**Z-order is the ORDER of `patcher.boxes`, and it fails silently.** Max draws a
patcher's boxes back to front from the END of the list, so a box listed LATER is
hidden behind any earlier box it overlaps. Appending a new box to the list
(the obvious script move) puts it behind everything — the Knobbler tab's view
bpatchers were appended after the content-area `panel` (obj-78) and rendered as
a blank area, with nothing in the patcher looking wrong. Insert new presentation
boxes BEFORE whatever they must draw over (`Patch.add(box, before=...)` in
`scripts/migrations/2026-10-knobbler-view.py`).

## Theming UI widgets to follow Live's theme (`themecolor.*`)

Non-`live.*` Max objects (`textedit`, `umenu`, `message`, `panel`, `button`,
`comment`) and several `live.*` color slots use **fixed colors** unless bound to a
Live theme color. Bind via `saved_attribute_attributes`, keeping the literal RGBA
as a cache (Max overwrites it from the theme on load):

```jsonc
"saved_attribute_attributes": { "bgcolor": { "expression": "themecolor.live_control_text_bg" } }
```

**Pick the token by the widget's ROLE in Live's theme taxonomy — NOT by eyeballing
the current color.** (Gotcha: `live_value_arc` is *cyan* in the default theme, not
the orange accent; the orange is `live_control_selection` / `live_lcd_control_fg`.)
The conventions used in this device:

- **Editable text controls** (`textedit`, `umenu`): bg `live_control_text_bg`, text `live_control_fg`. NOTE `umenu`'s background attribute is **`bgfillcolor`**, not `bgcolor`.
- **Buttons on the device surface** (`button`): bg `live_surface_bg`, `outlinecolor` `live_control_fg`, `blinkcolor` `live_lcd_control_fg`.
- **LCD displays** (value readouts) **and the LCD-styled page-tab strip** (`live.tab`): bg `live_lcd_bg`, text `live_lcd_control_fg`, dimmed/inactive text `live_lcd_control_fg_zombie`, selected-tab highlight `live_control_selection`, text-on-selected-tab `live_lcd_bg` (dark for contrast). `live.tab` color attrs: `bgcolor`/`activebgcolor`, `bgoncolor`, `textcolor`, `textoncolor`, `inactivetextoffcolor`, `inactivetextoncolor`, `focusbordercolor`.
- Do **not** use the generic patcher tokens `theme_textcolor`/`theme_textcolor_inverse` on Live widgets — use the `live_*` family.

## Bluhand bank prefetch (`bPre`)

When the app advertises `bPre`, `sendCurrBank` (k4-bluhand) ends by scheduling a prefetch: every OTHER bank of the shown device is read once, nearest banks first, one bank per 15 ms Task tick, and sent as `/bPrefetch '{"bank": k, "v": {"/bval3": …, "/bparam3": …}}'`. `snapshotBank` (k4-bluhandSlots) reads each slot with one scratch LiveAPI re-pointed by id and no observers, producing exactly the fields a bound slot sends (quantItems as a JSON string, the way the app caches it). It runs once per device and layout (`prefetchKey` = device id + every bank's slot list), so a plain bank switch sends nothing more; `pushState` resets the key because a refreshing app has cleared its cache. The app stores the payload on that bank's page and skips the live bank. Live binding still follows every switch and corrects anything that went stale.

## Background prefetch (off-screen sweeps)

Observers only cover the visible window (plus a warm margin), so on a set larger
than the screen a scroll used to reveal strips and clip slots the app knew
nothing about until the debounced `/mixerView`/`/clipView` round trip landed.
Now each windowed module also runs a **sweep**: it reads everything OUTSIDE the
window directly — no observers, so no symbol cost and nothing counting toward
Live's observer ceiling — and sends it as `/mixer/prefetch` and
`/clips/prefetch` (+ `/clips/dims`). The app merges those into the caches the
windowed stream fills, so a scroll paints from last-known values that the
window then corrects. Gated on the app's `pre` capability.

- **`src/sweep.ts` owns the schedule and the cost bounds; the modules own only
  what a unit reads.** LiveAPI reads run on Live's main thread (not audio), so
  the thing protected is Live's UI responsiveness. A pass runs in `SLICE_MS`
  slices (deadline checked after every strip/slot) separated by `GAP_MS`; a
  repeat pass waits `IDLE_FACTOR ×` the previous pass's measured busy time
  (floor `MIN_IDLE_MS`), which caps the long-run average at `1/(1+IDLE_FACTOR)`
  of one thread **regardless of set size**, and repeats stop when the app stops
  pinging (`ctx.clientAlive()`). The policy is pure and unit-tested
  (`src/sweep.test.ts`).
- **Measure, don't guess: `/debug/prefetch`** returns each module's last pass —
  `lastBusyMs` (time inside Live API reads), `lastWallMs`, units read/sent, idle
  chosen. The constants in `sweep.ts` were set from estimates, not a real large
  set; check them against this before tuning anything. **First real numbers
  (Sept 2026, 18 tracks × 35 scenes, UNFROZEN `Project/Knobbler4.amxd`):**
  ~3.3ms per clip slot and ~10.5ms per mixer strip — 15–30× the estimate — so a
  4ms slice overshoots by about one unit and a clip pass held ~21% of Live's
  main thread. Treat these as an upper bound and re-measure on a FROZEN build
  before tuning; dev builds are usually slower. **Frozen v70, same set:** ~1.3ms
  per clip slot (826ms busy over 648 units, 4.7s wall ≈ 17.5% during a pass)
  and ~5.3ms per mixer strip — roughly 2–2.5× faster than unfrozen. Tune the
  constants against frozen numbers, never the dev build's. `/debug/inputRouting` showed the
  input-routing read is NOT the cost (~0.5ms per strip, plain property reads
  ~0.08ms), and on that set "No Input" was the last routing type on every
  armable track, audio (23 choices) and MIDI (13) alike.
- **Only CHANGED units are sent** (`pfSent`: index → track id + record JSON),
  so a repeat pass over a static set is silent on the network. The invariant
  that keeps that honest: **`pfSent` is cleared whenever the app's cache is
  invalid** (module `init` = connect/refresh, a track-list change, a scene-count
  change), and **whatever else moves the app's copy must keep `pfSent` in
  step**. The clip grid does it by RECORDING: `/clips/grid` and `/clips/update`
  send whole cells, so both call `noteCellSent` and the sweep compares against
  what the app really holds. It used to delete the entry for every cell that
  had been on screen instead, and `/debug/prefetch` showed the cost — ~300 of
  630 cells re-sent per pass after an ordinary scroll, with nothing changed in
  Live. The mixer still DELETES the entry for visible strips: its observers send
  per-address deltas, not a whole record, and mirroring them would mean reading
  every strip on each window change. Miss the invariant either way and a unit
  can compare equal to something the app never received, and never be re-sent.
- **The observers and the sweep share one reader each** — `readStripState`
  (multiMixer; also backs `sendStripState`), and `readCellInto` + `cellEntry` +
  the pure `clipCellState` (`src/clipState.ts`) for clips. A second copy would
  drift, and a cell would visibly change when it scrolled into view.
- **The clip sweep reads `clip_slots` per column itself — do NOT route it
  through `ensureTrackSlotIds`.** That cache is invalidated only by the
  scene-count watcher, which isn't created until the clips page opens, so a
  sweep filling it early could leave stale slot ids for when it does.
- **Mixer commands work on ANY strip now (cold strips).** `getStrip` used to
  return null outside the visible window, silently dropping the command. That was
  masked while the app had no value for such a strip (its MixerStrip refused
  input until one arrived) — prefetch removes the mask, so a fader grabbed right
  after a scroll would move on screen while Live ignored it. `bindCold` re-points
  ONE shared, strip-shaped set of non-observing handles by id, so every command
  handler works unchanged; the sweep reads through the same handles. Because no
  observer reports a cold (or warm-but-not-visible) strip, handlers whose result
  the app wouldn't otherwise hear echo it themselves — gate that on
  `isObserved(strip)`.

## Max symbol-table interning & LiveAPI observer lifecycle (`[v8]` M4L)

> This section doubles as the source notes for a blog post — it keeps the full
> investigation (symptom → method → measurements → mechanism → fix), not just the
> rules. Reproduce any claim with the `k4-symbolTest` harness (below).

### Symptom

On medium+ sets (here: **37 tracks × 13 scenes, 432 clip cells**) Knobbler's
performance degrades over a session. There's a clear correlation with Max's
**global symbol table** size (`; max size` → "N symbols in memory"). Opening a set
+ connecting sits near ~34–45k symbols; once it climbs past ~100k, performance is
severely degraded. Symbols are **interned permanently** — `gensym` never frees
them until Max quits — and in M4L, Max runs *inside* Live's process, so this is
the table the device shares with Live's LOM. The question: what interns, and what
grows without bound?

### Method — the `k4-symbolTest` harness

`src/k4-symbolTest.ts` loads in a `[v8]` object whose **outlet 1** is wired to a
`[; max size]` message; `reportSize()` bangs it after every command so each op
prints the resulting symbol count. **outlet 0** is the string-interning probe.
`prep` seeds 200k shared-prefix symbols and `bench` times re-looking-them-up, so a
post-op `bench` slowdown corroborates that an op interned (the count delta is the
primary signal). Always run in a **fresh Max launch** — the table is global.

### Measurements (Live 12.4, Max 9.1.4, `[v8]`)

| Path exercised | Result | Verdict |
|---|---|---|
| `prep` — outlet 200k distinct **primitive strings** | +200,002 symbols | **outletting a primitive string interns ~1:1** |
| `stressReadStrSweep` — `LiveAPI.call('str_for_value', v)` over **59,715 distinct** display strings | **+13**, no `bench` slowdown | **string READS do NOT intern** in `[v8]` (returned as `t_string`, not `gensym`'d) |
| `stressPathSet` — assign 1,000 distinct `api.path = '…'` | +1,014 | **path WRITES intern ~1:1** |
| `stressObsCreate` — create **+ detach** 2,000 observers on ONE already-interned object | **+12,018 (~6 / observer)**, `bench` 95→144ms | **observer TEARDOWN leaks ~6 permanent symbols each; detach never frees them** |
| `stressObsReuse` — re-point ONE observer's `.id` 2,000× | **+8 (~0)** | **re-pointing a reused observer is free** |
| Mixer page *entry* (~234 observers created and **kept alive**) | +4 | **observer CREATE is ~free** (the leak is on teardown) |
| OSC output (`rawbytes` byte list, Max ≥ 9.1.0) | 0 | addresses + string args are encoded to UTF-8 **bytes**, never atoms |

### Mechanism / rules (what to remember)

- **`.path =` and `new LiveAPI(cb, 'live_set …')` intern** the path string (~1 symbol per distinct path). **`.id = N` is numeric and interns nothing.** `'id ' + n` passed as a path is a *string* → interns; use `.id = n` instead.
- **LiveAPI string reads don't intern** in `[v8]` (`.get('name')`, `.get('value_items')`, `.call('str_for_value', …)`), even thousands of distinct results. Same family as the `new String(...)` → `t_string` outlet trick. So display-string churn is **not** a symbol source here.
- **Id-list reads don't intern** (`.get('clip_slots'/'devices'/'sends'/'scenes'/'clip')` return id arrays) — so you can navigate the whole object graph by id for free.
- **Observer create is ~free; observer teardown leaks ~6 symbols; re-point is free.** This is the big one: **tearing down and recreating observers is an unbounded leak**, and detaching does not give the symbols back.
- **`rawbytes` OSC output is symbol-clean** (Max ≥ 9.1.0). Numerics never intern; the only legacy interning source is the `< 9.1.0` native `addr value` fallback (strings) — already gated off (`RAWBYTES_OK`).

### Where it bit us (per-page deltas, same set)

- **Mixer page entry:** +800 → **+3** after binding strip observers by `.id` (id-list reads + `obsById`) instead of by path. (`k4-multiMixer`.)
- **Clips page entry:** +4,054 — id-binding `k4-clipView` made it **markedly faster** (no per-cell path resolution) but did **not** cut the symbols, because the source isn't paths.
- **Scrolling either grid back-and-forth keeps adding thousands per pass** (clips: +10.7k, +2.5k, +1.3k, … ; mixer: +0.5–1.3k). This is the **45k→100k driver**: the windowing keeps a `WARM_MARGIN` buffer and **evicts (detaches) + recreates** observers as cells/strips scroll in and out — i.e. the exact teardown-churn leak, ~6 symbols × every observer × every pass.

### The fix — bind by id, then POOL observers (re-point, never churn)

Two layers, both validated by the harness:

1. **Bind observers by `.id`, not path.** Resolve an object's id once (it's already
   known for tracks, or comes from a non-interning id-list read for children:
   `.get('mixer_device'/'volume'/'panning'/'sends'/'clip_slots'/'clip'/'scenes')`),
   then `new LiveAPI(cb, ''); api.id = id; api.property = prop` (helper: `obsById`).
   The `''` ctor path is interned once globally. Kills per-object path interning
   **and** is ~1.7× faster (no path resolution). Done in `k4-multiMixer` and
   `k4-clipView`.

2. **Pool observers and re-point on scroll instead of evict+recreate.** Because
   teardown leaks and re-point is free, the windowing must **reuse** observer
   objects. In `applyWindow`, compute `toAdd` (newly-warm) and `toRemove`
   (now-cold), **pair them**, and for each pair *re-point* the existing observer
   set to the new target (`api.id = newId; api.property = prop`). Park leftover
   removes in a **free pool**; pull from it for leftover adds; only `new LiveAPI`
   when the pool is empty (one-time growth). Real teardown happens **only** on a
   full rebuild (track-list / scene-count change). On steady scrolling the window
   size is constant, so `|toAdd| == |toRemove|` every step → every scroll is pure
   re-pointing → **zero teardown, zero leak**, and faster. A fixed pool also
   **bounds the resident observer count by construction**, which is what the
   original eviction (commit 94e86ea) was protecting against (Live's LiveAPI
   observer ceiling — important for multiplayer: N device instances on one set).
   Edge cases: the **master strip** (no mute/solo/arm) sits at a fixed edge, so its
   rare in/out transitions can tear-down/recreate just those few observers; **send
   count** is constant per set (= number of return tracks), so pooled send
   observers re-point cleanly (a returns-count change triggers a full rebuild
   anyway).

3. **Full-rebuild paths must park too, and stay incremental.** `k4-multiMixer`
   keys strips by **track id** (stable), so adding a track just creates one new
   strip and leaves the rest untouched — incremental for free. `k4-clipView` keys
   cells by **position** (col,row), which shifts on insert, so its rebuild on a
   track/scene change (a) **parks** residents into the pool instead of tearing them
   down (else adding a track on the clips page flooded ~+4000 from the whole-grid
   detach), and (b) re-points **only the columns whose track id actually changed**
   (`reconcileTrackChange`) — appending touches nothing but the new column. Re-point
   is free, so even insert-at-front adds no symbols; the only delta is first-touch
   of the genuinely new objects.

### Results (measured — 37 tracks, 13 scenes, 432 clips; `[v8]`, Max 9.1.4)

| Action | Before | After |
|---|---|---|
| Mixer page entry | +800 | **+3** |
| Mixer scroll, per back-and-forth pass | +850–1,260 (unbounded) | **+0** (after one-time strip create) |
| Clips page entry + first scroll | n/a | ~+7,500 one-time, then flat |
| Clips scroll, per pass | +1,300–10,700 (unbounded) | **+0** |
| Add a track — mixer page | — | **+68** (one new strip) |
| Add a track — clips page | **+4,000** | **+30–270** (one new column) |
| Session trajectory | climbs past 100k → degraded | **plateaus ~49k and holds** |

Everything left after the fix is **bounded one-time first-touch** — Live interning
its own clip/track objects the first time we observe them. It saturates once the
grid has been explored once and never climbs again, which is the whole point: the
table went from monotonically growing (a correctness-class memory bug) to a flat
plateau well under the degradation threshold.

### Blog-post arc (for the separate writeup)

1. The mystery: a parameter controller that gets slow on big sets, tracked to a
   monotonically growing Max symbol table (and Max-in-Live shares that table).
2. Building a measurement harness instead of guessing (`prep`/`bench`/stress ops,
   `[; max size]` readout, fresh-launch discipline).
3. Falsifying the obvious suspect: `str_for_value` display strings — 59,715
   distinct → +13. Reads don't intern in `[v8]`. (Lesson: measure before cutting.)
4. Finding path writes (~1:1) and fixing the mixer page (+800 → +3) by binding
   observers by id — but clips wouldn't budge.
5. The real culprit: **observer teardown leaks (~6 symbols each, never freed);
   scroll churn is unbounded** — isolated with create+detach vs. re-point probes
   (+12,018 vs. +8).
6. The payoff: a **bounded observer pool** that re-points on scroll — flattens the
   leak, bounds resident observers, and runs faster. One pattern that fixes a
   correctness-class bug (unbounded memory) and a performance bug at once.

## Reading the live symbol count over OSC (integration-test harness)

The Max global symbol count has **no programmatic API** — `; max size` only
prints to the Max Console; the `[console]` object has no outlets; no `max`
message replies to a `[receive]`. The device exposes it over OSC anyway via a
file round-trip, in `src/k4-debug.ts` (folded into `[v8 knobbler]`):

- **`/debug/symbolCount`** → replies `/debug/symbolCount <n>`. Sequence:
  `messnamed('k4dbgConsole','clear')` → `messnamed('max','size')` → (Task 80ms)
  `[console] write /tmp/k4_symcount.txt` → (Task 80ms) `File.readstring` + regex
  `/([\d,]+)\s+symbols?/i` → `osc(...)`. Needs the patcher pair
  `[r k4dbgConsole] -> [console]` (added to `Knobbler4.amxd` — obj-905/906;
  re-add to the P3SA device at release sync). Verified end-to-end June 2026
  (~190–340ms round-trip).
- **`/debug/bench`** → replies `/debug/bench <medianMs>`, a *relative* leak
  signal (re-look-up a seeded cohort). **Seeding interns ~50k symbols ONCE** —
  do NOT run it against a live working set you care about; use a throwaway set.

**`tools/osc-probe.js`** — host-side OSC send/recv tool (dep-free, the seed of
the app emulator). Topology: device **receives on 2346**, sends to
**127.0.0.1:2347** by default. Run on the **HOST**, not the devcontainer (it must
reach Live's `[udpreceive]`). E.g.
`node tools/osc-probe.js --listen 9999 /debug/symbolCount` (binds 9999,
`/connect`s to redirect replies to itself, sends, decodes the OSC reply). Default
listen 2347 collides if the real app is running — pick a free `--listen` port.

**To probe a Live object without touching the app's connection:** send
`node tools/osc-probe.js --no-connect --wait 1500 /debug/info "<path>"` (no
`/connect`, so replies still go to the iPad) and read
`/tmp/k4_debug_info.json`, which `/debug/info` also writes. Its `info` field
is Live's member list for the object, the quickest way to settle "does Live
expose X on Y". Used Dec 2026 to confirm a clip has `warping`/`warp_mode`/warp
markers but none of the warp-mode settings (those are on Simpler's sample).

**`tools/pcap-decode.js`** — decodes a packet capture of app↔device traffic
(run on the HOST; only the capture needs root):
`sudo tcpdump -i any -n -s 0 -w /tmp/k4.pcap 'udp port 2346 or udp port 2347'`,
then `node tools/pcap-decode.js /tmp/k4.pcap`. Prints the handshake with both
capability lists, window/page requests, prefetch traffic, every chunked
transfer (with its columnar key and whether it arrived intact), and per-address
counts. Passive — unlike `osc-probe` it never touches the iPad's connection, so
reach for it first when "the device isn't sending X". It found the Setup
screen's `/syn` carrying a stale capability list (no `pre`) in one pass.

**`tools/osc.js`** — shared OSC codec (`encodeMessage`/`decodePacket`) + an async
`OscClient` (timestamped message log + `waitFor(pred)`), the host-side seed of the
app emulator. **`tools/e2e-test.js`** — phased end-to-end tester that drives the
LIVE device and scores each cycle for correctness (expected replies arrived) and
performance (round-trip ms + symbol delta via `/debug/symbolCount`):
- Phase 1 connect/handshake (`/connect`+`/syn` → `/ack`,`/sendState`,`/nav/currTrackId`,`/visibleTracks`)
- Phase 2 clips entry (`/page/clips`+`/clipView "[l,t,r,b]"` → `/clips/grid`,`/clips/scenes`,`/clips/trackInfo`)
- Phase 3 mixer entry (`/page/mixer`+`/mixerView "[l,count]"` → per-strip `/mixer/N/*`,`/mixer/soloCount`)

Run: `node tools/e2e-test.js --listen 9100`. Gotchas baked in: declares NO caps
(version-only `/syn`) so the device sends plain OSC (no `/batch`/chunk/columnar —
decoding those is the next emulator layer); `/clipView`/`/mixerView` take a single
**JSON-string** arg (`JSON.parse`); mixer only re-emits **newly-visible** strips,
so phase 3 parks the window off-screen (`[9999,1]`) then to `[0,8]` to force a
genuine entry; `/sendMixerView` is a `/btnRefresh` signal, NOT a page-entry one.
Observed: clips entry ~+1k symbols (first-touch, bounded), mixer entry ~+2 (pooled
re-point, no leak) — the tester quantifies the leak-vs-plateau behavior above.

## Important Notes

- **Remember to commit compiled JavaScript files** from `Project/` directory - they are build artifacts currently tracked in git
- **Test in Ableton Live**: Changes require testing in an actual Live set with the device loaded
- **OSC Testing**: Use OSC debugging tools or the actual tablet app to test message handling
- **Debouncing**: When adding new parameter observers, always implement debouncing to prevent feedback loops
- **Max Console**: Check Max's console window for JavaScript errors and log output during development
- **LiveAPI `.id` returns a string** (even though `@types/maxmsp` declares it
  `number`): `"0"` for an object that doesn't resolve. So `if (api.id)` is TRUE
  for an invalid object and `api.id === 0` is FALSE for a real 0 — both silent.
  **Read it through `apiId(api)` / `apiValid(api)` from `src/liveApi.ts`**, never
  by hand. (The older `+obj.id === 0` idiom is correct but is being replaced by
  `apiValid`.) When passing an id to another LiveAPI's `.id` setter, it must be
  an integer — `apiId()` already returns one.
- **Max `require()` does NOT cache modules**: Each `require('./utils')` in a different file creates a separate module instance with its own state — even within the single `[v8 knobbler]`. If `knobbler.js` and `knobblerCore.js` both require `utils.js`, they get independent copies (independent `oscSink`, `_instancePrefix`, etc.). So: reach siblings/services through the `ctx` the entry injects (never import another feature module directly — you'd get a dead instance), and each module calls `setOscSink(ctx.osc)` in `init` to point its own `utils` at the shared batch buffer. See the "Single-`[v8 knobbler]` architecture" section.
- **`new Dict(name)` resets parameter-enabled dicts**: Creating a new `Dict` reference to a parameter-enabled `[dict]` can reset its contents. Cache `Dict` references as singletons instead of creating new ones on each access.
- **Dict persistence**: One shared `settingsDict` with `parameter_enable` stores all settings. Per-instance keys (xyPairs, metersEnabled) are prefixed with the device's `---` value via `saveInstanceSetting`/`loadInstanceSetting`. Shared keys (clientVersion, clientCapabilities, visibleTracks) use `saveSetting`/`loadSetting` without prefix. The `---` prefix is sent to [js] objects via `setDictPrefix` from the `live.thisdevice` init chain.
