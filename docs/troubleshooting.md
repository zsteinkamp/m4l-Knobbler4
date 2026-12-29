## Troubleshooting

#### My 30-day trial ended. What still works?

The **Knobbler** pages and the **Bluhand** page keep working for free, as do the device shortcuts. You can go on using Knobbler as a mapped-slider and device-control surface for as long as you like, on both iOS and Android.

Purchasing unlocks the multi-track mixer, the clips page, and Session View control. Choose a monthly, annual, or one-time Lifetime option from within the app.

#### I have already purchased Knobbler for iPad and when I go to install it on my phone, it seems I have to pay again. What's up?

You will not have to pay twice. Just make sure you are logged in to the App Store on both devices with the same ID.

This seems to be a bug/problem in the Apple App Store for apps that started out as iPad-only and then opened up to iPhones as well. Just continue through the purchase process. After double-tapping the side button, you will see this popup:

![Zero Cost Message](images/zero-cost-popup.png)

After tapping "OK" you will be returned to the product page with the app installed. You will not be charged.

#### I want to switch from my subscription to the Lifetime one-time purchase. How do I do that?

1. Purchase the Lifetime option from your app store ([iOS](https://apps.apple.com/us/app/knobbler/id6740183923) / [Android](https://play.google.com/store/apps/details?id=com.anonymous.knobblernative)).
2. Cancel your existing subscription through your device's subscription settings:
   - **iOS**: Settings > Apple ID > Subscriptions > Knobbler > Cancel
   - **Android**: Google Play Store > Profile > Payments & subscriptions > Subscriptions > Knobbler > Cancel
3. Your subscription will remain active until the end of the current billing period, then Lifetime takes over.

**Important:** You must manually cancel the subscription. Purchasing Lifetime does not automatically stop it, since subscriptions are managed by Apple/Google, not the app.

#### I see a warning in the Knobbler iPad app about a compatible version of the device. Haaalp!

Simply download the latest version of the device and install it as you normally would, by dragging it to the User Library in Ableton Live.

You can use the "Swap Device" function in Ableton live to switch from an older version to a newer version, with all of your mapping preserved.

![Device Swap Button](images/device-swap.png)

Swap to the newer version and save your Live Set.

The Knobbler app and device are constantly being improved. By virtue of being an iPad app, the Knobbler app is likely set to auto-update. It is possible that a future version of the Knobbler iPad app requires functionality provided by a future version of the Knobbler Ableton Live device.

When the Knobbler device first communicates with the iPad, it sends a version number. The iPad app has a minimum device version coded into it, and it will prompt you if it is communicating with a device that is too old.

Most of the time, though, you don't need to worry about matching versions. The app and the device negotiate capabilities and only use the features they share, so any app version works with any device version — you can update one without the other, or roll back to reopen an older set. The warning above only appears when an app feature genuinely requires a newer device than the one you have. See [Version Compatibility](updating.md#version-compatibility-mix-and-match-freely) for the full picture.

#### The device doesn't load, the Max window shows red errors like "v8: No such object", and the tablet never connects.

This means your version of Ableton Live is too old. Knobbler is built on the `[v8]` JavaScript engine, which is part of **Max 9** — and Max 9 only ships with **Live 12.4 and later**. Older Live 12 releases (12.0–12.3) bundle Max 8, which has no `[v8]` object, so the device's brain never loads and you'll see a stack of red errors in the Max window:

```
Knobbler4-vNN.amxd • v8 • v8: No such object
Knobbler4-vNN.amxd • v8 • v8: No such object
```

**The fix is to update Ableton Live to 12.4 or later.** This is a **free update** for anyone with a Live 12 license — get it from Ableton's website or from **Help ▸ Check for Updates** inside Live. After updating, reload the device and it will work. If you had already added the device to a Set, use the [Hot-Swap button](./updating.md) so your mappings are preserved.

#### The device sits there doing nothing — no version number, no connection — and Live has no audio device selected.

Max for Live devices don't run at all until Live has a working audio interface configured. Live only starts its audio engine once an output device is selected, and Max for Live rides on that engine — so with no interface, Knobbler never initializes, never sends its version number, and the app never connects. This most often bites people who are using Live away from their usual setup, or who just installed Live and skipped past the audio setup.

Open **Preferences ▸ Audio** and pick an **Audio Output Device**. On a laptop with nothing plugged in, the built-in speakers/headphone output is a fine choice. Once an output device is selected, reload the Knobbler device (or reopen the Set) and it will come to life.

#### I am a Windows user and am not able to discover the app on my phone/tablet from the Knobbler4 device, and see the "Nobody Home :(" error on the Knobbler app.

The Bonjour service required to be running on Windows in order for the network discovery functionality to work.

To ensure that Bonjour Service is running:

* Windows key and type 'services' + Enter to open the services list
* Find Bonjour Service

![Bonjour service in services list](images/bonjour1.png)

* If the service is already running, stop here
* If not running
   * right click and select Start from the menu
   * once started, right click again and select Properties
   * in the properties pane, click on the Startup type and select Automatic to ensure the service starts on reboot
* If not installed, then [follow these instructions](https://support.apple.com/en-us/106380) to download and install it.

![Bonjour service detail](images/bonjour2.png)

> Thank you Dave Horsey ([RFK-23 on Soundcloud](https://soundcloud.com/user-106233343)) for the information and screenshots!

If Bonjour is running, ensure that the Windows Firewall is configured to allow traffic to and from Ableton Live and that the Knobbler app on your device has Local Network permissions. On iOS (iPhone, iPad) that can be found in Settings > Privacy & Security > Local Network and make sure that Knobbler is enabled.

#### I am going to be somewhere without WiFi. What can I do?

The simplest and most reliable option is to get a cheap WiFi access point and bring it with you. [Here is one for $30 on Amazon.](https://www.amazon.com/TP-Link-AC1200-Router-Archer-A54/dp/B09G5Y1HWZ)

Or use a cable: an iPad or iPhone connects over USB to a Mac, and an Android tablet or phone to a Windows computer. Any other combination, including a Push 3 Standalone, works over an Ethernet cable between two USB Ethernet adapters. See [Connecting Without WiFi](usb-connection.md), which also covers an ad-hoc WiFi network on a Mac.

If you are on Windows, [these instructions](https://support.structure.io/article/354-how-to-create-an-ad-hoc-connection-with-windows) may help.


#### I am unable to successfully browse my network for my computer / tablet.

This generally indicates either a problem with application permissions (more common) or WiFi network setup (less common).

On the Mac, ensure `Ableton Live` is given permission to browse the local network to discover devices. This is done in `System Settings` .. `Privacy & Security` .. `Local Network`. Ensure `Ableton Live` is enabled in your list.

![Mac Local Network Settings](images/mac-local-network.png)

On iOS, go to `Settings` .. `Apps` .. `Knobbler`, and ensure its `Local Network` switch is enabled.

![iOS Local Network Settings](images/ios-local-network.png)

On Windows, the settings look like this:
![Windows Settings 1](images/windows_firewall_1.png)
![Windows Settings 2](images/windows_firewall_2.png)
![Windows Settings 3](images/windows_firewall_3.png)

You may need to restart the apps or machines on the various sides of the connection for the changes to actually take effect.

If both sides have Local Network discovery enabled, then it's possible that the WiFi or other network equipment has this kind of discovery blocked.

Check in your network equipment's configuration interfaces around the terms "Bonjour", "Zeroconf", "uPnP", "mDNS", "Multicast DNS", or "Service Auto-Discovery". Some routers have options to disable this traffic, and many people don't know what it is and disable it.

If you are running VPN software (e.g. NordVPN, ExpressVPN, Mullvad, Tailscale, etc.), try disabling it temporarily. VPNs can interfere with local network discovery and prevent the device and app from finding each other, even when both are on the same WiFi network.

#### I can move sliders on the tablet screen and see parameters in Ableton Live update, but no labels, colors, or values are shown on the tablet.

This indicates there is a problem with the computer-to-tablet network connection.

First, try clicking `Rescan Network` and choosing your tablet from the dropdown. If this fixes the problem, then it points to a prior incorrect value in the Hostname or Port fields that is now fixed.

Next, ensure that Knobbler has "Local Network" permissions. Go to Settings ... Privacy & Security ... Local Network and ensure that Knobbler is enabled.

On the computer side, open the Max Window in Live (right-click the Knobbler device's title bar and choose `Open Max Window`). If you see `udpsend: Error sending packet.`, Live itself is not allowed to send on your network. On a Mac, go to System Settings ... Privacy & Security ... Local Network and ensure that `Ableton Live` is enabled, then restart Live.

![Mac Local Network Settings](images/mac-local-network.png)

If that does not work, then check to see if any other apps may be running on the tablet that could interfere with Knobbler receiving data. Most likely this would be the app [Protokol](https://hexler.net/protokol) (mentioned below) used to debug the connection. If it is left running, it will eat all the network messages destined for TouchOSC. You will need to restart Knobbler after closing Protokol.

If the port is correct, then the last thing to try is to use the iPad's IP address instead of its hostname in the Knobbler device configuration. To see the iPad's IP address, go to the WiFi settings and click the information icon next to your WiFi network.

![(i) icon](images/ipad-ip-addr.jpeg)

Use that IP address in the Host field in the Knobbler device instead of the tablet hostname.

![IP Address in use](images/knobbler-ip.png)

Then click "Refresh iPad" to see if that fixes it.

If you've tried all that, please send screen shots or screen recordings to zack@steinkamp.us :)

#### Things are updating on the tablet, but moving the sliders on the tablet does not change or map any any parameters.

This indicates a problem in network communication from the tablet to Ableton Live.

First, ensure that there are not any programs open on the computer that may be "eating" the OSC messages from the tablet. Most commonly, these are Max and Protokol.

If you open Knobbler in Max to edit, you must completely quit out of Max in order for OSC / UDP to work properly. This is because Max holds on to the listening socket for the OSC messages even if you have closed the Knobbler device window.

You may also use [Protokol](https://hexler.net/protokol) to troubleshoot OSC issues, and if that is left open then it will keep eating those OSC packets.

If no other applications are open, then ensure the connection settings in Knobbler on the tablet exactly follow the instructions in the the [Setup Instructions](setup.md), including browsing for the computer hostname and port with Knobbler open in your Live Set.

Furthermore, ensure that the Firewall settings for your computer or network are not preventing network access to Ableton Live. Both Mac and Windows require an exception be added to the Firewall configuration if it is enabled. Also ensure that on MacOS that Ableton Live has "Local Network" permissions in System Settings ... Privacy & Security ... Local Network.

![Mac Local Network Settings](images/mac-local-network.png)

You may need to use the IP address of your computer rather than browsing for it. You can get that from your computer's network settings. Make sure to get the address of the interface that you are actually using to connect to the tablet, e.g. wired Ethernet or WiFi.

#### When I navigate into rack chains, the chains and devices stay hidden in Live.

If you want to have the Live UI follow what you are seeing in Knobbler's navigation panel, you will need to configure a Control Surface in Live'a MIDI settings. Choose the "ADVANCE" control surface from the dropdown, and nested devices will be displayed as you navigate.

#### I cannot get more than one tablet/instance to work properly.

Starting with v36, Knobbler may be used with multiple devices. You must add as many instance of Knobbler as you have devices you want to use with it. Ensure the "Device Port" setting is unique across all instances.

#### The ports in the device and in the app are different. What gives?

This is by design.

![Ports](images/network-ports.png)

The Knobbler Max for Live device listens on UDP port 2346. The Knobbler app on your tablet listens on UDP port 2347. On a phone, the listen port is 2349. This is intentional, since while developing Knobbler I will run all on one computer (the apps in simulators), and you cannot have two things using the same port.

#### Some devices show up in the Navigation with the title "? Unsupported". What gives?

Ableton seems to have "forgotten" about some old devices like CC Control. These devices do not adhere to Ableton's device API standard, and thus cannot provide Knobbler with information about themselves that it needs to operate, such as the title of the device or parent track.

I have filed a support ticket with Ableton about this, and for now unfortunately things do not work properly in Knobbler with those devices. Their parameters will show up on the Bluhand page, but mapping to Knobbler page sliders does not work properly, and the device title on the Bluhand page does not update.

#### Changing tracks on Windows with Live 12.3 causes a CPU overload.

Try turning off GPU rendering in Live's settings. There appears to be a bug related to that in the latest versions of Ableton Live.


#### The Knobbler app can't connect, or was working but stopped responding.

Make sure Ableton Live's Audio Engine is turned on. When the engine is off, Live stops processing all Max for Live devices, including Knobbler. You can tell it's off if you see an orange **OFF** button in the upper-right area of Live's interface:

![Audio Engine Off](images/audio-engine-off.png)

To turn it back on, click that **OFF** button, or go to the CPU meter dropdown menu and check **Audio Engine On**:

![Audio Engine On](images/audio-engine-on.png)

The keyboard shortcut is also shown in the menu (on Mac it is **&#x2303;&#x2325;&#x21E7;E**). Once the engine is back on, Knobbler will resume normal operation.

#### When recording automation over WiFi, the data has tiny regular gaps. Over USB it's perfectly smooth. Why?

This is caused by **AirDrop and Apple's other device-to-device features**, on your Mac as well as on your iPad, not by Knobbler or your network.

To support AirDrop, Apple devices run a second peer-to-peer radio called AWDL. About twice a second it briefly hops the WiFi radio off of your network's channel to listen for nearby devices. Anything in flight during that hop waits for the radio to come back, which in our measurements was 50–100 ms every half second. You normally never notice it, but when you're recording dense, continuous automation (or riding a fader for a performance) it shows up as small, regular gaps and stutters.

![Regular gaps in recorded automation over WiFi](images/wifi-automation-gaps.png)

In the recording above, made over WiFi, the automation points bunch up and then leave short flat stretches at a regular cadence — those flat stretches are the moments the radio was off-channel.

With AirDrop turned off, the same move records as one smooth, evenly-spaced curve:

![Smooth recorded automation with AirDrop off](images/wifi-automation-smooth.png)

What helps, in order of impact:

- **On a Mac connected over WiFi, turn off AirDrop** (Control Center → AirDrop → No One). If the gaps remain, also turn off **AirPlay Receiver** and **Handoff** (System Settings → General → AirDrop & Handoff), and don't use iPhone Mirroring or Sidecar while you play: they use the same radio. In our tests the Mac's radio caused most of the gaps.
- **Turn off AirDrop on the iPad** too (Control Center → AirDrop → Receiving Off, or Settings → General → AirDrop → Receiving Off).
- **Connect the Mac to your network with an Ethernet cable**, if it can. Then only the iPad's radio is involved.
- **For experts:** you can switch the Mac's AWDL radio off directly. In Terminal, run `sudo ifconfig awdl0 down` (it asks for your password). This takes effect at once and is temporary: macOS turns the radio back on whenever a feature needs it, such as opening AirDrop, and on restart. To check its state, run `ifconfig awdl0` and look for `status: inactive`. To turn it back on yourself, run `sudo ifconfig awdl0 up`.
- For the smoothest possible result, use a **[USB connection](usb-connection.md)**, which bypasses WiFi entirely and is not affected by this at all.

This is a system-level behavior of iOS and macOS that apps cannot turn off, so the options above are the way to avoid it.

#### When I play near the left edge of my iPad, a strip of recent apps slides in.

That strip is part of **Stage Manager**. Go to Settings → **Multitasking & Gestures** and choose **Full Screen Apps** or **Windowed Apps** instead.

![Multitasking & Gestures settings on an iPad](images/ipad-multitasking-gestures.png)

If moving several faders at once switches you to another app, turn off **Four & Five Finger App Switching** on the same screen.

For a performance, **Guided Access** keeps the iPad in Knobbler until you end it. Turn it on in Settings → Accessibility → Guided Access, then open Knobbler and triple-click the top button (or the Home button, if your iPad has one).

#### Hot-Swap doesn't work — the device doesn't update, or Live behaves strangely during the swap.

This can be caused by a third-party **clipboard manager** app running on your computer. Ableton's Hot-Swap function writes to the system clipboard internally, and clipboard managers can intercept and modify that data before Live reads it back, breaking the swap.

If you use a clipboard manager (e.g. Pure Paste, Paste, Maccy, CopyClip, etc.), try one of the following:

- **Disable the clipboard manager** temporarily while performing the hot-swap.
- **Add Ableton Live to the app's exclusion list**, if it has one. Note that this may not work in all cases — some clipboard managers cannot reliably detect writes from Ableton because the hot-swap writes to the clipboard without Ableton becoming the active/focused app.
- **In Pure Paste specifically**, enabling **"Improve compatibility with apps appending to the clipboard"** in its settings resolves the issue.

#### HALP! Nothing above covers what I'm experiencing!

Send me any info you can cobble together with a clear description of the problem and steps that got you there, things you tried, other things in your environment or configuration that might be relevant, screenshots (there are never too many screenshots), events from your childhood that relate, etc. zack@steinkamp.us
