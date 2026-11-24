# Device permissions and the trust boundary in WKWebView

Measured on the iPad Simulator (iOS 26.5) and macOS 26.5, 77 recorded runs.
`permissions/` has the gate, the bridge check and the page probe.

## Findings that decide the design

1. **The Info.plist usage string is the gate for the system prompt, not the delegate.**
   WebKit asks the system before it asks the app. With no capture usage string at all,
   `navigator.mediaDevices` does not exist.
2. **Declaring only one of camera and microphone makes the other a crash.** If the page asks
   for the undeclared kind, the system kills the app, and a delegate answering "deny" does
   not prevent it. A script at document start that refuses the undeclared kind does.
3. **Web geolocation has no public per-request delegate until OS 27.** On macOS 26 it is
   always refused; on iOS it prompts twice, the second time naming the page's host ("app").
   Leave it out, or serve location over the bridge.
4. **Every frame can call the message handler** unless the shell checks: a cross-origin
   frame, a `srcdoc` frame and a sandboxed frame all got answers. The check must test the
   origin as well as "main frame", because a navigated main frame is still the main frame.
5. **A `Content-Security-Policy` header on the scheme's response is honoured**; a
   `Permissions-Policy` header is not. `script-src 'self'` also blocks WebAssembly until
   `'wasm-unsafe-eval'` is added.
6. **The Simulator's capture devices are mocks that never consult the system permission**,
   so the real path only shows with them switched off.

## What a custom-scheme page gets (VERIFIED, both platforms)

A secure context. `localStorage`, IndexedDB and the private file system persist across
relaunch. WebGL2, the Gamepad API and `crypto.subtle` work; WebGPU works on macOS.
`navigator.share` and `wakeLock` exist (the latter needs one gesture). No service worker, no
Cache API, no cookies, no `Notification` on iOS, and `storage.persist()` is false.

## The gate, proven

Declared in the config, with the usage string written by the build and the system side
granted: `permissions.request` answers `granted` with no UI and `getUserMedia` returns a
track. Undeclared: `permissions.request` rejects naming the missing declaration, and
`getUserMedia` rejects with no system prompt and no WebKit alert.

| permission | state source | notes |
|---|---|---|
| camera, microphone | `AVCaptureDevice.authorizationStatus` | both, or neither, or the guard script |
| notifications | `UNUserNotificationCenter` settings | bridge only: the web API is absent on iOS |
| motion | the declaration itself | iOS only; no system permission, needs a user gesture |
| geolocation | CoreLocation | see finding 3 |

## Only the owner can do

Declared-and-granted on macOS (it prompts), a real device for camera and motion, and the
decision on geolocation.
