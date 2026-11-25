# Spike: background work and background audio on Apple platforms

2026-11-25/26, for board #4243. The owner's examples: an email client checking for new
messages, a media player that keeps playing, polling that ends in a notification. The app's
logic is a WKWebView page, so each comes down to whether the **page** can run with nobody
looking. Two agents (the first stopped by a rate limit); the code is in
[`background-apple/`](background-apple/), the logs were not kept (7.5 MB).

**VERIFIED** = run and seen. **VERIFIED (RB)** = the Simulator's RunningBoard logged the
decision (`Suspending task` / `Resuming task` for the page process): the Simulator decides
these states but does not enforce them on WebKit's processes, so this is the best stand-in
for a device, and the device result is still ASSUMED. **DOC** = primary documentation or
WebKit source (WebKit main). **ASSUMED** = not checked.

## Answers

| | Question | Answer |
|---|---|---|
| A.1 | Warm wake (app suspended, web view alive): can the page run JS to completion? | **Partly.** On a device with the default config, **no**: WebKit refuses the pending call and RunningBoard leaves the page suspended for the whole wake (VERIFIED (RB)). With `WKPreferences.inactiveSchedulingPolicy = .throttle`, **yes**: RunningBoard resumes the page with the app (VERIFIED (RB); device ASSUMED). The Simulator ran it either way, which proves nothing. |
| A.2 | Cold background launch, no window | **Yes.** A web view in no window loads the page in about 0.37 s, timers run at full speed, and the page stayed runnable for 30.6 s (VERIFIED, VERIFIED (RB)). It must **not** be put in a window (DOC). |
| A.3 | Triggering it unattended | BGTaskScheduler: **no** in the Simulator ("doesn't support background processing", SDK header). A silent push (`simctl push`, content-available) gives an old-style background fetch, warm and cold: **yes** (VERIFIED). On a device only lldb (DOC). |
| A.4 | What the page can rely on | **Nothing about when, or whether, a task runs** (DOC). |
| A.6 | macOS | `NSBackgroundActivityScheduler` plus the pause hold works while the app runs (VERIFIED). A hidden page is suspended about 6 s into each hidden state. When the app is not running, nothing exists for a page (DOC). |
| B.1 | Page audio in the background | **Partly.** `<audio>` keeps playing in the Simulator, but the Simulator never suspends an app that declares the audio mode, so it cannot answer for a device. Web Audio needs `navigator.audioSession.type = 'playback'` (VERIFIED, DOC). **Whether page audio keeps the page alive on a device is unknown: it needs the iPhone.** |
| B.2 | Page JS while audio plays | Simulator: yes (timers, fetching and playing the next track, bridge calls). But RunningBoard marked the page process suspended 28 s after backgrounding, **while audio was still playing** (VERIFIED (RB)). |
| B.3 | `navigator.mediaSession` on the lock screen | **Partly.** Title and the supported commands reach the system with no native code (VERIFIED). The commands did **not** come back to the page's handlers (VERIFIED, Simulator). About 30 lines of native forwarding (`MPRemoteCommandCenter`) did, in the background too (VERIFIED). |
| B.4 | Who sets the audio session | WebKit, in its GPU process; the app's `AVAudioSession` does not govern page audio (VERIFIED). Interruptions: DOC only. |
| B.5 | macOS page audio, minimised or hidden | **Yes**, keeps playing, and the page is never suspended (VERIFIED). |
| C | What the page is told | A background wake tells the page nothing; it stays `hidden`. "Hidden but playing" and "hidden and about to freeze" look the same (VERIFIED). |

## Findings that decide the design

### 1. In the Simulator, RunningBoard's log is the evidence; the page running is not

The Simulator's RunningBoard decides to suspend WebKit's page process (it logs `Suspending
task` for `com.apple.WebKit.WebContent`) but does not enforce it: the page kept ticking. An
app **without** the audio mode is really suspended; an app **with** it never is (`Ignoring
suspend because this process is simulated and has background audio capabilities`). So "it
worked in the Simulator" says nothing about background audio, or about the page at all.

### 2. Warm wake: the pending-call hold is refused, unless the shell throttles instead of suspending

- 1.2 s after backgrounding, when WebKit's own background task ends, it marks its processes
  as suspending (`setProcessesShouldSuspend 1`, `setAllowsActivities 0`). At a later wake it
  refuses the shell's call (`ProcessThrottler::addActivity: not allowed to add foreground
  activity`), and RunningBoard resumes the app, the GPU and network processes, but not the
  page (VERIFIED (RB), twice).
- Only coming to the foreground clears that state for a wake with a time limit
  (`ProcessStateMonitor.mm`, `ProcessAssertionCocoa.mm`, DOC). So with the default config a
  refresh task wakes a page that cannot run until the player opens the app.
- **`inactiveSchedulingPolicy = .throttle`** (public API): WebKit keeps a near-suspended
  assertion that "*does* allow the process to run" (source comment), and RunningBoard
  resumed the page 4 ms after the app at the wake. The task ran (VERIFIED (RB)). Device
  ASSUMED. Its cost (a page that is never fully suspended in the background) is unmeasured.
- A hack that also worked (a 1×1 web view in a window with no scene) rests on a WebKit test
  path: not to be used.
- How long: a background fetch gave 30 s; on a device a web view in a window is cut when
  15 s remain (`maxPrepareForSuspensionDelayInSecond = 15`, DOC).

### 3. Cold launch: a web view in no window runs the page, held by the pending call

Killed, then woken by a push: the system launched the app in the background with 29.8 s
left; a web view in no window loaded the page in 359–397 ms and ran the task (fetch 20 ms,
100 ms timers at 101 ms, a notification scheduled). A page task that never ended ran until
the app was suspended at 31 s, and RunningBoard kept the page runnable the whole time
(VERIFIED (RB)). What holds it: every message awaiting a reply takes a background activity
(`AuxiliaryProcessProxy.cpp`), and a web view in no window has no suspension monitor to
refuse it (DOC, and no monitor line in those runs). When the player then opened the app,
the scene adopted the same web view.

### 4. WebKit cannot keep a third-party app alive for page audio

Each time a track starts, WebKit's "WebKit Media Playback" assertions fail: the app lacks an
Apple-only entitlement (`com.apple.runningboard.assertions.webkit`), on iOS and on macOS
(VERIFIED). With the audio mode and audio playing, the app's background time still ran down
to 0, WebKit's processes were told to prepare to suspend, and RunningBoard marked the page
suspended 28 s after backgrounding, mid-playlist (VERIFIED (RB)). On a device, whether the
system counts the GPU process's audio (attributed to the app) as "the app is playing" is
exactly what the Simulator hides. If it does not, page JS freezes about 28 s after
backgrounding even while music plays, and a playlist would stop at the end of the track.

Web Audio goes `interrupted` in the background unless the page sets
`navigator.audioSession.type = 'playback'` (VERIFIED). WebKit drops the page's audio hold
10 s after audio stops; the gap between tracks was 40–50 ms.

### 5. Media session: what the page says reaches the system; the buttons do not come back

From `navigator.mediaSession` alone, the system registered the now-playing item ("Spike
track 0", Playing) and its commands (play, pause, skip, next, previous, seek), 1.7 s after
backgrounding (VERIFIED). Commands sent the way the lock screen sends them were dropped (`No
now playing client can be found`), in the foreground and the background (VERIFIED,
Simulator only; the lock screen itself was not seen). Native forwarding fixed it: set
`MPNowPlayingInfoCenter` and add `MPRemoteCommandCenter` targets that call into the page;
commands reached the page within 2 ms, in the background too (VERIFIED).

### 6. macOS

A hidden page without audio is suspended about 5–6 s into each hidden state (minimised,
app hidden, ordered out). With audio it plays on and is never suspended. A
`NSBackgroundActivityScheduler` task (interval 15 s) first fired after 50 s; the pause hold
resumed the suspended page, which finished in 1 s (VERIFIED). Nothing can run a page when
the app is not running (`BGTaskScheduler` is unavailable on macOS; login items and agents
launch native helpers only, DOC).

### 7. Side finding: looping audio from the app's scheme stalls

A 12 s WAV with `loop`, served from `tosijs://`, stalled at a loop point (`currentTime` 0,
not paused, no event, no new range request) on the Mac at the second or third loop and on
iOS at the first, in some runs. Cause not found; possibly the scheme handler's range
responses. It matters for gapless game music: **a bug to chase in the shells.**

## Rules (DOC)

- **When:** `earliestBeginDate` is a floor, not a time; refresh is granted "intelligently
  based on system conditions and app usage"; processing runs "within the next two days as
  long as the user has used your app within the past week". At most 1 pending refresh and
  10 processing requests. The player can switch background refresh off. Force-quit and Low
  Power Mode stopping launches: ASSUMED (widely reported).
- **Honest wording:** may run some time after the earliest time, or never; a run is short
  (30 s seen; plan to finish within 15 s).
- **Info.plist:** `UIBackgroundModes` `fetch` (refresh) and `processing`;
  `BGTaskSchedulerPermittedIdentifiers` listing each identifier; register every handler
  before launch finishes (registering one twice kills the app). No entitlement is needed;
  a silent push needs `aps-environment` (an account).
- **Audio mode:** "your app's audio continues when people switch to another app or lock
  their iOS device", with the `.playback` category. App Review 2.5.4: background services
  only for their intended purposes; an audio mode with no audible background playback is
  likely rejected (ASSUMED).

## What the page is told (VERIFIED, Simulator)

`visibilitychange` to hidden about 0.1 s after the app is backgrounded, and back on return.
A background wake tells the page nothing: it stays hidden. A cold background launch loads
the page already hidden. `freeze`, `resume` and `pagehide` never fired in about 30 runs. A
hidden page's 500 ms timer fires every 1000 ms. On macOS every non-visible state reads as
hidden.

## What needs the owner's iPhone

1. **Warm wake** with the default config and with `.throttle` (lldb's
   `_simulateLaunchForTaskWithIdentifier:`): is the page frozen, and does throttling fix it?
2. **Cold launch:** does the detached web view run the page, and does a device connect a
   scene for a BGTaskScheduler launch?
3. **Background audio:** play page audio, background and lock for over a minute. Does a
   playlist advance; does the app's background time read unlimited while playing; how long
   does JS run after pause?
4. **Lock screen:** does the page's media session appear, and do its buttons reach the page
   with no native code?
5. A real interruption, and whether playback resumes.

## What it suggests building

- **Periodic work** in the Swift shell: a refresh task registered before launch finishes; on
  a cold launch, the page in a web view in no window, adopted by the scene if the player
  opens the app; on a warm wake, `.throttle` (pending item 1); the existing pause hold to
  wait for the page; the expiration handler as a "stop" to the page. Promise nothing about
  when.
- **Audio:** the audio mode, and the page sets `navigator.audioSession.type = 'playback'`.
  Native forwarding of `navigator.mediaSession` to `MPRemoteCommandCenter` unless item 4
  shows it is not needed. "Hidden but playing" is a state only the shell can know.
- **macOS:** the scheduler plus the hold while the app runs; audio needs nothing.
