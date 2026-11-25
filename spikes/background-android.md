# Spike: background work and background audio on Android

2026-11-25/26, for board #4243, beside [`background-apple.md`](background-apple.md). Two
agents (the first stopped by a rate limit). Android 16 emulator (API 36, google_apis arm64),
System WebView 133, run headless with no audio. The code is in
[`background-android/`](background-android/); the logs were not kept (4.3 MB).

**VERIFIED** = run and seen. **DOC** = primary documentation or Chromium/Blink source.
**ASSUMED** = not checked.

**What the emulator hides:** it reports AC power unless told otherwise (so standby quotas are
relaxed), the CPU never really sleeps (forced Doze gives Doze's rules, not real sleep), with
no audio device a player reports "started" even while frozen, and there is no lock screen.

## Answers

| | Question | Answer |
|---|---|---|
| A.1 | A job with the process dead runs the page: fetch, bridge message, notification | **Yes** (VERIFIED). A WebView made from the application context, on the main thread, reports itself visible and runs unthrottled. |
| A.1 | Thread | **Main only.** A WebView made on another thread works alone, then the next activity in the process crashes (VERIFIED). |
| A.1 | How long a job may run | At least 22.6 min seen on a charging emulator; **promise 10 min** (DOC: `runtime_min_guarantee_ms=600000`). |
| A.2 | Is the page alive after HOME? | **About 60 s** for a silent page (timers at 1/s, then Blink freezes it), and the process is frozen at 70 s; **21 s** if the player opens another app and leaves it (VERIFIED). The page gets no warning. |
| A.2 | Can a job reuse the live page? | **Yes**: it woke a frozen page, which fetched in 518 ms, but its timers ran slow. A second, fresh page in the same process also works (VERIFIED). |
| A.3 | Forcing, Doze, buckets | `cmd jobscheduler run -f` runs a job; minimum period 15 min; deep Doze defers it; force-stop deletes it; a persisted job survives reboot (VERIFIED). |
| A.4 | WorkManager or JobScheduler | **JobScheduler alone**: WorkManager adds 226 KB and about 50 ms to every cold start, and cannot be forced to run early (VERIFIED). |
| B.1 | Page audio after HOME | **About 70 s** whether or not the web view is paused, then the process is frozen. With a **mediaPlayback foreground service: indefinitely** (5 min 36 s through HOME, screen off and forced deep Doze, never frozen) (VERIFIED, emulator). |
| B.2 | JS while audio plays | **Yes, unthrottled**: 10 ticks/s, a fetch every 5 s, bridge messages (VERIFIED). |
| B.3 | `navigator.mediaSession` | **Absent** in the WebView. A platform `MediaSession` and `MediaStyle` notification (about 150 lines, no library, 1–2 KB) gives the system media card, and its buttons reach the page in 3 ms, even from a frozen process (VERIFIED). media3 would add 446 KB. |
| B.4 | Audio focus | The WebView takes it for `<audio>` (not for Web Audio). A transient loss pauses and resumes; a permanent loss pauses; the page sees only pause and play (VERIFIED). |
| B.5 | Starting the service from the background | **Refused**, except from the foreground or the system's media buttons (VERIFIED). |

## Findings that decide the design

### Periodic work: a JobScheduler job runs the page, live or headless

- **Process dead:** a forced job started the process, `onStartJob` ran on the main thread
  63 ms later, `WebView(applicationContext)` took 108–175 ms, and the page ran its task
  (fetch 508 ms, a bridge message, a notification) in 1.8 s. It shares `localStorage` with
  the activity's page (VERIFIED).
- **Nobody forcing it:** a one-off job with the process killed started a new process by
  itself 52.6 s after scheduling; a periodic job (15 min, flex 5) ran by itself 12 min later
  in a new process (VERIFIED, charging emulator).
- **Why a page with no window runs:** a WebView that is not paused declares itself visible
  "to allow for background operations" (Chromium `browser_view_renderer.cc`, DOC). So the
  page cannot tell from `document.hidden` that it was started for a task: the shell must say.
- **Use https.** A plain-http fetch from the page is blocked as mixed content unless the shell
  allows mixed content, the network security config allows cleartext, and the policy names
  the host (VERIFIED).
- **What can be promised:** at most every 15 minutes (`getMinPeriodMillis` = 900000), and
  "when the system allows": hours in Doze or low standby buckets, once a day in the
  restricted bucket, never after a force-stop until the player opens the app; survives a
  reboot if persisted. Each run gets 10 minutes and must say it is done (VERIFIED + DOC).
- **Manifest:** a `JobService` with `BIND_JOB_SERVICE`, not exported; `RECEIVE_BOOT_COMPLETED`
  for persisted jobs; `ACCESS_NETWORK_STATE` for a network constraint (without it `schedule`
  throws a `SecurityException`, VERIFIED). Play asks no declaration for jobs.

### After HOME the page has a minute at best, and no warning

Blink stops a hidden, silent page's timers 60 s after it is hidden (`page_scheduler_impl.cc`,
`kDefaultDelayForBackgroundTabFreezing`, DOC); an audible page is exempt. Separately, Android
freezes the cached app about 10 s after it becomes cached: 70 s after HOME, or 21 s if the
player opens another app and leaves it (VERIFIED, every run). No `freeze` event reached the
page in more than 20 runs. **CAPABILITIES.md's "the page runs on for about a minute" is the
best case.**

### Background audio needs a foreground service, started by the player

- Without one, audio stops when the process is frozen (70 s, or 21 s), whatever the shell
  does with the web view (VERIFIED).
- With a `mediaPlayback` foreground service, audio and JS ran on, unthrottled, through HOME,
  screen off and forced deep Doze, with fetches still working (VERIFIED, emulator only).
- The service can only be started from the foreground or from the system's media buttons;
  20 s after HOME it was refused (`ForegroundServiceStartNotAllowedException`, VERIFIED).
  So it starts when the player presses play in the app.
- **Play policy:** every foreground service type is declared in the Play Console with a
  description and a video, and for media playback "Playback must be user-initiated; any
  automatic soundtracks that play when you open an app do not qualify (for example,
  background game soundtracks)". A game's music is not background audio.
- `WebView.onPause()` hides the page and leaves JS and audio running; `pauseTimers()` stops
  every WebView in the process and kills audio: **never call it.** `document.hasFocus()` was
  false in all 1832 samples: not a signal.

### Media controls are native, not the page's

`navigator.mediaSession` does not exist in the WebView (`'mediaSession' in navigator` is
false). A platform `MediaSession` with a `Notification.MediaStyle` notification and
`PlaybackState` actions gives the system's media card (title, artist, play/pause,
previous/next, a seek bar); `cmd media_session dispatch`, media keys and the headset button
reached the page within 3 ms, and woke a frozen process to do it (VERIFIED). The play button
may start the foreground service even after a freeze (the system allows 10 s).

## What the activity and the page are told (VERIFIED)

| Event | Activity | Page (shell as today) |
|---|---|---|
| HOME or another app | `onPause`, `onStop`, `onTrimMemory(20)`; `onTrimMemory(40)` about 60 s later | `pause`; hidden at once; timers 1/s, stopped at 60 s if silent |
| Screen off, app in front | `onPause`, `onStop` | hidden; the app is not frozen (TOP_SLEEPING) |
| Notification shade, recents | focus lost only | stays visible, full rate |
| Phone ring, app in front | nothing | audio pause and play only |
| Back to the app | `onRestart`, `onStart`, `onResume` | `resume`; visible |

## What needs a real phone

Audible playback; screen-off playback with real CPU sleep; lock-screen and headset controls;
real calls; the freezer on OEM builds (Samsung, Xiaomi); natural Doze windows and job runs on
battery over hours; the notification permission prompt; and a Play Console listing for the
foreground service declaration.
