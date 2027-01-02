# Changelog

All notable changes to tosijs-native. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[semantic versioning](https://semver.org/) (before 1.0, a minor version may change the API).

## [Unreleased]

### Fixed

- **A background run that has ended cannot write the saves** (#6432, what was left of #6403). On an iPhone, a call of
  its page that had not returned, such as a download that never answers, kept its store for as long as it waited, and a
  save arriving from another device then was merged into the saves as they were, over newer ones. A closed window's
  page stops taking other devices' saves too, and still saves its own.
- **An app that asked for its task in an earlier launch keeps its background runs** (#6448). On an iPhone, a run that
  reached a page already open asked for the next one only if that page had called `tasks.schedule()` itself, so an app
  that calls it once had no more runs until it was opened anew. The interval comes from the save file now.
- **`tosijs-native upload --target android` asks Google Play again when it is down** (#6476), up to three times over 40
  seconds: a 503 as the release went on its track ended the command, and the build and upload had to run again. The
  bundle itself and the commit are still sent once, as a second could be refused for the first.

## [0.17.2] - 2027-01-02

Placeholders that cannot be taken for what is typed, and two faults in how an iPhone app runs in the background.
One call that was accepted is now refused, marked **Breaking** below. It is a patch all the same: on an iPhone or a
Mac that call stopped every later save, so no app that works there can depend on it.

### Changed

- **A placeholder is pale and slanted** (`tosijs-native/look`), as pale as in Apple's own apps: at 0.17.1's strength an
  example such as "example.fi" still passed for something typed. With an iPhone's or a Mac's Increase
  Contrast on it is strong enough to read (4.5:1), and slanted still. What someone needs to know belongs beside a field, not in its
  placeholder. `--app-hint` is the pale one and `--app-hint-clear` the other; an app's own rule wins over both.

### Fixed

- **A page iOS has let go takes its store with it** (#6403). WebKit kept the bridge of a finished background run, or
  of a closed scene, and with it a store still listening to iCloud with the saves as they were then: in an app with
  `tasks` and `cloudSaves` it could write old achievements and records over newer ones. And with `tasks` and no
  `library`, a run could go to a bridge with no page, and fail after 12 seconds.
- **A background run that launched an iPhone app asks for the next one** (#6405). It never did: the system started
  the app for its `tasks` once, and not again until the player opened it. Now the shell asks for the next run itself,
  by the interval in the save file, and what such a run's page asks of the system reaches it.
- `tasks.cancel()` from such a run takes back what was asked for, and a page with no window cannot start a purchase
  (Android's refused one already).
- **Breaking: `tasks.schedule({ every: Infinity })` is refused**, in every shell. On Apple's systems every save after
  it failed. To stop a task, call `tasks.cancel()`.
- A folder of `files` that is no longer used stops being watched (each page that used it kept a file descriptor).

## [0.17.1] - 2027-01-02

An element's full screen no longer ends an iPhone app, and what is typed no longer looks like a hint.

### Fixed

- **An element's full screen ended an iPhone app** (#6379). WebKit takes the web view out of its window for
  `element.requestFullscreen()`, and in an app that declares no `library` nothing else held it: the app died at the
  end of the animation, every time, on iOS 26.5 and 27.3. The shell holds it now. The notes example opens and closes
  full screen in its check, which fails without this.
- **What is typed in a field is the page's text colour** (`tosijs-native/look`), not that of what is around it: a
  label in the softer colour gave it to the field too, which in the dark made what was typed and the placeholder the
  same grey. A dropdown's choice and a setting's text (`settingsPage`) are the same. So a field or a
  dropdown on a coloured surface no longer takes that surface's text colour: give it one of its own there.
- **A placeholder is softer than what is typed in every look**, and can be read in a field on the page's own
  backdrop whatever the accent (`--app-hint`, worked out for each accent). An app's own `::placeholder` rule wins over it.

## [0.17.0] - 2027-01-01

An app says which languages it is in, and takes a photo without asking for the camera.

Sizes (gzip, from the build): index 12.9 kb, shared 47.8 kb, contract 24.5 kb, controls 16.5 kb,
look 5.9 kb, and ui 0.4 kb; 0.9 kb more than 0.16.0, all in shared: the config's checks of languages and reasons.

### Added

- **`languages`**: the app's languages, its own first (`['fi', 'sv', 'en']`). The App Store's page lists them,
  and Apple's own words inside the app (Copy, Take Photo) follow them. An app that doesn't say is in English
  as far as Apple knows, whatever its page says: add it to any app that isn't in English alone (#5900).
- **A permission's reason in each language**: `{ fi: '…', en: '…' }` in place of the sentence (`camera`,
  `takePhoto`, `microphone`, `siri`, and `location: { reason: { … } }`). One sentence for everybody still works.
  `permissionReasons(config)` reads them.
- **`takePhoto`**: a file input for pictures offers Take Photo and the photo library on an iPhone or iPad, and
  nothing else of the camera: the page can't have it, and Android asks for no permission. An app that declared
  `camera` only for its file inputs should declare this instead: Google Play listed a camera permission it
  never used (#5900). One of the two, not both.

### Changed

- With no camera declared, the console's advice on a file input that opens Files names `takePhoto`.
- **An app with `camera` and no `microphone` is offered no film by a file input** (iOS): a film needs both. An
  input with no `accept` offers pictures and Files, and `video/*` opens Files. Declare both for Take Video.
- A file input naming a kind the shell doesn't know to be safe opens Files with every file to choose from
  (iOS), in an app without both `camera` and `microphone`: `.opml` and `.gpx`, which offered the camera before, and a
  few that didn't, such as `.rar`. The usual documents, archives, and sounds keep their filter.

### Fixed

- **A file input could still offer the camera to an app that doesn't declare it** (iOS), and picking it ends the
  app: `accept="audio/*"`, `*/*`, `.mpg`, `.opml`, `text/plain;charset=utf-8`, and others that WebKit takes for a
  picture, a film, or anything at all. Since 0.6.0. An app with a file input for sound or for a backup should update.
- **A page could ask for the undeclared one of camera and microphone after all** (Apple), which ends the app:
  the guard sat on `navigator.mediaDevices`, which WebKit drops and makes again without it. It is on the class
  now. So did a request with `null` for the other (`{ audio: true, video: null }`), which WebKit takes for
  yes. Only an app that declares one of the two, and whose page asks for the other, could meet either.

## [0.16.0] - 2027-01-01

An app opens on its own icon and name, and a car's screen is never blank.

Sizes (gzip, from the build): index 12.9 kb, shared 46.9 kb, contract 24.5 kb, controls 16.5 kb,
look 5.9 kb, and ui 0.4 kb; 0.4 kb more than 0.15.0 in shared. An iOS or Mac app with no launch image carries
its icon once more for the launch screen: about 20 kb zipped, and up to 180 kb for a detailed one

### Added

- **A car's tab says so when it has no rows**: `empty` on a library's tab ("Nothing up next"). It was blank
  under the tabs, and still is without one (#6293).

### Changed

- **The launch screen is the app's icon and name, unless the config says otherwise** (#6293): with no
  `launch`, and with one that has only colours. On iOS and the Mac those were plain white and the bare colour;
  Android 12 and later showed the icon, with no name. `launch.image` still puts an SVG or PNG in their place,
  `center`ed, `contain`ed or `cover`ing, and the new `image: false` is the colour alone, on Android too: an
  app that had only colours on purpose adds it. The name is black or white, whichever reads better on the
  colour, light and dark. On Android 12 and later the system's own splash hands over to it with nothing moving.
- **Every app now has that screen over its page until it calls `native.ready()`**, or for three seconds after
  the page loads; one with no `launch` had nothing there before. An app that never calls `ready()` opens about
  three seconds later than it did: call it when the first frame is up.
- `launchScreen(config)` always answers a screen (it was `null` with no `launch`), with `text`, `darkText`
  and `name`.

### Fixed

- **A car's first screen was blank until the page gave its library**: now the app's name and the system's
  spinner (iOS 18.4 and later; the name alone before). A car takes no picture there. A library with no tabs
  shows the name too.

## [0.15.0] - 2026-12-31

The shell's player says why it paused, and two fixes for Android.

Sizes (gzip, from the build): index 12.9 kb, shared 46.5 kb, contract 24.4 kb, controls 16.5 kb,
look 5.9 kb, and ui 0.4 kb; 0.4 kb more than 0.14.0 in shared, and 0.8 kb in contract

### Added

- **The shell's player says why it paused** (`audio.pausedBy`, and `media.held()`): the page, one of the
  system's buttons, another app or a call, the headphones, its end, an error, or `system`, where nothing said
  why. `audio.interrupted` is true until the audio is heard to be given back, `audio.pausedNote` is what the
  system said, for a log, and the event `pausedby` fires when more is known of a pause already told. An app
  whose listener reports "it pauses by itself" can find out what did (#6200). In TypeScript they are required
  members: an app that builds its own `NativeAudio`, or `held()`'s answer, for a test adds them.
- **For a shell's author:** the contract requires `pausedBy` of a shell with a player.

### Fixed

- **Android: the shell's player pauses when the headphones go**, and after a call they went in it stays
  paused. Android moves the sound to the phone's speaker and leaves the pausing to the app; the player played
  on, aloud (#6207). An app that plays its own `Audio` element gets nothing from this.
- **Android: a changed config reaches the next build's manifest** (#6198). In 0.5.0 to 0.14.0, an Android build
  made again with the same version and build number kept the last build's manifest: its permissions, backup,
  plain HTTP, app links, services, and Play Billing. From 0.6.0, builds signed with your own keystore were not
  affected. **If you gave out a debug-signed APK after changing the config, check what it asks for.** Building
  with 0.15.0 is enough: the work folder need not be deleted.

## [0.14.0] - 2026-12-31

`native.net.text` says when a feed has not changed, and the shell's player says when it stopped and survives
the system's media service.

Sizes (gzip, from the build): index 12.9 kb, shared 46.1 kb, contract 23.7 kb, controls 16.5 kb,
look 5.9 kb, and ui 0.4 kb; 0.3 kb more than 0.13.1 in index and in shared, and 1.1 kb in contract

### Added

- **`native.net.text(url, { have })`**: an answer has a `mark`, and asked again with it the shell answers
  `{ status: 'same', mark }`, with no text, where nothing changed: the server is asked only for what is newer
  (`If-None-Match`, `If-Modified-Since`), and what comes is compared with what came last (SHA-256), for the
  servers that say nothing. A mark belongs to the address that answered, past any redirect: no other server is
  sent it, or believed that nothing changed. Of 27 podcast feeds 23 were the same half an hour later. One app's page, its
  thirty feeds read each hour, took 488 MB and now takes 144 (iOS Simulator, 2026-12-31), and iOS ends the
  largest page first. With no `have`, an answer is what it was, and its `mark`.
- **`media.held()` says when the player stopped** (`pausedAt`, ms), and so does `playback.state`. A page loaded
  again finds the player paused further on than anything saved, and has to say when that was: what another
  device saved since is later. The docs' example saves it. It is null where nothing has played: there is nothing
  new to save then.

### Fixed

- **The player is made again when the system's media service starts again** (it does after a crash), with its
  source, place, and speed, and plays on if it was playing (on iOS, if nothing else is). Every player made
  before is dead then: on iOS nothing played until the app was started again, and on Android the page heard a
  network error. `bin/crash-android.ts` kills Android's server and looks; iOS's can only be started again by hand
  (Settings, Developer, Reset Media Services).
- Android: a player in error is let go of. A live stream sought by the page answered with an error every two
  milliseconds.
- **A player that fails keeps its place.** It said 0 with its error, on Apple's platforms and Android, which an
  app that saves the place on an error took for the listener's.
- iOS and the Mac: a seek cut short by something other than a newer seek left the player "seeking", telling
  the page nothing more as it played on.
- iOS: after another app or a call has had the audio, the app's session is made active again by the next play;
  it was left to AVPlayer.

## [0.13.1] - 2026-12-30

`settingsPage()` shows what the app itself sets.

Sizes (gzip, from the build): index 12.6 kb, shared 45.8 kb, contract 22.6 kb, controls 16.5 kb,
look 5.9 kb, and ui 0.4 kb; 0.3 kb more than 0.13.0 in shared and in contract.

### Added

- `native.settings.onChange(listener, { own: true })` hears what the app sets itself too (#6165).

### Fixed

- **`settingsPage()` follows what the app itself sets**, as it is set: a page made once and kept went on
  saying what was so before (a player's own speed button, and its Settings), until something else changed (#6165).
  A choice's page of choices moves its tick as well.
- A `native.settings.set()` the shell refuses takes back that setting alone, not whatever was set meanwhile.
- The large-text rules follow a list whatever its tag.

## [0.13.0] - 2026-12-30

`settingsPage()` leaves what is in use alone, Glass's words can be read over any accent, a name can be kept out
of what Siri is taught, and an app's own scripts have the Simulator's helpers.

Sizes (gzip, from the build): index 12.6 kb, shared 45.5 kb, contract 22.3 kb, controls 16.5 kb,
look 5.9 kb, and ui 0.4 kb; 0.5 kb more than 0.12.0 in controls and in look (each row's own state, and
the arithmetic of contrast), and 0.1 kb in shared and in contract.

### Added

- **`library.set`'s names take `untaught: true`** (#5846): matched like any other when somebody asks, and left
  out of what Siri is taught to hear, where a private feed's titles don't belong. Asked for, it is like any
  other: what `look` answers is given to Siri and said.
- `tosijs-native/build` has the Simulator's helpers: `simulatorTarget()`, `simctl`, `cues()`, `silentPush()`,
  and `askLibrary()` (#5847). Each app's check scripts had a copy of its own.
- `buildIosApp`'s `testStore` sets a debug build's prices, country, and language, for a picture of an app's
  prices as its buyers see them; every product was $0.99, in the US (#5788).

### Fixed

- **A name of any length is matched at once.** `native.library` compared whole titles, and one its publisher had
  filled with accents held every ask by voice: 24 seconds for 200,000 of them. The first 200 characters are
  compared now, and taught to Siri (#5805). Since 0.10.0.
- On iOS and the Mac, a picture over 10 MB is asked for again after a day, not every five minutes (up to 10 MB
  each time, on the phone's own data), as on Android since 0.12.0 (#6108).
- **The look leaves a checkbox and a radio their own size**, where each was as wide as its line and pushed the
  words beside it off the page; a radio takes the accent colour, as a checkbox does. Switches look as they did.
- **`settingsPage()` leaves what is in use alone.** Every row was written again on any setting's change, so a
  slider being dragged jumped back as another setting changed. Each row now follows its own setting. A text
  its schema refuses is taken back at once, where it stayed until the field was left and something else
  changed; the names a screen reader says follow the language; and a page made again and again leaves no
  listeners behind (#5805). It belongs in the document: in a shadow root of your own its rows now follow
  nothing.
- **Glass's words on its backdrop can be read whatever an app's accent is** (one written as `#rrggbb`): its
  muted text fell to 3.75 to 1 with a black accent, and in dark mode a yellow one left even the titles at 2.8.
  The muted text is as strong as it has to be, and a bright accent's dark backdrop is darker. An app whose words
  could be read looks as it did (#5805). A filled button's white on a pale accent is still the app's to choose.
- **A library with no names clears what Siri was taught**, also when it is the first the app gives after it
  starts. Siri keeps the titles while the app is closed, and an empty first library was taken for no change, so
  those of an app signed out of and closed stayed. Since 0.10.0.
- A `tosi-page`'s bar is no landmark for a screen reader: a list beside its page had two banners, with no names.
- A store upload Xcode couldn't sign for an app that declares `siri` or `car` says what to turn on for its App ID,
  as it did for `cloudFiles`.
- `tosijs-native upload --unreviewed` is logged as the build goes, not before it is made, and names the commit it
  was built from.
- **The upload gate sees source in a folder called `reviews` or `checks`**: only those beside the app's
  config are taken for reports and checklists. One anywhere (`src/reviews/`) could change after
  its review and still be sent as reviewed.
- A signed iOS build leaves none of the provisioning profile in the temporary folder.

## [0.12.0] - 2026-12-29

A way to the store's own page for a subscription, and artwork on Android fetched by the rules, once, and kept.
Apps with artwork on Android should be built again with this one (Security, below).

Sizes (gzip, from the build): index 12.6 kb, shared 45.4 kb, contract 22.2 kb, controls 16.0 kb,
look 5.3 kb, and ui 0.4 kb; 0.1 kb more than 0.11.2 in shared, and 0.3 kb in contract.

### Added

- **`native.manageSubscriptions()`** shows the store's own page for the player's subscriptions to the app, to
  change or cancel (#5791): Apple's sheet over the app on iOS, Google Play's page on Android, and the Apple
  Account's page on the Mac. `false` where the store doesn't serve the app's subscription (the web, a direct
  download) or can't be reached. The Apple Account's page, all an app could link to, leaves out what was
  bought in TestFlight. Seen in the Simulator with a test subscription, and not yet on a device.

### Security

- **On Android, Now Playing's artwork is fetched under the config's network rules** (#5153), as on Apple
  platforms since 0.10.0: a redirect was followed wherever it led, and a picture of any size was read and
  opened, so its host could end the app that showed it. Each redirect is checked now, at most 10 MB is read,
  in 20 seconds however slow the host, and only a picture of a kind hosts send, of at most 5000 by 5000
  pixels, is opened. Affects 0.5.0-rc.0 to 0.11.2 on Android, in apps that pass artwork to
  `native.media.update`, until they are built again. No advisory: the address is one the app's own page
  gave, and nothing of the answer but the picture is shown.

### Changed

- **On Android, artwork is fetched once and kept**, small, in the app's cache; it stays on the lock screen while
  the same thing is given another picture, goes when something else plays, and one that couldn't be fetched is
  asked for again at a later `media.update`. It is up to 512 pixels wide, where it was often 375.

## [0.11.2] - 2026-12-28

On iOS and the Mac, pictures the shell fetches are kept, small, and only a picture is opened as one.

Sizes (gzip, from the build): index 12.6 kb, shared 45.3 kb, contract 21.9 kb, controls 16.0 kb,
look 5.3 kb, and ui 0.4 kb, all as in 0.11.1.

### Changed

- **A picture the shell fetches on iOS and the Mac is fetched once and kept** (Now Playing's artwork, a
  car's rows), made small: at most 1024 pixels on its longer side, in the system's caches, 60 MB in all,
  fetched again behind what is drawn after 30 days, so a picture that changes sooner needs a new
  address. A car asked for every row's full-size picture on each connection, on the phone's own data:
  45 podcasts' covers are 37 MB as published and 8 MB kept. Four are fetched at a time, what is playing
  first, then the tab a car opens on. No API changes.

### Fixed

- **A car's row pictures are made for its screen's own density.** They were made at one pixel to a
  point, so could be soft on most cars' screens.
- **On iOS and the Mac, Now Playing keeps its picture while the same thing is given another**, until the
  new one is there: the lock screen went blank between them. One that couldn't be fetched is asked for
  again at a later `media.update`; it was not until the address changed.
- **On iOS and the Mac, only a picture is opened as one**: a JPEG, PNG, WebP, GIF, HEIC, AVIF, ICO or
  BMP that says its size. The Mac also took a PDF, and a small one can be made to take minutes to draw.

## [0.11.1] - 2026-12-26

Fixes: files on the web, Now Playing's clock and artwork, and the car's screen in the Simulator.

Sizes (gzip, from the build): index 12.6 kb (+0.1: the web's files); shared 45.3 kb,
contract 21.9 kb, controls 16.0 kb, look 5.3 kb, and ui 0.4 kb, all as in 0.11.0.

### Fixed

- **The glass look's dark tab bar is a little more solid**, and the chosen tab's background fainter, so
  that tab's name stands out more with bright pictures scrolled under it: over a page of emoji, with one
  app's accent, by 4.5 to 1 where it was 3.6. Over plain white, or with another accent, it is less.
- **The car's screen can be seen in the iOS Simulator** (I/O › External Displays › CarPlay). CarPlay
  draws nothing for an app with no application-identifier, which a Simulator build lacked: the app
  opened to an empty screen. A debug Simulator build that declares `car` now has one. Builds for a
  phone always had theirs, from the profile.
- **In the Simulator, Now Playing says playing.** An iPhone works out whether an app plays from its
  sound; the Simulator can't, and showed every app paused. There the shell now says it.
- **The lock screen's clock no longer slips back when the artwork arrives**: the position told with
  the picture was the one from before it was fetched.
- **Artwork that arrives after `media.stop()` is left out.** It put the app back in Now Playing.
- **Now Playing's artwork is given at the size asked for** on iOS, not always whole: a podcast's can
  be 3000 pixels across.
- **A picture that says it is over 5000 by 5000 pixels is not opened** (Now Playing's artwork, a car's
  rows): a few hundred kilobytes could say 12000 square, and take 700 MB.
- **On the web, `native.files` keeps what is written when it is first used twice at once.** The
  browser's private folder was opened once for each call, and the ones that found another's probe
  gone fell back to memory, so files were lost on reload; two pages of an app opening together did
  the same, in Chromium too. `files.list()` no longer fails when a file is removed while it lists, and leaves out the
  one Chromium writes beside a file being replaced.

## [0.11.0] - 2026-12-23

Siri says what it is about to play, plays the latest, and answers "what's playing?"; and lists and
menus read whole at an iPhone's largest text.

Sizes (gzip, from the build): shared 45.3 kb (+0.3), contract 21.9 kb (+0.4: its case), controls
16.0 kb (+0.3: rows that wrap), index 12.5 kb (+0.1), look 5.3 kb (+0.2), and 0.4 kb the last two
now share, since 0.10.0.

### Added

- **Siri says what it plays** (#5798). `native.library.onAsk(handler, { look })`: `look` answers
  what an ask would play (`{ id, title, subtitle }`, or null), without playing it. Siri asks it
  first, names the episode and the show, and says so when the app has no such thing; what it found
  comes to the handler by its `id`. Without a `look`, Siri repeats the words it heard, or the app's
  own name. What a look answers is spoken aloud, on a locked phone too. An ask also says whether the latest is wanted (`latest`: "play the latest podcast",
  "play the latest Planet Money"). On an iPhone, with one app on 0.10.0 and then on this: asked with
  the phone locked and the app closed, by a show's name, part of an episode's title, a show it
  doesn't follow, the latest, and to carry on, it plays, and Siri names it.
- **"What's playing?" is answered.** What the lock screen is told now says what sort of thing it
  is, by the library's kind: a podcast (with its show), music or an audiobook. Seen on an iPhone.

### Changed

- **Glass's secondary text is darker in light mode.** Between cards, on the darkest part of the
  backdrop, it read at 3.6 to 1 with one app's accent, where WCAG AA asks 4.5; it is 4.5 or more
  now with most accents (the backdrop is a tint of yours), and a little less with a very dark or a
  pure blue one (4.3 with `#0000ff`, 3.8 with black).
- **At the system's accessibility text sizes, lists and menus wrap** (#5790). From 1.5 times the
  ordinary size, a row's words wrap and the row grows, where they were cut off; a row's value goes
  under its title, as iOS puts it; a menu's items wrap. `data-large-text` is on the root while one
  is in force, for an app's own styles. Ordinary sizes are unchanged. Rows can be
  taller than `rowHeight()` then: a bound list needs tosijs's variable-height mode, as the docs have
  it (`virtual: { height, minHeight }`), and an app that sets a row's height itself should let it grow.

### Fixed

- A field is never wider than what holds it: at the largest text size one was wider than a phone,
  and its page slid sideways. At the accessibility text sizes a field may also be narrower than its
  own width, beside other things; at the ordinary ones every control keeps the width it had.
- A page with no `heading` has no empty heading for a screen reader to stop at (#5790).
- An ask that had been answered could be answered again if a newer one came at the wrong moment.

## [0.10.0] - 2026-12-23

Apps can sell on Google Play, and an audio app can be asked for something by name: Siri, and the
car's screen. None of the three has been seen working for real yet; each entry says what has been.

Sizes (gzip, from the build): shared 45.0 kb (+2.7: the library, its checks and the matching of a
spoken name), contract 21.6 kb (+0.9: its cases), index 12.4 kb (+0.4), controls 15.6 kb (+0.1),
and look 5.2 kb (+0.0), since 0.9.0. An Android app that sells carries Google's billing library,
about 177 KB more; one that doesn't is unchanged.

### Added

- **Siri can ask an audio app for something, and a car's screen can** (#5798). Three capabilities:
  `library` (what the app holds: podcasts, music, audiobooks or radio; needs `backgroundAudio`),
  `siri` (the reason the player is shown; a permission) and `car`. The page gives
  `native.library.set({ tabs, names })` and answers in `native.library.onAsk(({ id, name, from })
  => …)`: a row picked in the car, a name said to Siri (matched to the names given, whole titles
  first, ignoring case, accents and punctuation), or neither, to carry on. On iOS: SiriKit's
  play-media intent handled in the app, and a CarPlay scene of lists. Either can start the app
  with the phone locked: the page starts with no window and can play, and the phone's own scene
  takes that page over when it opens. In a build with their entitlements only, and only for an app
  that declares them. **Not yet seen:** Siri hearing a request, and CarPlay's own screen; what has
  been, in the Simulator, is an ask reaching an app that isn't running, which plays 0.6 s later.
  **Before you declare them for a phone:** turn on Siri for the App ID; CarPlay audio needs
  Apple's grant first (BUILDING.md). Android Auto isn't built: there and on Tauri the calls are
  accepted and `can('library')` is false.
- **Purchases on Android: Google Play Billing in the Kotlin shell** (#4980). The same
  `products.*` contract as StoreKit's: a one-time product owned once bought, a subscription while
  Play lists it; a purchase for the app's account; `pending`, `cancelled` and `failed` with Play's
  reason; every purchase acknowledged, and again if that fails (Play refunds one left
  unacknowledged for three days); prices from each subscription's base plan. When Play can't be
  asked, what it last said stands and it is asked again: `restore()` and `proofs()` reject rather
  than answer that nothing is owned, and the page's first question is answered within a second. A
  proof is Play's purchase token, which only Google can explain, not a signed record as Apple's
  is. Built only into an app whose config names products, with Play Billing Library 8 (which Play
  requires of new apps and updates from 31 August 2026). It brings two permissions,
  `com.android.vending.BILLING` and `ACCESS_NETWORK_STATE`; the internet, which its library asks
  for to report its use to Google, is refused and the sender taken out. **Not yet seen against
  Google Play itself:** the rules are tested against a pretend one (`bun run test:android`). **If
  your app already names products:** its next Android build sells. Make the products in the Play
  Console first, or its Buy buttons fail saying Play doesn't serve them.

### Changed

- **Breaking for apps that upload: `upload` sends only a tree a pre-release review covers**
  (#5682). An app's release is its upload, not a tag, and one app's TestFlight build went up with
  a day of unreviewed work in it. `tosijs-native reviewed --tier <always-on|pre-minor|store>
  --report <file>` records HEAD as reviewed in `review-record.json`. `upload` refuses, before
  building anything, when no record covers the tree: a tester upload needs always-on, what a store
  reviews pre-minor (Google Play's closed and open tracks too). Reports, checklists, tests and
  root Markdown changing since the review don't count. A web build git ignores isn't checked,
  except that it may not be older than the review. `--unreviewed "<why>"` sends anyway and logs
  why. **When you upgrade:** record a review before your next upload, or it is refused
  (BUILDING.md, "A review covers every upload").

### Security

- **The Kotlin shell no longer reads what is owned from its save file** (the 0.8.0 review). On
  Android 7 to 11, `adb restore` could write one that said anything was bought, and so unlock
  whatever the config grants for it. Affects Android apps built with 0.5.0-rc.0 to 0.9.0, until
  they are built again; it needs the phone in hand, unlocked, with USB debugging on. No advisory or
  deprecation: those versions couldn't sell on Android, so there was no purchase to get round.
  Ownership is Google Play's alone now, and what it last said is kept where no backup or restore
  reaches.
- **Now Playing's artwork is fetched under the config's network rules on Apple platforms**
  (#5153): a redirect was followed wherever it led, and a picture of any size was read whole. Each
  redirect is checked now, at most 10 MB is read, and one that fails isn't asked for again for
  five minutes. Affects 0.5.0-rc.0 to 0.9.0 on iOS and the Mac, in apps that pass artwork to
  `native.media.update`; on Android it is still so (#5153). No advisory: the address is one the
  app's own page gave, and nothing of the answer but the picture is shown.

### Fixed

- **A select that shows icons starts where the look's buttons do.** tosijs-ui 1.20.11 starts a
  select's icon at a variable of its own (`--tosi-select-icon-padding-start`, 16px), so beside the
  look's 20px buttons and plain selects it sat 4px in. The look sets it to the buttons' padding,
  and the catalog's in-shell check now measures a select with icons as well as one without (macOS
  and iOS pass). Built and checked against tosijs-ui 1.20.11 (the peer range is unchanged).
- **The settings page writes only what changed.** Its rows' updates all run again on any setting's
  change and on a change of language. Each rewrote its value, its `lang`, its switch or its slider
  even when nothing in it had changed, and a line written with what it already says is drawn again:
  one app's Settings flickered as data arrived after launch (2026-12-21).

### Documented

- **Background audio on iOS: a page's IndexedDB, `localStorage` writes and `fetch` wait while the
  shell's player is quiet** (CAPABILITIES §11). They live in WebKit's network process, which iOS
  holds between two tracks. A player that waits on a write before starting the next track never
  starts it. Start the next track first, write behind it, and keep what must survive in
  `native.saves` or `native.files` (#5676).

## [0.9.0] - 2026-12-20

A phone and a tablet can be held apart: an iPhone upright while an iPad turns, as a till does.

Sizes (gzip, from the build): shared 42.3 kb (+0.2: the orientation check); contract 20.7 kb,
controls 15.5 kb, index 12.0 kb, and look 5.2 kb, each +0.0 since 0.8.2.

### Added
- `orientation` may be `{ phone, tablet }`, each `'portrait'`, `'landscape'` or `'any'` (a side
  left out is `'any'`). `{ phone: 'portrait', tablet: 'any' }` keeps an iPhone upright and lets an
  iPad turn, and that iPad keeps multitasking (no `UIRequiresFullScreen`); one app asked for it,
  to be a counter's till on an iPad held sideways. The phone's value goes to iPhones and to
  Android, whose manifest can't tell a tablet apart (Android 16 lets a screen 600 dp and wider turn
  anyway). A single value holds both, as before. `bun run examples` reads both back from the
  build: the trail example is now `{ phone: 'portrait', tablet: 'any' }`.

### Changed
- **Breaking for `tosijs-native/build` scripts:** `App.orientation` is now
  `{ phone, tablet }`, normalised from the config by `orientationOf`. Read
  `app.orientation.phone` (or `.tablet`) where you read `app.orientation`. A script that passes
  `app` straight to the builders, as the known ones do, needs no change. A hand-built `App` in the
  old shape throws on iOS.

### Fixed
- The look gives tosijs-ui's select the buttons' padding (20px on Glass, not its own 8px), so what
  it shows first no longer sits against a pill's curve (one app's language pickers, on an iPhone
  and an iPad). The rule is `:root tosi-select`: tosijs-ui's own goes in when the first select
  connects, after the look's, and won on order at the same specificity. The catalog's in-shell
  check connects a select after the look and fails without it.

## [0.8.2] - 2026-12-20

Pages on iOS hold still while things arrive above where you are reading.

Sizes (gzip, from the build): controls 15.5 kb (+1.0: the anchoring); contract 20.7 kb, index
12.0 kb, look 5.1 kb, and shared 42.1 kb, each +0.0 since 0.8.1.

### Fixed
- `tosi-page` keeps what is on screen in place when something above it changes height, as Chrome
  and Firefox do (CSS scroll anchoring) and iOS's WebKit doesn't. Measured in the iOS 26.5
  Simulator: 100 px added above what was on screen, the page didn't move, and
  `overflow-anchor` is unsupported. So every line that arrived late above the reader's place
  jumped the page under their finger. One app's settings page, opened at launch and scrolled,
  jumped as its sync line, its storage figures, and the show its player took up arrived.
  - **How:** following the spec, the page anchors to the first element on screen, remembers that
    element's place in the content, and when anything in the content changes size it scrolls by
    however far the anchor moved.
  - **Where:** only where the browser has no anchoring of its own, and never at the very top.
  - **What it never goes into:** an element that moves its own content is anchored as a whole:
    a box that scrolls by itself, a tosijs virtual list (it moves its own rows, deliberately without
    writing scrollTop, which kills momentum on iOS), and anything marked `data-anchor="none"`
    (WebKit drops the `overflow-anchor` style, so an attribute says it there). Fixed and sticky
    elements are never the anchor.
  - **Never interrupted:** a smooth scroll back to the top (a tap on the bar or the status bar)
    runs to the end; anchoring waits until it is over.
  - **Checked:** three cases in the catalog example's in-shell check pass on iOS, 17 passed:
    - a block above grows or is removed, a block below grows, and one at the top grows;
    - a self-scrolling box, scrolled inside, never moves the page later (with that rule taken
      out, the page scrolled −300 px);
    - a variable-height virtual list scrolled from deep down back to its top: the page never
      moves itself, and the list reaches its top. This case also passes without the list rule,
      because the Simulator run doesn't make the list spread. The rule is shown in WebKit
      instead: a row on screen, the list's spacer shrinking, 0 writes with the rule and −80 px
      without (`spikes/anchoring.md`).
  - **Skipped where it can't run:** the in-shell check now has a time limit per case, and the
    anchoring cases skip where the window isn't drawn (the Mac run, where no resize is ever
    delivered), so one case can no longer lose the whole report.
  - **Not covered:** an element the page cuts through that grows inside, below its own top, still
    pushes what follows it, as in the spec.

## [0.8.1] - 2026-12-20

A purchase asks the store again before it fails, and a purchase that does fail says why. App
Review rejected one app because a purchase "got an error", and neither App Review nor the app's
developer could see what had gone wrong.

Sizes (gzip, from the build): contract 20.7 kb (+0.2: the two cases), index 12.0 kb (+0.2: the
reason, and the web stand-in store's retry), shared 42.1 kb (+0.1); controls 14.5 kb and look 5.1 kb,
each +0.0 since 0.8.0.

### Fixed
- The Swift shell asks the App Store again for a product it hasn't served before a purchase of it
  fails: four times over three seconds. It used to ask again only while it had none of the app's
  products, so a product left out of a partial answer (one served at launch beside others that
  weren't) couldn't be bought for the rest of the launch, and no purchase waited for a store slow to
  answer. The web fallback's stand-in store follows the same rule.

### Added
- A `failed` purchase has a `reason`: a sentence for the developer saying why, in StoreKit's own
  words where it gave some. Examples are a product the App Store didn't serve, purchases turned off
  on the device (now checked before the sheet), a transaction that didn't verify, and a build with
  no store. `native.purchase()` returns it, filling in "the shell gave no reason" for a shell from
  before this version. It is meant for logs and testers' builds, not for the player. Every shell
  gives one: Swift, Kotlin (no store yet), Tauri (no store in a direct build), and the web.
- Contract cases: a purchase waits for a store that hasn't served the product yet, and a purchase
  the store can't make fails with a reason. The harness's `simulate.unserved(bridge, seconds)` is
  the store serving none of the app's products for that long; it maps to `debug.store.unserved` in
  the Swift shell and to `webBridge().unserve(seconds)` on the web. Both cases pass on iOS against
  StoreKit's test store, and the teeth tests make them fail for a shell that asks only once and
  for one that gives no reason.

## [0.8.0] - 2026-12-20

An app's own data in the device's own backup on Android too, and a player a page can take up
where it left off. Nothing changes for an app that declares nothing new: `deviceBackup` is opt-in,
and Android keeps backup off without it.

Sizes (gzip, from the build): contract 20.4 kb, index 11.8 kb and controls 14.5 kb, each +0.0 since
0.7.1; shared 42.0 kb (+0.3: `media.held()`, and the tests' stand-in shell, which should not ship,
#5626) and look 5.1 kb (+0.1: the two look fixes).

### Added
- `capabilities.deviceBackup`: the app's own data (the save file, the `files` folder and the
  settings, never downloads) in the device's own backup on Android too (Google's automatic
  backup), as an app's storage already is in iOS's iCloud and computer backups. Restored on a new
  device, never synced between devices, for an app whose data is the user's own and that runs no
  server. tosijs-native sets none of `cloudSaves`'s size limits, but Google keeps at most 25 MB per
  app in the cloud and backs up nothing past it; it is end-to-end encrypted with the screen lock on
  Android 9 and later, where one is set. Android reports durability `backup` and `can('deviceBackup')`;
  iOS reports it too; the Mac does not (Time Machine is the user's choice). The notes example
  declares it; `bun run examples` reads the Android build's rules back, and
  `bun bin/backup-android.ts` backs a note up and restores it on the emulator.
- `native.media.held()`: what the shell's player held when the page started (its `src`,
  `position`, `duration` and whether it was `paused`), or null. iOS ends a page behind another
  app for its memory, and the shell loads it again while the audio plays on; a player that then
  gave the source it remembered stopped the audio, and started it again from where it had last
  saved its place. Asked first, it takes up what plays (Playback).

### Fixed
- The look: a date or time field on iOS is the width and height of every other field. iOS draws
  these inputs as its own control, which ignored `box-sizing`, so the field ran 28px past its card,
  and added its own padding, so it stood 53px tall to a text field's 44. Its value now sits at the
  start, as a text field's does, and an empty one keeps a line's height (#5603).
- The look: an inset list in a page body is as wide as a card beside it. Its own margins, meant
  for a list on the page's backdrop, inset it a second time inside the already inset column (32px
  narrower, and 40px below it instead of the column's 16px gap) (#5604).
- The shell's audio element (`media.audio()`) changes `paused` only with its `play` or `pause`
  event, as an audio element does: a shell's report that changed it without the event changed it
  silently, so a page keeping its account by the events drew the wrong button.
- The shell's player on Apple (`media.audio()`, AVPlayer) told the page it had paused while the
  audio played on. Told to play before its audio was there (a new source still resolving),
  AVPlayer reports paused for some 50 ms by itself, and the shell took that for the system's
  pause: the page's play was refused ("interrupted by a pause"), the page drew a paused player,
  and its time stood still for as long as the audio played. A pause is now the system's only once
  it has held for half a second on audio that can play, and is then made real; and a player found
  playing while the shell had it paused is reported playing (`play`, `playing`).
- The shell's audio element, on a page loaded again while the audio played on that gave its own
  source before asking what the shell held: the shell keeps the highest call number it has taken
  (the last page's), so every report it made, a stale one too, read as current, and a stale pause
  refused the page's play. The page's calls now go on from the shell's number.

## [0.7.1] - 2026-12-19

A fix for apps whose iPad build App Store Connect refused. The bundles are unchanged since 0.7.0
(contract 20.4 kb, index 11.8 kb, shared 41.7 kb, controls 14.5 kb, look 5.0 kb gzip, each +0.0):
the fix is in the iOS build.

### Fixed

- An iOS app whose orientation is locked (`orientation: 'portrait'` or `'landscape'`) runs full
  screen on an iPad (`UIRequiresFullScreen`). Without it App Store Connect refused the upload
  (ITMS-90474): an iPad app that multitasks must take all four orientations. An app that turns
  (`'any'`) keeps multitasking. BUILDING, CAPABILITIES and the config's page said iPadOS
  letterboxes such an app; they say this now. (#5419)

## [0.7.0] - 2026-12-14

The first release an app can build on entirely through the package: the look, the native controls
and the build helpers our own apps used by path are public entry points now, and the nav stack's
history has a model test behind it.

Sizes (gzip, from the build): contract 20.4 kb, index 11.8 kb and shared 41.7 kb, each +0.0 since
0.6.0; the new, opt-in controls 14.5 kb and look 5.0 kb. A page that imports the API carries index
and shared; one that uses the controls adds them, with tosijs and tosijs-ui its own.

### Added

- `tosijs-native/controls`: the native controls, as tosijs-ui components: a page with its top bar,
  a stack of pages pushed and popped as each platform does it (side by side where the width fits),
  a bottom tab bar, list rows for tosijs's virtual lists with swipe actions, and covers
  (`openCover`, `closeCover`): what shows over everything as a step in history, so Back closes it.
  `tosijs-native/look`: each platform's look (Material on Android, Glass on Apple). Both leave
  tosijs, tosijs-ui and this package's API to the app (optional peer dependencies), ship with
  types, and have pages on the site (Native controls, The look).
- `tosijs-native/build`: what an app's own scripts use to build and run it: `loadApp`,
  `buildIosApp`, `buildKotlinApk`, `launch`, `adb`, `adbPath`, and `emulatorTarget()`, an Android
  device that is never a phone unless `ANDROID_SERIAL` names it, even one that comes online while
  it starts an emulator. Bun only, and its shape may change before 1.0.
- `upload --target android` sends a new bundle, signed with the upload key, to a Google Play
  testing track (internal by default, or `--track closed|open`) through Play's Developer API,
  with release notes from `--notes` in the Play Console's pasted form; `status --target android`
  lists what each track holds. The key is a service account's (`--api-key` or
  `GOOGLE_PLAY_API_KEY_PATH`), used only to sign the token request; production stays the
  account holder's (BUILDING.md, Google Play).

### Fixed

- The nav stack's history: moves happen one at a time, and a pop takes its page off at once, so
  showing another tab before a Back lands no longer leaves the page or takes history a step too far
  (out of the app at a root); a reload on a pushed page leaves Back working; a stack out of sight
  pops at once, so a tab bar showing it next finds history at its depth; a page still sliding out
  no longer counts; and Back onto a cover still open keeps the stack and history in step. Reported
  by an invoicing app built on the controls; a model test now drives the stack against a simulated
  history (`ui/controls/nav-stack.model.ts`).
- The command's lookups (verbs, targets, Play tracks) and the look's `?look=` hold no prototype, so
  a name like `constructor` is unknown rather than a crash.
- `upload` refuses its flag-only mistakes (a store's flags for the other, Play's track) before it
  loads the app, so they're said at once, even before the web app is built.

## [0.6.0] - 2026-12-11

What shipping a real app (a podcast player, through TestFlight and App Review) called for: the
system's text size reaching the page, StoreKit's slow first answer no longer holding an app up,
the safe area from the first frame, launch screens in dark mode and Android's own colours,
plain-HTTP media for an app that declares it, Android store builds Play accepts, and a stricter
command. Upgrading changes two things an app may rely on (Changed): Android's WebView no longer
scales a page's text by itself, and a native page doesn't zoom.

Sizes (gzip, from the build): contract 20.4 kb (+5.3 since 0.5.0), index 11.8 kb (+0.7), shared
41.7 kb (+8.0); a page that imports the API carries index and shared.

### Added

- **The system's text size reaches the page** (#5146): `native.textScale()` is the size the
  player chose for text in the system's settings, as a factor of the default (iOS's Dynamic
  Type: body text's size over 17 points, up to 53 / 17 at the largest accessibility size;
  Android's font scale; on the web, the browser's default font size over 16; 1 on the Mac and
  in Tauri), and `native.on('textScale', (scale) => …)` hears it change. The shells also put it
  on the page as the CSS custom property `--tosi-text-scale`, on the root element from the
  page's first script and again when it changes (only then: an app's own factor, set on the
  root as the API docs say, survives a rotation), so CSS needs no script:
  `calc(17px * var(--tosi-text-scale, 1))`. Bridge: `info.textScale` and the `text.scale`
  event. Two contract cases (`simulate.textScale`: `debug.textScale` in the Swift and Kotlin
  shells), each with a teeth test. See Changed: Android's WebView no longer scales text itself.

- **The launch screen follows dark mode**: `launch.darkBackground` (default: `background`). iOS:
  the launch storyboard names an asset-catalog colour with a dark appearance, and the shell's
  cover is a dynamic colour; the Mac's cover takes the appearance the app opens in; Android's
  `values-night` theme takes it, with its bar icons.

- **Android's own launch colours**: `launch.android: { background, darkBackground }`, for an app
  whose first screen looks different there (Material's backdrop is not Glass's); each defaults
  to the launch screen's own.

- **`cleartextMedia: true`**: plain-HTTP audio and video, for an app that declares it (media
  only, off by default): `http:` in the page's `media-src` and nowhere else, and a download's
  address and its redirects may be plain `http://`, held to the same rules as `allowedLink`
  (`allowedMediaLink`, the same in each shell). A download that came over plain HTTP, at its
  address or any redirect, is served to the page as audio or video only and without leave to
  read it (no `Access-Control-Allow-Origin`): a media element plays it, `fetch()` can't read it,
  so a page can't use it to read the local network's or loopback's HTTP services. A contract
  case (`simulate.downloaded`: `debug.download` in the Swift and Kotlin shells). The builds
  make plain HTTP possible app-wide underneath: `NSAllowsArbitraryLoads` on iOS and the Mac,
  `usesCleartextTraffic` on Android (the page's policy and the shells' rules keep it to media),
  and App Review asks the reason for the first: say it is a podcast's or a stream's media.

- **A settings choice may say what language its title is in** (`.meta({ lang })`, for a language
  picker's own names): the settings schema accepts it and `settingChoices()` passes it on, for
  the app's settings page to show the title as written, never translated, in an element of that
  language; the iOS Settings bundle shows the title as before.

- **For a shell's author:** `runContract(harness, { only })` runs one case, and a harness's
  `patience` (0 to 1, default 1) scales how long a case waits for what should come: an
  in-process bridge answers at once, so its tests need not wait out a shell's allowance.

- **`native.prices()`**: each of the config's products the store serves, its price in the
  store's own words (StoreKit 2's `displayPrice`, localized, with its currency) and how often a
  subscription renews (`day`, `week`, `month`, `year`; `null` for a one-time product), asked
  afresh each time, for the app to show before it sells (App Review asks a subscription's price
  and period in the app before it is bought). `{}` where there is no store (the web, Tauri,
  Android until Play Billing); a product the store doesn't know is left out, as is a subscription
  renewing at a period with no word (three or six months). Bridge method `products.prices`;
  `PRICE_PERIODS`. A contract case (a harness's `store`: the local test store prices the
  config's products) with teeth.

- **Android App Links**: with `appLinks`, the Kotlin shell's build gives its main activity a
  verified intent filter (`autoVerify`, https, each declared domain, each path and what is below
  it), the activity hands the shell the link that launched the app and each one opened while it
  runs, and the shell holds each to the config with the same `allowedAppLink` rule as the other
  shells: `appLinks.initial()` answers the launch link once, `onAppLink` hears the rest, and
  `can('appLinks')` is true where the build has the filter. `assetLinks(config, fingerprints)`
  (exported) makes the site's `/.well-known/assetlinks.json`: the app's package and each SHA-256
  certificate fingerprint (Play's app signing key for an app from Google Play). A debug-only
  `debug.appLink` in the Kotlin shell, so the app links contract cases run there.

- **`backgroundAudio: 'speech'`**, for a podcast or an audiobook: the system pauses the shell's
  player for a short spoken prompt (Siri, directions) and resumes it after, instead of playing it
  on quieter as it does music. iOS's spoken-audio session mode; on Android speech content, with
  `setWillPauseWhenDucked`, paused on a duck. Any other value of `backgroundAudio` than `true`
  or `'speech'` is a config problem.

- **The shell's own audio player** (`native.media.audio()`, with `backgroundAudio`): an object
  shaped like an audio element (`src`, `currentTime`, `duration`, `paused`, `ended`, `seeking`,
  `readyState`, `playbackRate`, `volume`, `error`, `play()`, `pause()`, `load()` and the events a
  player listens for), played by AVPlayer in the Swift shell (iPhone, iPad, Mac), by MediaPlayer
  in the Kotlin shell (below), and by an `Audio` element on the web and in Tauri, so a player
  written for `<audio>` runs on any of them. Played by the shell, the
  app holds the audio session and stays the system's Now Playing app through a pause (a
  headset's play went to another app while WebKit played it); the system's play and pause act on
  it at once and still reach `onCommand`; the lock screen's position and speed come from the
  player; the volume can be faded. Sources: an address `network` allows (redirects checked
  where it allows less than all of https), the app's own files, a download's `src` (played from
  the file). An iOS page with `backgroundAudio` is throttled, not suspended, in the background,
  so it hears the player there. New bridge methods `playback.*` and event `playback`; `info`
  says `playback: 'native'`; the Tauri shell answers `unavailable` (the page plays). A contract
  case, with teeth.

- **The Kotlin shell's own audio player**: `native.media.audio()` on Android is the platform's
  MediaPlayer (no library), behind the same `playback.*` contract and events as the Swift
  shell's: the app's audio focus (another app taking it pauses the player and tells the page as
  the system's pause; given back after a transient loss it plays on; asked to duck, quieter), a
  partial wake lock and a stream's Wi-Fi lock (the manifest asks for `WAKE_LOCK` with
  `backgroundAudio`), the MediaSession's buttons acting on it at once and still reaching
  `onCommand` (one `Media.press` path, which the harness's `debug.media` goes through too), the
  session's position and speed from the player, and the mediaPlayback service kept while it
  plays: 90 s behind the activity it plays a track through and starts the next, and the
  system's pause pauses it.

- **Downloads in the Kotlin shell** (`downloads`, `unavailable` there before): the same contract
  as the Swift shell's, files in the app's private files (never backed up), every redirect
  checked, byte ranges with the whole size from the Content-Range, a sidecar each, and served to
  the page with byte ranges at an origin of their own, `https://downloads.tosijs.invalid` (a host
  that never resolves, answered by the shell: Android's web view will not fetch from a scheme of
  the app's own), with a policy that runs nothing, unsniffed; the page's policy lists it for
  media, images and fetch beside `tosijs://downloads`.

- **Private files** (`files: 'private'`): the app's own data, never shown to the player, beside
  `files: true`, a folder they can find. On iOS no Files-app keys (the app's Documents, not
  shown); with `cloudFiles`, the files are in the iCloud container's Data folder, outside
  Documents, which iCloud Drive never lists, and the build writes no `NSUbiquitousContainers`,
  so the player's devices share them with nothing shown. On the Mac, the private folder from the
  start, with no Documents prompt. Android, Tauri and the web were private already.
  `files.info()` says so (`visible: false`). Any other value of `files` is a config problem. A
  contract case, with teeth.

- **Files in iCloud Drive** (`cloudFiles`): with `files`, the app's folder is its iCloud
  container's Documents on an iPhone or iPad signed in to iCloud, so the player's devices share
  it with nothing to sign in to, and the Files app shows it under iCloud Drive with the app's
  name. Elsewhere, or signed out, it is the device's folder, and `files.info()` says which
  (`kind: 'icloud'` and `synced`, answered for the first time). The device's files move in the
  first time; a file another device wrote is fetched, and a read waits for it rather than
  answering that it isn't there; reads and writes are coordinated with iCloud, and two devices'
  versions are settled by keeping the current one (an app keeping data there merges what it
  reads, as `files.changed` already invites). The iOS build writes the iCloud container
  entitlements (`iCloud.<app id>`, CloudDocuments) and `NSUbiquitousContainers`, refusing a
  signing profile that lacks them. The container must exist on the developer account first
  (signing cannot make it, unlike Associated Domains): `upload` says so when Xcode refuses
  for want of it. A contract case, with teeth. The Mac keeps its own folder for
  now.

- **Links that open the app** (#4935): `appLinks: { domains, paths }` in the config claims links
  to the app's own site, which open the app where it is installed (Universal Links on iOS) and
  the site where it is not. `native.appLinks.initial()` answers the link that launched the app,
  once, and `native.onAppLink(listener)` hears each one opened while it runs; only a link the
  config claims reaches the page, checked by the API and again by the shell with one plain
  string rule (`allowedAppLink`, exported). The iOS build writes the Associated Domains
  entitlement (`applinks:<domain>`) into device, store and debug Simulator builds, and refuses
  a signing profile that does not grant it; `appSiteAssociation(config, team)` makes the
  apple-app-site-association file for the site's build to serve. The Swift shell takes a link
  from the iOS scene and the Mac's app delegate (a Mac reports `appLinks` only when signed with
  the entitlement, which bin/mac.ts does not write); Kotlin takes them too (Android App Links,
  above); Tauri answers `appLinks.initial` with `{ url: null }`; on the web the
  page's own address is the launch link. New protocol method `appLinks.initial` and event
  `appLink`, a debug-only `debug.appLink` in the Swift shell, and four contract cases, each
  with a teeth test.

- **`debug.cue`** (debug builds, Swift and Kotlin shells): the page prints one line to the
  app's stdout (logcat on Android) and runs on, so a script outside can act at the right moment (an app's store screenshots, staged by
  the page and taken with `simctl io screenshot`).
- **The App Store, for iOS.** `tosijs-native build --target ios --store --team <id>` makes an
  archive for App Store Connect (`native/ios-store/<Name>.xcarchive`), and `tosijs-native upload
  --target ios --team <id>` makes a new one and has Xcode sign it with the team's distribution
  certificate and upload it, in the Apple account Xcode is signed in to, or with an App Store
  Connect API key (`--api-key <file.p8> --api-key-id <id> --api-issuer <id>`, or
  `APP_STORE_CONNECT_API_KEY_PATH`, `_KEY_ID` and `_ISSUER_ID`; only the key's path is passed
  on). `--internal` keeps the build to internal TestFlight testing: App Store Connect will not
  take it to App Review. Each
  store build's number is the moment it was built (UTC), so no upload repeats one.
- `usesNonExemptEncryption` in the config: App Store Connect's export-compliance question,
  answered once instead of for every build.
- **Subscriptions, and purchases an account carries** (#4724). A product can be an
  auto-renewing subscription (`subscription: { group, period }`), owned while it is paid for;
  its lapsing reaches the page as `owned` (StoreKit's subscription status updates).
  `purchase(id, { account })` hands the app's own account for the player (a UUID) to the store
  as `appAccountToken`, and returns `proof`, the store's signed transaction (StoreKit 2's JWS),
  for the app's server to verify. `proofs()` gives one for each product owned, and
  `entitlements.grant(ids)` adds what the app's server says the account holds, so a purchase
  made on one platform is owned on the others. Every shell checks a purchase's account by one
  rule (`products.purchase` refuses one that is not a UUID) and answers the new
  `products.proofs`; the debug test store carries subscription groups. Five contract cases,
  each with a teeth test.

### Changed

- **Android's WebView no longer scales a page's text by the system's font scale.** It did by
  default, enlarging every font but none of the boxes holding them; the Kotlin shell sets
  `textZoom` to 100, and the page sizes its text by `--tosi-text-scale`, as on iOS (Added). An
  app sized in px or rem that relied on the WebView's scaling no longer follows the font size on
  Android until its CSS does: `font-size: calc(16px * var(--tosi-text-scale, 1))` on the root
  covers everything sized in rem or not at all.

- **A native app's page doesn't zoom**: the Swift shell holds the page's viewport at scale 1
  (`maximum-scale=1, user-scalable=no`, over what the page's viewport says) and makes taps never
  double-tap zooms (`touch-action: manipulation`); the Kotlin shell turns zoom off in its
  WebSettings. The system's own Zoom still works, and text size is `--tosi-text-scale`. There is
  no opt-out yet (#5160).

- **Android's manifest names a capability's components only when the capability is declared**
  (#4743): the media and location services, the task's job, the notifications' receiver and the
  App info gear were in every app's manifest, disabled, and Play's review asks about every
  foreground service type a manifest names. They were off unless declared, so nothing an app
  used is gone.

- **Android store builds**: the version code is the version's own number (what 0.5.0 sent for
  every store build) plus the minutes since 2024 began, so it only goes up and is above what
  0.5.0 sent for the same version (Play refuses a code it has had, or a lower one); the `.aab` is
  made only for a build signed with a keystore (one signed with the debug key replaced the
  store-signed bundle).

- **The command refuses a flag it doesn't know**, and a switch given a value, naming the verb's
  flags: a misspelled `upload --internal` was taken as a flag nobody read, and the build went
  out not marked for internal testing. `upload` says "internal TestFlight only: yes" or "no"
  before it sends.

- **iOS: an app with `backgroundAudio` has its page throttled, not suspended, in the
  background** (0.5.0 did this only for `tasks`), so the page hears the shell's player there
  (its end, to start what follows).

- Built with tjs-lang 0.14.5 (from 0.14.1): 0.14.4 fixes five of the findings this project filed
  (TJS-FINDINGS.md 32, 34 to 37): a name never declared is reported, a build-time flag folds
  away, and `tjs check --preload` runs examples whose imports need a DOM; 0.14.5 is a security
  release whose fixes are in tjs-lang's agent VM, which this does not use.
- Every iOS build carries what App Store Connect checks of an upload: the toolchain's keys
  (DTPlatformName and the rest, as Xcode writes them), a privacy manifest for the APIs the
  shell uses that Apple asks a reason for (UserDefaults, file dates), and
  `UIRequiredDeviceCapabilities`.
- An iOS app is built without the location code unless its config declares `location`, and
  without the camera and microphone's unless it declares one of them: App Store Connect reads
  the binary and asks a reason of an app that can make the request, even one that never does.
- A phone build refuses a profile whose App ID prefix is not the team's (as Xcode's team
  wildcard profile can be): a store build is always under the team's prefix, and a phone
  will not install it over an app whose application-identifier differs, so a tester's
  TestFlight install failed and left the old build. `--legacy-prefix` allows it, for an app
  that will never come from a store.

### Fixed

- **iOS: StoreKit slow to say what is owned no longer holds the app up.** The first
  `products.owned` of a launch gives StoreKit a second, then answers with what it said last
  (kept between launches); its own answer follows if it differs, which an app hears through
  `entitlements.onChange`.
  `Transaction.currentEntitlements` has waited minutes on a weak connection, and `createNative`
  asks before an app can draw: an app stayed white until the network came back. A contract case
  (`simulate.slowStore`) with a teeth test.

- **A page has its safe area from its first frame**: iOS's WebKit gave `env(safe-area-inset-*)`
  as 0 for the page's first 0.4 s, and Android's shell told the page its insets only once it had
  loaded, so everything padded by them jumped after the launch screen went. For a page that pads
  by `max(env(safe-area-inset-*), var(--tosi-safe-*))`, as tosijs-native's look does: on iOS,
  one padding by `env()` alone still waits for WebKit's.

- **Android: the status bar's icons follow the page's appearance** once it is up, and when the
  appearance changes with the app open (a dark page had a dark clock).

- **Android 12's splash keeps the app's icon** when the launch screen has no image (it was blanked
  for every app with a launch screen).

- **Mac: a file input opens the system's open panel** (it cancelled at once; #4513's Mac half).
  Not yet seen working by a person.

- **Downloads are no longer kept in the caches**, which iOS (and macOS) empty without a word when
  space runs short: an episode kept for offline could be gone when it was needed. The Swift shell
  keeps them in Application Support, excluded from backup (Apple's place for what people expect
  offline), and moves those already kept there once.
- **An address with no path** (`https://feed.20k.org`) is read as the same address with `/`,
  which is what HTTP sends: `net.text`, downloads, `openExternal` and media artwork used to refuse
  it as not written in full, so such a podcast feed could not be followed. The shells still get
  only addresses written in full.

- **Android:** a file input opened nothing: WebView shows no chooser unless the app supplies
  one. The shell now opens the system's document picker (filtered by the input's types only
  for images, audio and video, whose types Android knows; otherwise every file), and backing
  out of it is the input's `cancel`.
- **iOS:** a file input with no `accept`, or one naming images or video, offered Take Photo,
  which crashes an app that does not declare camera (WebKit bug 236981). Without camera, such
  an input is opened for any file, from Files, where images can still be picked; the photo
  library and Take Photo are offered only to an app that declares `camera`.

## [0.5.0] - 2026-12-04

The first release on npm: one API, one config and one contract suite for making an iOS, iPadOS,
macOS and Android app of a web app (and for the web, where the same API falls back to the
browser). Verified on real devices: two iPhones, a Samsung Galaxy A17 and a Mac, with a real app
(a podcast player) built on it.

### Fixed since 0.5.0-rc.0

0.5.0-rc.0 is affected by every item here: upgrade.

- **Security (iOS, macOS):** downloads were served at the page's own origin with whatever type
  their host sent and no policy, so a hostile host's file could be framed, navigate the app to
  itself and reach the bridge. They are now served from an origin of their own
  (`tosijs://downloads`), never navigable, with a policy that runs nothing, no sniffing, and only
  as audio, video or an image.
- **Security (iOS, macOS, Android):** `net.text` and downloads followed redirects to hosts the
  config's `network` forbids, and only then refused them; each hop is now checked before it is
  followed. Swift's `net.text` read a whole answer before its 25 MB limit and timed out only when
  idle; it now stops at 25 MB as it reads and takes 30 s at most, as Android's now does too.
- **Security (macOS):** every tosijs-native app on a Mac shared one downloads folder; each has its
  own now.
- `tosijs-native build --target android` crashed on an Android SDK without an NDK (Android
  Studio's default), while `doctor` said the machine was ready.
- Saves: a write made while a change from another device was being read back could be lost from
  the synchronous cache.

### Added

- **The API** (`createNative(config, bridge)`, `nativeBridge()`), the same over every shell and
  the web fallback: purchases with entitlements, achievements, saves with a synchronous cache
  and a stated durability, and a pause/resume pair that strictly alternates. On iOS and macOS
  the shell holds the app awake after a pause until the page has saved; elsewhere, save as you
  go.
- **Capabilities, declared in the config or absent**: cloud saves, files (the app's own
  folder), sharing, opening links, keeping the screen awake, local notifications, permissions
  (with `permissions.settings` to open the system's page for one), reviews, one background
  task, background audio (Now Playing, the lock screen, media keys, audio interruptions),
  location (in use, and a route recorded in the background; `off` while the device's location
  is switched off), the app's settings as a schema (shown in the iOS Settings app, behind
  Android's App info gear and the Mac's Settings…), `net.text` (text a page may not read
  itself), and downloads (files fetched to disk and served back with byte ranges).
- **One Content-Security-Policy** made from the config's `network` and served by every shell;
  what a hostile page could abuse (links, file names, download addresses) is checked again
  natively.
- **Events**: `native.on('pause' | 'resume' | 'scrollToTop')`; `scrollToTop` is an iPhone's
  status-bar tap, which the web view cannot deliver to a page that scrolls itself.
- **Shells**: Swift (WKWebView) for iOS, iPadOS and macOS; Kotlin for Android; Tauri for Linux
  and as a comparison on macOS. Each passes the contract suite in its own web view.
- **The contract suite** (`tosijs-native/contract`), with no test-runner dependency so it runs
  inside a shell, and teeth tests proving it fails on broken bridges.
- **The `tosijs-native` command**: `build`, `run` and `doctor` for `--target ios | mac |
  android`, from an app's own `tosijs-native.config.ts`: icons (macOS 26 layered icons and
  Android adaptive ones), orientation, the launch screen and the settings bundle included.
  It refuses to build from a stale copy of a `file:` dependency and says how to link it.
- **Docs**: PLAN.md, CAPABILITIES.md, BUILDING.md, SHELLS.md, and TJS-FINDINGS.md (the JS side
  is written in TJS, tjs-lang's typed JavaScript; this package is part of tjs-lang's tests).

### Not fixed in this release

Decided, with where each is tracked (numbers are this project's task board):

- Not built yet: anything a store takes (App Store and Mac App Store builds, an Android App
  Bundle), Steam, Windows and Linux builds of an app, and Mac builds signed and notarised for
  other people. The command builds for the Simulator, your own devices and your own Mac.
- Android: the shell does not hold the app while the page saves after a pause (#4765); save
  as you go there.

- Android: every app's manifest declares the location service, even an app that does not
  declare location (#4743). Deferred to 0.5.x: harmless at run time, but Google Play may ask
  about it; fix before a Play submission of an app without location. (Fixed in 0.6.0.)
- `<input type=file>` does nothing in the Kotlin shell and cancels at once in the Mac shell
  (#4513). Deferred: use the `files` capability or `share` meanwhile. (Fixed in 0.6.0 on
  Android and the Mac.)
- The Kotlin shell logs a script error at page load (#4730); nothing fails because of it.
- Tauri: `net.text` answers `unavailable` (#4727); the Tauri shell is not one the command builds.
- A looping sound's contract case is flaky on the Mac and Tauri, and skipped on Android
  (#4731, #4570, #4304).

## [0.5.0-rc.0] - 2026-12-04

The release candidate of 0.5.0, published to npm while its pre-release review was dealt with.
Superseded by 0.5.0, which fixes what is listed there.

## [0.1.0] - 2026-11

Demo binaries only, not published to npm: hello world in the Tauri and Swift shells, signed
and notarised for the Mac, and an arm64 `.deb` for Linux (`release/0.1.0/`).
