# Pause, resume and holding the app awake: iOS and macOS

Measured on the iOS 26.5 Simulator and macOS 26.5 (39 background cycles, and each macOS
window state). `lifecycle-apple/` has the apps, the page and the analysis scripts.

## The finding that decides the design

**An app background task does not keep the page running. A pending call to the page does.**

| the shell does | the page's process | a 5 s save started on pause |
|---|---|---|
| nothing | suspended about 1.2 s after the app is backgrounded | froze, finished after return |
| `beginBackgroundTask` only | **the same: suspended at about 1.2 s** | done in the Simulator, which never suspends the page; frozen on a device (ASSUMED) |
| a pending `callAsyncJavaScript` awaiting the page | kept running until the promise settles | **done in the background, every time** |

WebKit takes a foreground assertion for the page only while it owes the app an answer, and
since the iOS 18 SDK it no longer keeps a hidden page "near suspended". The call must be made
within about a second of `didEnterBackground` (granted at +0.6 s, refused at +3.1 s), and
WebKit gives up after about 26 s. The same call holds a hidden page on macOS, and lets a
quit wait for a save (`.terminateLater`).

**The Simulator makes the wrong design look proven**: it suspends the app but never the
page. Every device claim here is ASSUMED until run on an iPhone.

## Events (VERIFIED)

- iOS: `visibilitychange` fired 39 of 39 times in each direction, 76 ms after
  `didEnterBackground` and 3 ms after `willEnterForeground`. Nothing reaches the page when
  the app is only inactive. `pagehide`, `freeze`, `blur` and `focus` never fire.
- macOS: `visibilitychange` on minimise, hide and order-out. A hidden page is **suspended,
  not just throttled**, after a grace period (4 minutes if it was recently visible).
  `ProcessInfo.beginActivity` does not prevent that; `inactiveSchedulingPolicy = .none` does.
- After a freeze, the overdue timer fires **once**, before any resume event, with the whole
  gap; `performance.now()` advances through a process freeze, so only a wall clock gap over
  a few seconds is a usable "you were asleep" sign.
- A killed page process leaves a **permanent blank screen** unless
  `webViewWebContentProcessDidTerminate` reloads.
- macOS sleep (DOC): an observer of `NSWorkspace.willSleepNotification` can delay sleep by up
  to 30 s; a handler that stays in the run loop does receive the page's reply.

## Only the owner can do

1. On an iPhone: background the hello app during a save and confirm it finishes (the one
   result that would confirm or overturn the device assumptions).
2. macOS with the screen on: covered and deactivated windows, and a real sleep and wake
   (`lifecycle-apple/bin/mac-owner.sh`).
