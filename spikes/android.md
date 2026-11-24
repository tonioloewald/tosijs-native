# Android: where native code goes, lifecycle, backup, notifications, permissions

Two spikes on Android 16 emulators (Tauri 2.12.7, wry 0.57.3). `android/` keeps the
manifest patcher, the backup rules, and the Tauri plugin that was built as the alternative.

## Decision: a plain Kotlin shell for Android

Both were built with the same features and passed the same contract:

| | Tauri + a local Kotlin plugin | plain Kotlin WebView app |
|---|---|---|
| release APK (arm64) | 7.9 MB | **81 KB** |
| clean debug build | 38 s | **9.6 s** |
| hand-written, Android only | 435 lines + 81 of Rust, on the 180-line Rust shell | 349 lines, all of it |
| not ours | 1415 lines of Kotlin regenerated each build | none |
| path of a feature | JS → Rust → JSON → Kotlin | JS → Kotlin |
| toolchain | Rust, NDK, JDK, Gradle, and Gradle calling back into the CLI | JDK, Gradle |
| permissions as built | INTERNET, a broad file provider, cleartext in debug | none |

Every Android feature in the plan (keep awake, share, lifecycle, billing) is a Kotlin API,
so under Tauri each one crosses Rust only to come back to Kotlin. Tauri stays for the
desktop. The plugin route is proven and is the fallback: a path-dependency plugin crate
with an `android/` library, called from Rust inside the one `bridge` command, gives the page
no new command.

## Findings

- **A synchronous bridge command stalls every other call while a system sheet is open.**
  VERIFIED: 17.5 s behind a share chooser. The command must be async.
- **`visibilitychange` is reliable on Android**: 14 of 14 pauses within 2 ms of `onPause`.
  `blur`, `focus`, `pagehide` and `document.hasFocus()` say nothing useful.
- **After HOME, timers run at 1 Hz for a minute, then the process is frozen** (+71 s).
  Nothing runs while frozen; the first tick back carries the whole gap.
- **A plain link, a `target=_blank` and `window.open` all replace the game in its own web
  view** by default. A navigation hook that refuses everything off the app's origin fixes it.
- **Share**: `ACTION_SEND` through a chooser. `onActivityResult` says the same for chosen and
  dismissed; the chooser's `IntentSender` fires only on a choice. A file needs a
  `FileProvider` *subclass* (the stock class is already declared by Tauri's template).
- **Keep awake**: `FLAG_KEEP_SCREEN_ON`, proven from outside (`mHoldScreenWindow`).
- **Auto Backup restore is proven** with the local transport: the save comes back at
  install, before first launch. By default the whole app is backed up, 4.4 MB of web view
  profile for a 76-byte save, against a 25 MB all-or-nothing quota. Rules that include only
  the save file make it 3 KB. It runs at most daily, only if the player has backups on, and
  fails silently: hence the contract's `backup` durability, not `reinstall`.
- **Scheduled notifications** through `tauri-plugin-notification` fire, also with the
  process dead. Its Android half loses them on reboot, lists none as pending, and does not
  say which was tapped on a cold start; own Kotlin (about 200 lines) fixes all three.
  Stay inexact: an exact alarm needs a permission Play grants only to clock apps.
- **Notification permission**: `prompt` on a fresh install and after one refusal, `denied`
  after two (no more dialogs), `granted`. Below API 33 there is no prompt at all.
- **Web view permissions**: with no permission in the manifest, `getUserMedia` and
  geolocation are refused with no dialog. The handler must still say no first, or the
  system's permission activity flashes and the page sees a pause and a resume.
- **Play Billing cannot be tested without a Play Console app**: the library is blocked for
  apps not uploaded to Play, and a licence tester must match a configured package.

## Other Android-family targets (DOC)

Android XR runs the same APK as a panel, on Play. Quest runs it too, through Meta's store,
with Meta's own billing and no Google services. Fire OS has Amazon's store and billing.
ChromeOS needs an x86_64 build as well.

## Only the owner can do

A Play developer account, the app under its real package name, an internal testing release,
one in-app product and a licence tester: then one test purchase and restore. A real phone
with a lock screen for the lifecycle table.
