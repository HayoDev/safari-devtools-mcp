# 1.10: real iPhone and iPad Safari

Status: built, tested on simulators and an iPhone 16 Pro.

## Why

People who build for the web need to check iPhone Safari, and Apple's MCP server
only drives Safari on the Mac. Our device emulation resizes Mac Safari, which is
not the same browser. The goal is one set of Chrome-style tools for Mac Safari,
the iOS Simulator and a real iPhone or iPad.

## Goals

- An agent can find a problem on the Mac and check it on an iPhone in the same
  session.
- Taps and typing work, and a tap that did not land is never reported as done.
- Mac behavior does not change for anyone who does not use a device.

Not in 1.10: native apps, Settings, rotation, several iOS devices at once,
console messages logged while a page loads.

## Approaches

1. **A `select_device` tool that switches the session (chosen).** One extra tool
   definition. Mac and iPhone are available together.
2. A `--device` startup option. Simpler, but using Mac and iPhone together needs
   two servers and doubles the 28 KB of tool definitions.

## Design

### `select_device`

- Without arguments: lists the Mac, simulators, and paired iPhones and iPads.
- `device`: a name or UDID, or `mac` to go back. An unknown or ambiguous name
  fails and lists the matches.
- Boots a simulator that is shut down. When the server exits, it shuts down
  only simulators it booted.
- Devices are listed with `xcrun simctl` and `xcrun devicectl`, which need Xcode.
  Without Xcode, an exact name or UDID is passed straight to `safaridriver`.

### Code

- `src/devices.ts`: lists devices and holds the current driver. `src/index.ts`
  asks it for the driver on each call instead of keeping one.
- `src/IosDriver.ts`: extends `SafariDriver` and replaces input.
- The Mac session stays open while a device is selected, so its tabs survive.
  Choosing another device closes the previous device's session.
- On iOS, and while the device changes, tool calls run one at a time. On the Mac
  they may overlap, as before.
- Script input moves from `NativeDriver` to a place both engines can use.

### Input on iOS

- **Tap:** touch, release at once, then check what the page saw. Try again only
  if it saw nothing, up to three times. After that, send the events of a tap by
  script and say so.
- **Misplaced touches** are kept from the page, so they cannot press something
  else.
- **Scrolled pages:** some versions subtract the scroll position twice. Once per
  session, a touch on an invisible cover finds out. If the device cannot aim,
  scroll to the top when the element fits there, and otherwise tap by script.
- **Separate taps** are at least 400 ms apart, or iOS makes a double tap of them
  and clicks the first element again.
- **Iframes:** the page cannot see the tap, so tap once and say so.
- **Typing, filling and editing keys:** scripts, shared with the native engine.
- **Hover, right-click, resizing and device emulation:** fail and say why.

### Errors that need good advice

- The device is held by another session. It may be a live one, so do not break
  it. Say how to free it.
- Web Inspector or Remote Automation is off, or the phone is locked.
- `localhost` on a physical device means the phone itself. Suggest the Mac's
  network address.

## What was measured

iPhone 17 simulator, iOS 26.5, Safari 27 on the Mac, throwaway code.

| Observation                                                                          | Consequence                                           |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| The touch release is held back until the next command, so no click fires             | Release right after each tap                          |
| Right after a page load, 4 of 15 taps vanished without any page event                | Retry when the page saw nothing: 25 of 25, no doubles |
| `sendKeys` fires `keydown` but enters no text                                        | Type through scripts                                  |
| With the tap and typing fixes, all 15 suite tests enabled for iOS passed             | The shared tools work as they are                     |
| On a scrolled page, touches land off by the scroll position, or not at all           | Detect it, then send taps by script                   |
| Right after a scroll or a new listener, touches use the old state                    | Wait until the page is drawn                          |
| A second tap within about 350 ms clicks the first element again                      | Keep separate taps apart                              |
| `visualViewport` can report the old scroll position for a long time                  | Use `scrollX` and `scrollY`                           |
| On a busy page the driver holds the touch back until the page answers                | Watch until the tap is over, not for a fixed time     |
| safaridriver finds a physical device only some seconds after it starts               | Keep one running and ask again for 12 s               |
| Over Wi-Fi, safaridriver could not connect to the iPhone, though Xcode's tools could | Ask for a USB cable                                   |
| On a busy Mac, pairing fails now and then, and new tabs are not ready at once        | Try once more; wait for the tab                       |
| `beforeunload` does not fire on iOS                                                  | Notice slow navigations with the Navigation API       |
| Two simulators worked at the same time in separate servers                           | Suites can run in parallel                            |
| A Mac session worked next to a simulator session (8 of 8 rounds)                     | Both can stay open                                    |
| A killed session leaves Safari paired until Safari restarts on the simulator         | Explain it in the error                               |
| Booting a simulator took about 3.5 s, starting a session about 2 s                   | Boot automatically                                    |

An iPhone 16 Pro with iOS 27.2.1 behaved like the simulators, including the
scroll problem. On iOS versions without the Navigation API, a click that leads to a slow page may return before it loads.

## Added later: landscape and small fields

An agent test showed two iPhone problems that agents fixed from knowledge,
without being able to see them: content under the notch, and zooming in on small
text fields.

- **Landscape** is an `orientation` parameter of `select_device`, not a tool of
  its own, to keep the tool definitions short. `devicectl device orientation set`
  works on simulators and takes about 0.1 s. Safari follows, with the real safe
  areas (62 px on the sides of an iPhone 17). The device is turned back when the
  session ends. Not tried on a physical device.
- **The keyboard cannot be shown.** Real taps, element clicks and `sendKeys` all
  focus the field, but Safari opens no keyboard while it is automated, also when
  the simulator is told to always show it. The zoom comes with the keyboard.
- So the server **says when an iPhone would zoom**, with the limits from WebKit's
  `_zoomToFocusRect`: 16 px divided by the font size, held back by
  `maximum-scale` and `user-scalable=no`, and nothing below 10%. iPads do not
  zoom.

## Added later: console messages from page load

Our capture script runs after a page has loaded, so a page that crashed at the
start looked blank without a reason.

- **Simulators: read the system log.** With the setting
  `WebKitDebugLogsPageMessagesToSystemConsoleEnabled`, Safari writes page
  messages to the log of the simulator, with file and line. It also writes
  blocked requests, such as CORS errors, which scripts in a page never see. The
  setting is removed when the session ends. The log cuts messages off at 255
  bytes and shows objects as `[object Object]`, so it only fills the gaps in our
  own capture.
- **Not WebDriver BiDi, for safety.** safaridriver has it for iOS behind
  `safari:experimentalWebSocketUrl`, and `log.entryAdded` works. But it listens
  on all network interfaces, on a port between 8080 and 8100, and accepts
  connections without the session id and from any web page. Anyone on the network
  could follow along. Look again when Apple has finished it.
- **Physical devices** have no such log on the Mac, so nothing changed there.
  safaridriver's `safari:diagnose` file does have the messages, but also
  everything typed, so it would need care.

## Verification

- Unit tests for parsing device lists, matching names, and switching.
- The end-to-end suite on a simulator, with a repeated tap test on fresh pages.
- The native end-to-end suite, to show the Mac is unchanged.
- A manual pass on a physical iPhone before release. If it fails or cannot be
  done, 1.10 ships as simulator-only and says so.
