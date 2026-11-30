# Location, the launch screen and orientation on Android

Measured on headless google_apis arm64 emulators, API 36 (WebView 133) and API 32
(WebView 91), with a standalone probe on platform APIs only (no androidx, no Play services
libraries; targetSdk 36, minSdk 24). Location came from `adb emu geo fix`; an emulator's CPU
never sleeps. The probe and its logs, recordings and stills were in the session's scratch
folder (`spike-location-android/`). VERIFIED is seen on the emulator, DOC is Google's
documentation, ASSUMED is neither.

## Findings that decide the design

1. **Background tracking needs no ACCESS_BACKGROUND_LOCATION.** A foreground service of type
   `location` (`FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`,
   `startForeground(…, FOREGROUND_SERVICE_TYPE_LOCATION)`), started from the visible
   activity, was allowed with fine only and with coarse only, and with POST_NOTIFICATIONS
   not granted. After HOME the process stayed a foreground service (procstate 4), was never
   frozen, and got a fix every second for 100 s (VERIFIED, API 36).
2. **Started after the player left, it is refused**:
   `ForegroundServiceStartNotAllowedException: startForegroundService() not allowed due to
   mAllowStartForeground false` (VERIFIED, 12 s after HOME). So a background watch starts
   from something the player pressed.
3. **A hidden page's own timers stop about 60 s after HOME, even under the service**
   (`setInterval` at 1/s until 56–60 s, then gaps of 25–53 s; not calling `onPause()` made
   no difference). **But JS the shell drives still runs at once**: every nudge
   (`evaluateJavascript`) and the page's pull of the queue completed within 2–4 ms, past
   60 s (VERIFIED). So the design's pull-on-nudge works, and a page must not rely on its
   own timers in the background. Unlike the mediaPlayback finding (spikes/background-android.md),
   where the playing page kept running.
4. **A fused provider at its default (balanced) quality never turns GPS on**: the shell's
   first watch got no fix from the emulator's GPS until it asked for
   `QUALITY_HIGH_ACCURACY` (VERIFIED in the shell, bin/location-android.ts). On these
   images `fused` and `network` are Play services' (`dumpsys location`); without Play
   services fused is AOSP's own or missing (ASSUMED), so the shell asks for the enabled
   providers and falls back to GPS.
5. **Approximate is coarse only, and slow**: fixes snap to a grid (accuracy 2000 m, no
   altitude, speed or heading), and the system holds a coarse app's 1 s request at
   `@+10m0s LOW_POWER`: one fix in 130 s (VERIFIED). A background watch with `approximate`
   records about a point every 10 minutes.

## Location (VERIFIED, API 36 unless said)

- Providers: `[passive, network, fused, gps]` on API 36, network disabled; all four
  enabled on API 32. `getProviders(true)` is empty without permission.
- `getCurrentLocation` (API 30+): GPS answered 4.2 s after a fix was fed, a repeat in 5 ms;
  a disabled provider answers `null` at once; an enabled one with no data answers `null`
  after its own 30 s timeout; fused on API 32 waited 19.5 s for the next GPS fix. Hence the
  shell asks every provider and takes the first.
- The emulator's GPS repeats each geo fix at 1 Hz with new times; the first geo fix after
  starting updates was lost.
- API 24–29 (DOC, not run): no `getCurrentLocation`; `requestSingleUpdate` (deprecated in
  30) or updates removed after the first fix, with `getLastKnownLocation` for a quick answer.

## Permissions (VERIFIED, API 36)

- Fine and coarse asked together: Precise / Approximate, then While using / Only this time /
  Don't allow. Coarse alone: "approximate location", no precise choice. Fine alone is
  ignored on some Android 12 releases (DOC).
- Choosing Approximate: fine denied, coarse granted. Asking again offers "Change to precise";
  "Keep approximate" fixes fine as denied for good.
- Don't allow twice is denied for good, with the same rationale pattern as notifications, so
  the shell's `permission()` reads location unchanged (rationale seen then gone, or a
  request back in under 300 ms, is `denied`).
- `getLastKnownLocation` without permission throws `SecurityException`.
- Tests: `pm grant` (coarse and fine); `pm revoke` kills the app;
  `pm clear-permission-flags <pkg> <perm> user-set user-fixed` undoes "don't ask again".

## The launch screen (VERIFIED, API 32 and 36, screen recordings frame by frame)

- **Colour only from the system splash works**: in `values-v31`,
  `windowSplashScreenBackground` the colour and `windowSplashScreenAnimatedIcon`
  `@android:color/transparent`, with `windowBackground` the colour too.
- **An arbitrary image as the splash icon does not**: a 200×100 dp image was stretched square
  and masked to a 192 dp circle; padding it came out ×1.75 and clipped.
- The icon is skipped anyway on launches not from the launcher (`am start`).
- **The handoff is seamless**: the system's colour, then the shell's view (the image on the
  colour, fading in with the system's exit at about 0.6–0.8 s), then the page when it says
  ready. No white or black frame. center (200 dp), contain (`FIT_CENTER`) and cover
  (`CENTER_CROP`) all look right; on 36 the view covers the status bar area too.
- Alternative (not used): hold the system splash with an `OnPreDrawListener` until ready; it
  shows no image, and a page that never says ready keeps it forever.
- Today's shell (before this): a white window until the page paints.
- Before API 31: not run (no image installed).

## Orientation

- `portrait`/`landscape` are fixed; `sensor*` ignore the player's rotation lock; `user*`
  respect it and allow the 180° turn (DOC). A fixed orientation also filters Play listings by
  screen feature.
- **Android 16, targetSdk 36, displays 600 dp or wider: `screenOrientation`, resizability
  and aspect-ratio limits are ignored**, including multi-window and foldables' inner screens
  (DOC). Exempt: `android:appCategory="game"`, the player's own choice in settings, and
  smaller screens. A temporary opt-out
  (`android.window.PROPERTY_COMPAT_ALLOW_RESTRICTED_RESIZABILITY`) ends at targetSdk 37.
- Seen (VERIFIED, API 36 at 1080 dp wide): an app asking portrait got full landscape; with
  `appCategory="game"` it got letterboxed portrait; on a phone-sized display it rotated.

## Play policy (DOC)

- Every foreground-service type is declared in Play Console with a description and a video;
  location's accepted uses are user-initiated sharing, navigation or ride tracking, and
  geofencing, and the video shows the user starting it.
  https://support.google.com/googleplay/android-developer/answer/13392821
- The service must continue an in-app, user-initiated action and stop when it is done; use
  equivalent to background location falls under those rules.
  https://support.google.com/googleplay/android-developer/answer/9799150

## Only a device can say

Real GPS indoors; providers without Play services; OEM service killing; Doze with real CPU
sleep; whether the notification shows without POST_NOTIFICATIONS; OEM launchers' splash;
orientation on a real tablet or foldable; Play's review of the declaration.
