<!-- GENERATED FILE — do not edit by hand.
     Source: knobbler-native/lib/releaseNotes.tsx
     Regenerate: cd knobbler-native && make app-release-notes -->

## Knobbler App Release Notes

These are the release notes for the Knobbler **app** on your iPad, iPhone or Android device. For the Max for Live **device** changelog, see the [GitHub releases](https://github.com/zsteinkamp/m4l-Knobbler4/releases). Notes marked _(iOS only)_ or _(Android only)_ apply to just that platform.

### 2026.12.24 — December 24, 2026

- More visual polish, especially in Current Param, the Mixer and the navigation panel
- The shortcut for the selected device now lights up

![Knobbler page with Current Param locked to the crossfader](images/app-releases/2026.12.24-knobbler.png)

![Bluhand page with the selected device’s shortcut lit](images/app-releases/2026.12.24-bluhand.png)

![Mixer page with colored sends, pan and faders](images/app-releases/2026.12.24-mixer.png)

![Split page with clips above the mixer](images/app-releases/2026.12.24-split.png)

### 2026.12.21 — December 21, 2026

- A new look: a black background, fader caps you can grab, and each track’s color carried through its strip, sliders and buttons. Controls light up softly while you touch them, and values are larger and easier to read
- Hold a track’s name on the Mixer, Clips or Split page to rename the track or change its color. Requires Knobbler4 device v71 or newer
- New envelope control in Bluhand: attack, decay, sustain and release become one shape you drag. Turn it on with Envelopes in Bluhand under Settings → Device. Requires Knobbler4 device v84 or newer
- The Current Param slider can now stay on the master crossfader while you select other parameters. Requires Knobbler4 device v84 or newer
- Colors now match the Push’s screen when you’re connected to a Push. Requires Knobbler4 device v84 or newer
- Setup is much more responsive: switches and tabs react as soon as you tap them
- XY pads in Bluhand no longer let you move a parameter that a macro controls
- Fixed a newly connected USB cable sometimes not showing up under Available devices until you restarted Knobbler _(iOS only)_

### 2026.12.14 — December 14, 2026

- Switching Bluhand banks is much faster: the other banks of a device are loaded in the background, so they show at once. Requires Knobbler4 device v83 or newer
- A parameter with two named choices, like Left and Right, now shows as two buttons instead of an on/off toggle
- In Map mode, Bluhand controls that can’t be mapped to a Knobbler slot are no longer offered as a source, and tapping one flashes red. Requires Knobbler4 device v83 or newer

### 2026.12.13 — December 13, 2026

- Fixed Live Set Navigation on some tablets, where a track’s devices could overlap the tracks below them
- Setup → Debug now shows your device’s model and OS version, handy to include when you report a problem
- Fixed the Delete Clip button being hidden behind the keyboard on phones

### 2026.12.5 — December 5, 2026

- Racks now unfold in the Mixer and Split pages like groups do, just as in Live’s mixer: tap the arrow on an Instrument or Drum Rack track to show a strip for each chain, with volume, pan, mute and solo. Racks inside a chain unfold too, and folding in Knobbler folds in Live. Requires Knobbler4 device v82 or newer
- New Chains view in Bluhand (Pro): on a rack, switch from Macros to Chains for a mixer strip per chain, with sends on a Drum Rack, plus the rack’s Chain Select. Requires Knobbler4 device v82 or newer
- Layout mode has a delete button on each mapped slot, to unmap it in one tap

### 2026.12.3 — December 3, 2026

- Activate or deactivate a clip: hold it on the Clips or Split page and tap Deactivate Clip. Deactivated clips now show gray with a stop square, as they do in Live. Requires Knobbler4 device v81 or newer
- New Knobbler newsletter: new features as they happen, plus tips and workflows. Sign up with just your email address, under Newsletter in Setup
- Dialogs for renaming clips, scenes, tracks and devices no longer jump up the screen as the keyboard opens

### 2026.11.30 — November 30, 2026

- Clearer steps for getting your access back if you already bought Knobbler and are asked to purchase it again

### 2026.11.28 — November 28, 2026

- Put a whole Bluhand XY pad on a Knobbler page: tap one of the pad’s parameter names to pick the pad, then tap a Knobbler slot. Both parameters land there side by side, already joined into a pad. Tap the name again to pick just that parameter, and a third time to cancel
- Fixed the free trial sometimes leaving no way to buy Knobbler
- If the free trial ends on a device that has never been online, Knobbler now asks you to connect to the internet to buy or restore, instead of showing a store that can’t load

![A Bluhand XY pad mapped onto a Knobbler page](images/app-releases/2026.11.28-xy-map-knobbler.png)

### 2026.11.25 — November 25, 2026

- In Live 13, a rack macro mapped to a parameter with named values, like a filter type or an oscillator shape, now shows as buttons on Knobbler and Bluhand pages, one per value, just like the parameter itself. Requires Knobbler4 device v79 or newer
- Playing clips now have a border in their own color, and playing and triggered clips flash in time instead of pulsing
- Refresh is now a full reconnect, and it has the same name everywhere: the toolbar button and the connection status in Setup do the same thing
- Pan Above Fader is now on by default. Turn it off in Settings → Mixer
- Fixed the sidebar mixer strip when soloing: the Solo button lights up whether you solo in Live or in Knobbler, and the strip no longer greys out. Requires Knobbler4 device v79 or newer
- Fixed a volume fader springing back to the wrong level
- Lighter and smoother overall, especially on large sets: less work for every update from Live, on every page

![Rack macros with named values shown as buttons](images/app-releases/2026.11.25-rack-buttons.jpg)

![Rack macro buttons on a Knobbler page](images/app-releases/2026.11.25-rack-buttons2.jpg)

### 2026.11.22 — November 22, 2026

- Lock Bluhand to the device it shows with the new button to the right of its banks and variations. While it’s locked, you can select other tracks and devices, in Live or in Knobbler, and Bluhand stays put. Requires Knobbler4 device v78 or newer

![Bluhand locked to its device](images/app-releases/2026.11.22-bluhand-lock.jpg)

### 2026.11.16 — November 16, 2026

- Push 3 Standalone now appears under Available devices in Setup, just like a computer: tap it to connect, with no address to type. It shows the Device Port you’ve set, and leaves the list when Knobbler is removed from the set. Requires Knobbler4 device v76 or newer
- Bluhand now makes an XY pad on its own when two neighboring parameters belong together: Frequency and Resonance, X and Y, Pan and Tilt, Time and Feedback. Rename two rack macros to X and Y and they join into a pad straight away. Turn it off with Auto XY Pads in Bluhand under Settings → Device. Requires Knobbler4 device v77 or newer
- Setup responds instantly when you pick a device or clear the connection, and connecting is more reliable: tapping a device always connects afresh, even the one already selected
- Switching Bluhand banks is snappier
- Put the pan slider above the fader instead of below it with Pan Above Fader in Settings → Mixer
- Connect over an Ethernet cable: a USB Ethernet adapter on your iPad or iPhone, cabled to one on your computer or in the USB-A port of a Push 3 Standalone. There’s nothing to set up: about 30 seconds after you plug in, the device shows up under Available devices, marked USB. With a Mac, a plain USB cable works too; Ethernet is the wired option for a Windows computer or Push 3 Standalone _(iOS only)_
- Connect over an Ethernet cable: a USB-C Ethernet adapter on your tablet, cabled to one on your computer or in the USB-A port of a Push 3 Standalone. Set a manual IP once in the tablet’s Ethernet settings (see Manual IP in the setup guide); the device then shows up under Available devices, marked USB. With a Windows computer, a plain USB cable with USB tethering works too; Ethernet is the wired option for a Mac or Push 3 Standalone _(Android only)_

![Push 3 Standalone listed under Available devices](images/app-releases/2026.11.16-push-advertise.png)

![Bluhand joining two parameters into an XY pad on its own](images/app-releases/2026.11.16-auto-xy.jpg)

![An iPad cabled to a Push 3 Standalone with USB Ethernet adapters](images/app-releases/2026.11.16-push-ipad-ethernet.jpg)

![Mixer with the pan slider above the fader](images/app-releases/2026.11.16-mixer-pan-top.jpg)

### 2026.11.6 — November 6, 2026

- A Knobbler slot can now be a button instead of a fader. In Layout mode, set any mapped slot to Momentary or Toggle and it jumps between two parameter values you pick, defaulting to the parameter’s full range. Requires Knobbler4 device v74 or newer
- The Session page is now Split: a two-pane screen where each pane shows the Mixer, Clips, Knobbler or Bluhand — tap the bar at the top of a pane to switch it. Put Knobbler in both panes to keep two pages on screen at once, each pane on its own page

### 2026.10.21 — October 21, 2026

- USB connections to a Mac are now discovered automatically, so using Knobbler over a cable is as simple as Wi-Fi: plug your iPad or iPhone into the Mac running Live, and the Mac appears a second time under Available devices, marked USB. Tap it to connect through the cable. No IP addresses to look up. USB connections to a Windows computer are not supported; use Wi-Fi there _(iOS only)_
- USB connections to a Windows computer are now discovered automatically, so using Knobbler over a cable is as simple as Wi-Fi: plug your tablet or phone into the Windows computer running Live and turn on USB tethering in Settings (under Mobile Hotspot and Tethering). The computer appears a second time under Available devices, marked USB. Tap it to connect. USB tethering turns off whenever you unplug, and if connecting says "No response", allow Ableton Live on Public networks in Windows Firewall (see the setup guide). Requires Android 14 or newer. USB connections to a Mac are not supported; use Wi-Fi there _(Android only)_

![A Mac listed twice in Setup, once marked USB](images/app-releases/2026.10.21-usb-connect.png)

![USB tethering switch in Android Settings](images/usb-connection/android-tether.jpg)

### 2026.10.10 — October 10, 2026

- Put a rack’s macro variations on a Knobbler page (requires Knobbler4 device v74 or newer): on Bluhand, tap the Map button, tap the rack’s variations, then tap a Knobbler slot. Tap a variation to recall it. Once you move a macro it shows an asterisk (“2*”), and tapping it again restores what the variation stored
- On the Clips and Session pages, a scene button blinks while its scene waits to start, just like a launched clip, and the Stop All button blinks while everything waits to stop (requires Knobbler4 device v74 or newer)
- Parameters with many choices, like a delay’s time divisions, stay readable: their buttons keep a comfortable size and scroll when they don’t all fit
- Fix: on phones in landscape, opening a window like Pan & Sends no longer flips the screen to the portrait layout

### 2026.10.9 — October 9, 2026

- Name your Knobbler pages, and have up to 16 of them per Live set instead of two (requires Knobbler4 device v73 or newer). Tap a page button to switch to it, hold one to rename or delete it, hold and drag it to reorder, and tap + to add a page
- Layout mode, in place of XY Join: tap Layout above the sliders to join or split XY pads. On tablets you can also drag any fader or XY pad to another spot, or hold it at the edge of the screen to move it to another page
- Cue volume on the Main strip (requires Knobbler4 device v72 or newer): the slider just above the Main fader sets Live’s Cue level for your headphones. Double-tap it to reset
- The labels on send, pan and crossfader sliders stay readable at high levels instead of disappearing behind the slider’s fill

### 2026.10.6 — October 6, 2026

- Smoother and more responsive, especially with large sets: Knobbler now uses much less memory and processing power while meters are running and sliders are moving
- Grab a slider, fader or XY pad while it springs back and it follows your finger right away. Before, it moved a little and then stopped until you lifted your finger and grabbed it again
- New Navigation Panel Width setting on tablets: choose Wide, Normal or Narrow in Setup > Settings
- Live Set Navigation now animates: tracks, devices and chains slide open and closed as you move around your set

### 2026.9.28 — September 28, 2026

- On tablets, swipe left and right on the Bluhand page to move between parameter banks. Each bank has its own page, so the next bank’s sliders slide into view as you swipe
- Fixed a scroll position that could jump on the first touch after switching pages

### 2026.9.24 — September 24, 2026

- Parameters with many choices, like a filter type, now show every choice as a button in a scrolling list instead of falling back to a slider

### 2026.9.22 — September 22, 2026

- Edit your set from Live Set Navigation (requires Knobbler4 device v71 or newer). Long-press a track or chain to rename it or change its color, or a device to rename or delete it. Drag devices to reorder them. Group tracks now fold with the arrow button beside them
- New Plug-in Windows setting (requires Knobbler4 device v71 or newer and Live 12.4.3 or newer): the plug-in window opens automatically as Knobbler moves to a plug-in, and closes when it moves on. Toggle it from the toolbar or Setup > Settings > Device
- Follow Live Selection is now also in Setup > Settings > Device, next to the new Plug-in Windows setting
- Settings stored in the Knobbler device, like Level Meters and Follow Selection, are now greyed out until you connect, so they can no longer flip back on their own when the device connects
- Live Set Navigation shows “No devices” under a track that has none
- Pressing Refresh no longer scrolls the Mixer and Clips pages back to the start

![Plug-in Windows setting](images/app-releases/2026.9.22-plugin-windows.png)

### 2026.9.14 — September 14, 2026

- Every page is now ready before you open it. Knobbler loads the Mixer, Clips and Session pages in the background after connecting, so even the first switch from Setup is instant
- On big sets, the tracks and clips just off screen are already filled in when you scroll to them, instead of appearing a moment later (requires Knobbler4 device v70 or newer)

### 2026.9.13 — September 13, 2026

- Fixed a Mixer fader that could get stuck showing -inf after pressing Refresh, even though the track in Live was at a normal level
- Scrolling quickly through a big Mixer or Session page no longer briefly shows the wrong fader or volume on strips coming into view

### 2026.9.12 — September 12, 2026

- More work on scrolling: the Mixer, Clips and Session pages are now about twice as responsive to your finger. Changing direction mid-drag, or reaching out to stop a moving grid, happens right away instead of a moment later
- Scrolling now uses your device’s own scrolling, so the fling, the slow-down and the bounce at the edges feel like everything else on your device
- Faders and sliders respond more immediately, especially on a busy set with meters running

### 2026.9.9 — September 9, 2026

- Big sets scroll dramatically faster. The Mixer, Clips and Session pages no longer rebuild their contents as you scroll, so panning stays smooth with 50+ tracks
- Mixer strips now appear the moment the page opens instead of filling in a moment later
- Fixed a freeze that could happen when scrolling quickly back and forth on a large set

### 2026.8.31 — August 31, 2026

- Knobbler keeps working after the trial ends. The Knobbler and Bluhand pages, Device Shortcuts and Current Param are now free forever — the same set the original TouchOSC template had
- The Mixer, Clips, Session and Live Set Navigation pages come with the paid version and now show a on their tab. They stay fully usable during your trial
- Knobbler is now free to download with the same 30-day trial. If you already bought it, you keep everything — no action needed _(Android only)_
- Full Screen is now on by default, for more room to play. Turn it off in Setup > Settings if you want the status bar back

### 2026.8.12 — August 12, 2026

- Reorder your Device Shortcuts (requires Knobbler4 device v70 or newer) — tap the Map button, tap a shortcut button to pick it up, then tap another shortcut to swap the two devices (or an empty button to move it there)
- If you already own Knobbler and are ever asked to purchase it again, the purchase screen now has an “Already bought Knobbler?” link that walks you through getting your access back

### 2026.8.4 — August 4, 2026

- Track Width: long-press the Width button in the toolbar and slide left or right to resize the track columns on the Mixer, Session, and Clips pages — whatever is in the middle of the screen stays put as they resize. Double-tap the panel to return to 100%; your setting is remembered
- New Scroll Lock setting (Setup > Settings > Mixer): when on, a fader drag on the mixer page can no longer slip sideways into an accidental left/right pan
- Fix: on the Clips page, the empty area beside a grid with only a few tracks can now be dragged to scroll

![Mixer with narrow tracks](images/app-releases/2026.8.4-track-width-narrow.png)

![Mixer with wide tracks](images/app-releases/2026.8.4-track-width-wide.png)

### 2026.6.17 — June 17, 2026

- Clip progress now appears on the Session page too — playing clips show the same phase pie, play count, and loop length as the Clips page (requires Knobbler4 device v68 or newer)
- Fix: the What’s New window now scrolls on phone
- Fix: a recording clip now shows its growing length (bars.beats.16ths) like Live, instead of a huge number
- A clip slot triggered to record now pulses its border until recording begins (even with the transport stopped), like Live, requires device v68 or newer

![Session page clips showing progress and play count](images/app-releases/2026.6.17-clip-play-count.jpg)

![A recording clip showing its growing length](images/app-releases/2026.6.17-clip-record-length.jpg)

### 2026.6.15 — June 15, 2026

- Live clip progress (requires Knobbler4 device v67 or newer) — playing clips show a phase pie that fills as the clip plays, along with the current beat and play count; clips with a pending stop flash until they actually stop
- Setup ▸ Connection redesigned for a clearer, simpler connection flow
- Mixer track-name headers now match the text color and height of the track buttons in the side nav, with return and main tracks showing their icons
- The Tips popup can now be dragged around the screen, with a swipeable tip carousel
- Page nav now adapts to smaller tablet screens and windows — tab labels no longer overflow or clip into one another on narrower layouts
- Fixes: X-Y pad halves that straddle two rows now render instead of disappearing; X-Y pad gradients refresh correctly on rotation and resize

![Playing clips with phase pies, beat and play count](images/app-releases/2026.6.15-clips-progress.png)

### 2026.6.2 — June 2, 2026

- Instant page switching, now even on the largest sets — moving between the Knobbler, Bluhand, Mixer, Session, and Clips pages is immediate no matter how big your Live set is
- Volume fader now mirrors Ableton Live's fader exactly — the handle sits at the same height as Live's fader at every level
- Fix: Tempo box now works — long-press and slide to nudge the tempo, or tap to type a value _(Android only)_
- Many more reliability and performance enhancements making this the best Knobbler yet!

### 2026.5.25 — May 25, 2026

- Multiplayer Knobbler (requires Knobbler4 device v64): tap the “Follow Sel” button in the toolbar to unlock a surface from Live's selected track and device so it navigates on its own — run an instance per tablet and each can control a different track and device at the same time
- Tempo nudge: long-press the Tempo box and slide left or right to change the tempo in 1 BPM steps (a quick tap still opens it for typing)
- Fix: clip launching touch sensitivity _(Android only)_
- Fix: bluhand parameter mapping no longer cancels its own selection on tap

![Two tablets and a Push controlling one Ableton Live Set at once](images/multiplayer-ableton.jpg)

### 2026.5.24 — May 24, 2026

- Swap or move a mapping between knobbler slots (requires Knobbler4 device v62) — tap the Map button, tap a mapped slot, then tap another slot to swap the two mappings (or move it, if the target slot is empty)
- Two-phase mapping redesign: everything mappable outlines green, and the picked source pulses in time with the music so it’s always clear which slot you’re mapping from
- Cue Points modal (requires Knobbler4 device v63): live transport position with scrub, set the arrangement loop points, plus add and rename cue points right from the app
- Fixes: slider drag no longer lost when you pause before sliding; mixer sliders no longer stick at the wrong value; variation button alignment and segmented-control selected-text contrast

![Cue Points window with transport scrub and loop points](images/app-releases/2026.5.24-cue-points.png)

### 2026.5.19 — May 19, 2026

- Mixer-to-knobbler mapping (requires Knobbler4 device v60) — tap the Map button, then tap any mixer (volume / pan / sends / mute / crossfader) or bluhand source, then tap a knobbler slot to complete the mapping
- Page tabs can now be placed at the top or bottom of the screen (Setup → General)
- Full Screen setting hides the status bar for max screen real estate
- Mapping outline now flashes in time with the song tempo
- Mixer sidebar restyled to match the main mixer strip
- Auto-discovery shows your device IP next to the Connection headline for easier debugging
- Many UI refinements: standardized border radii, tighter clip rows, cleaner channel strips
- Fixes: mixer page now shows active channels immediately on first open; tapping a green-outlined bluhand slider in mapping mode correctly selects it as the source

![Mixer controls outlined green while mapping](images/mapping/mapping-02-mixer.jpg)

### 2026.5.11 — May 11, 2026

- Instant page switching — Knobbler, Bluhand, Mixer, Session, and Clips pages stay loaded and switch with no perceptible delay
- Free trial extension granted to expired-trial users — 30 more days to check Knobbler out again
- Render coalescing tuned to collapse OSC burst replies into a single frame
- Many small UI and UX improvements and fixes.

### 2026.5.5 — May 5, 2026

- Push 3 Standalone support — one-tap connect to push.local on shared Wi-Fi, or 192.168.0.1 in Push hotspot mode
- Improvements to connecting and testing connections
- Buttons and clips no longer fire on touch-down — drags now correctly start scrolling/panning even when your finger lands on a button
- Spring animations now synced to display refresh for smoother motion
- Improvements to graphics rendering speed

![Connecting to a Push 3 Standalone](images/push3-standalone-setup.jpg)

### 2026.4.27 — April 27, 2026

- Draggable ghost — long-press the origin indicator during a spring animation to drag the target in real-time
- Tap the spring icon on any animating control to open the release settings overlay
- Release animations now survive tab switches seamlessly
- Batched OSC sends during animations for lower network overhead
- XY pad dot clamped to pad bounds during spring overshoot
- Tapping Knobbler in the nav bar toggles between page 1 and 2
- Bigger XY pad touch dot

![Release settings overlay](images/spring-physics-overlay.png)

### 2026.4.22 — April 22, 2026

- Release modes: time (with easing), rubber band, and gravity — expanding beyond spring-only
- Release animations persist when navigating away and resume on return
- Ghost indicator shows touch start position on all sliders with fade animation
- Connection test retries automatically instead of hanging
- Fixed light mode button text visibility

### 2026.4.20 — April 20, 2026

- Adjustable spring duration — long press the Spring button to open a draggable slider (1ms to 100s)
- Silky smooth sliders — gesture handling moved to the GPU for native framerate response
- Faster OSC communication with leading-edge coalesced sends
- Spring mode remembers its target when re-touching during spring-back

![Spring duration slider](images/app-releases/2026.4.20-spring-duration.jpg)

### 2026.4.16 — April 16, 2026

- New Spring (momentary) mode — touch any slider or X-Y pad, drag, release to spring back to its original value
- Tap any text below a slider to select that track on Knobbler pages, not just the track name
- Tempo display always shows 2 decimal places
- Fixed crash from invalid color values

### 2026.4.11 — April 11, 2026

- What's New page in Setup and popup on version update
- Typography improvements
- Light mode volume slider tick marks
- Faster startup and smoother animations
- Fixed Cue Points dialog _(Android only)_
- Visual gap above return tracks and main track in nav
- Consistent feeling clips panning between Clips and Session pages

![What's New page](images/app-releases/2026.4.11-whats-new.jpg)

![Typography improvements](images/app-releases/2026.4.11-typography.jpg)

### 2026.4.7 — April 7, 2026

- Buttons now support multitouch — tap buttons while using sliders
- Feedback tab is now always accessible from Setup

![Tapping buttons while using sliders](images/app-releases/2026.4.7-multitouch-buttons.jpg)

### 2026.4.3 — April 3, 2026

- Auto, Light, and Dark appearance modes
- Remembers your last page across app restarts

![Knobbler in Light appearance](images/app-releases/2026.4.3-light-theme.jpg)

### 2026.3.31 — March 31, 2026

- Knobbler Tips page with usage tips and tricks
- Long press the help button to jump to Tips
- Fixed nav panel width on iPad resize

![Knobbler Tips page](images/app-releases/2026.3.31-tips.png)

### 2026.3.29 — March 29, 2026

- Session page with combined clips and mixer view (iPad)
- Scene overview bar with tap and pan navigation
- Clip and scene long press actions (rename, color, delete)
- Transport controls beside session mixer
- Restore Purchases button on phone

![Session page with clips and mixer](images/app-releases/2026.3.29-session.png)

### 2026.3.27 — March 27, 2026

- Fixed purchases not syncing across devices

### 2026.3.26 — March 26, 2026

- Fixed a crash when receiving certain messages
- Stop button for empty clip slots
- Fixed toggle controls not reflecting current state

### 2026.3.25 — March 25, 2026

- Improved clips grid scrolling on iOS
- Support for one-tap connection
- Auto-discovery results sorted by address

### 2026.3.24 — March 24, 2026

- Smoother clips grid scrolling with GPU acceleration
- Fixed solo muting for return and main tracks
- Muted channels show subtle meter colors
- Consistent touch target sizes across the app
- Fixed pan slider in sends modal

![Clips grid](images/app-releases/2026.3.24-clips.png)

### 2026.3.1 — March 1, 2026

- Phone layout overhaul — unified pages, swipeable mixer sidebar
- Toolbar toggle button on all page nav bars
- Auto-polling device discovery (no more refresh button)
- Long press pan knob to open sends modal
- Nav panel stays on clips/mixer when tapping tracks
- Selected track auto-centers on clips and mixer pages

![Mixer on a phone](images/gallery/mixer-phone.jpg)

### 2026 Q1

- Mixer page with multi-track channel strips, volume meters, and track overview bar with drag-to-navigate
- X-Y pad with join/split UI, automation indicators, and two-finger precision mode
- Batched OSC protocol for lower network overhead and faster slider response

### 2025 Q4

- Multi-button support with quantization toggle — buttons now execute multiple actions
- Improved Bluhand title hit targets and gesture responsiveness
- Tempo edit bug fixes and UI refinements

### 2025 Q3

- In-app purchase model with free trial on iOS
- Group track expand/collapse via long-press with visual feedback
- Tablet and phone layout refinements including larger toolbar buttons and responsive margins

### 2025 Q2

- Current Param display — see the active parameter name and value at a glance
- Variations support for Ableton Live instruments
- Device port configuration

### 2025 Q1

- Knobbler and Bluhand pages with banks and shortcuts for hardware control mapping
- Auto-discovery of Ableton Live instances on local network with tap-to-connect setup flow

### 2024 Q4

- Knobbler OSC app for controlling Ableton Live
- Slider controls with real-time OSC-based modulation
