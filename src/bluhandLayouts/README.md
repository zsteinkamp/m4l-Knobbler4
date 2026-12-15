# Bluhand layouts

One file per device class (`Echo.yaml`, `InstrumentMeld.yaml`), written for
Bluhand: the performing musician's surface. Push's banks
(`src/pushBanks/<version>.yaml`) are reference for how Ableton groups a
device, never the source. A device with a layout here uses it in every Live
version; a device without one still gets Push's banks plus
`bankOverrides.yaml` until it is migrated.

## Format

```yaml
banks:            # in order; Bluhand shows them two to a page (top, bottom)
  Main: ['A', 'B', '-', ...]     # exactly 8 slots; '-' is an empty slot
  Delay:
    - 'L Time @ L Sync=Off ; L Synced'   # conditional slot (k4-condSlots)
omit:             # parameters deliberately not shown (Device On never is)
  - 'Repitch Smoothing Time'
```

A slot names a parameter by its name or its original name, or a Bluhand
control (k4-controls: selectors, device properties). Slots are laid out by
position, exactly as written. One layout serves every Live version: where a
version differs, a condition picks the slot (`'New @ New? ; Old'`).

## Rules (the coverage test enforces the checkable ones)

- **Page 1 is the device's core sound**: what a performer reaches for first.
- **Nothing twice on a page.** A knob may repeat on another page if it truly
  belongs to both.
- **A switch sits beside, or directly above, what it switches.**
- **Lay parallel units out; don't select between them.** Two or more of the
  same thing (Meld's engines, Operator's oscillators, Analog's channels,
  Collision's resonators, Delay's channels) get one row each, A over B, in the
  same columns, so they read side by side and nothing hides behind a switch.
  Name the banks "X A"/"X B" (or "X 1"/"X 2"): the page shows as "X", or
  "X A/B" and "X C/D" when a device has more than one such page.
- **A selector appears once**, on the bank whose knobs it changes. Keep one
  only where laying the units out would take many near-identical pages.
- **Gaps go at the ends of rows**, not in the middle, unless they keep a
  switch above its knob.
- **No Options bank**: every switch is placed deliberately.
- **Coverage**: every parameter of the device, in every Live version audited
  (`src/liveParams/`), is on some page or in `omit`. A Live update that adds
  or renames a parameter fails the test with its name.

## After a Live update

1. Audit: open a throwaway set with Knobbler4, then
   `node tools/osc-probe.js --no-connect --wait 20000 /debug/audit` and
   `node scripts/bluhand-layouts/import-audit.js`.
2. Re-import Push (`scripts/push-banks/import.sh "<Live.app>"`) and read the
   diff: a device whose Push banks changed is a canary for one to review.
3. Run the tests and fix what the coverage test reports.
