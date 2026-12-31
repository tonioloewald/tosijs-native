# Playback

`native.media.audio()` is the app's one audio player: an object shaped like an `<audio>`
element (the part of `HTMLMediaElement` a player uses), played by the shell where the shell
has a player of its own (AVPlayer on Apple platforms, MediaPlayer on Android), and an `Audio`
element everywhere else (the web, Tauri). A player written for an
`<audio>` element works on it unchanged.

```typescript
const audio = native.media.audio()
audio.src = episode.url // an address the config's network allows, or a download's src
audio.currentTime = 754
audio.playbackRate = 1.5
await audio.play()
audio.addEventListener('timeupdate', () => draw(audio.currentTime, audio.duration))
audio.addEventListener('ended', next)
```

**Why the shell plays it.** On iOS, audio a page plays is played by WebKit in a process of
its own, which holds the audio session, not the app. Once a page's audio is paused and the
page suspended, iOS no longer takes the app for the one to resume: a headset's play button
resumed another app that had played before (board #4976). Played by the shell, the app
holds the audio session and stays the system's Now Playing app through a pause, and the
system's play and pause act at once, with the page asleep or not.

What it has: `src` (and `currentSrc`), `currentTime` (setting it seeks), `duration` (`NaN`
until known), `paused`, `ended`, `seeking`, `readyState` (0 to 4), `playbackRate`,
`defaultPlaybackRate`, `volume`, `error` (`{ code, message }`: 2 the network, 3 decoding, 4
the source), `preload` (taken and ignored), `play()` (a promise that resolves when it plays,
and is refused with `AbortError` if paused or given another source first, or the error's name
when it cannot play), `pause()`, `load()`, and `addEventListener` / `removeEventListener` for
`loadstart`, `emptied`, `durationchange`, `loadedmetadata`, `loadeddata`, `canplay`,
`canplaythrough`, `play`, `playing`, `waiting`, `pause`, `seeking`, `seeked`, `timeupdate`
(four times a second while playing), `ratechange`, `volumechange`, `ended` and `error`.
`audio.native` says which it is.

A source is an address the config's `network` allows (plain `http://` too with
`cleartextMedia`), or the `src` of a download the shell kept (`native.downloads`), which the
shell plays from the file. A `blob:` address is the page's own storage, which a shell's
player cannot reach: keep audio for offline with `downloads`.

With the shell's player, the system's play and pause (a headset, the lock screen) act on it
at once, and still reach `native.media.onCommand`, so the page keeps its own account. Seeking,
skipping, next and previous are the page's to decide, as before: they reach `onCommand` only.
What plays is still described with `native.media.update` (the title, artwork, skip buttons);
the shell tells the system the position and speed itself.

**A page loaded again while the shell plays on.** iOS ends a web view's page when it needs the
memory, most often while the app is behind another, and the shell loads it again; the shell's
player plays on through it. The page then starts beside audio already playing, and a player that
gives `audio` the source it remembers stops what plays and starts that again (from where it last
saved its place). `native.media.held()` says what the shell's player held when the page started
(`{ src, position, duration, paused, pausedAt, pausedBy }`, or null): ask it before giving a source, and take
up what plays. Until a source is given, `audio` is that player (its `src`, `currentTime`, `paused`).

```typescript
const held = await native.media.held()
const playing = held && episodes.find((e) => e.url == held.src)
if (playing) {
  showPlaying(playing, held.position, !held.paused) // no src given: it plays on
  if (held.pausedAt != null) savePlace(playing, held.position, held.pausedAt)
} else audio.src = remembered.url
```

A paused player's place is saved nowhere: it may have played on for an hour after the last page's last
save. `pausedAt` is when it stopped (ms), so that a place another device has saved since is later than
it. Save it before taking in anything another device saved. It is `null` while the player plays, whose
place the page saves as it goes, and where nothing has played since the source was given: then the
player is where the page put it, which is nothing new. Saved as of now, that place would win over a
later one from another device.

**Why it paused.** A listener whose episode stops by itself can't tell an earphone that slipped from
an app that took the audio, and nor can a page that hears only `pause`. With the shell's player,
`audio.pausedBy` says what stopped it, null while it plays:

- `page`: this page's `pause()`.
- `command`: one of the system's buttons: a headset, the lock screen, a car.
- `interruption`: another app, or a call, took the audio.
- `route`: the headphones went: unplugged, or out of reach. (On Android `onCommand` hears a `pause` then, too.)
- `end` and `error`, as their events say.
- `system`: it stopped by itself, and the system did not say why.

A pause made just after the headphones went, or while another app has the audio, is told as that, the
page's own answer to it too. `audio.interrupted` is true from when another takes the audio until it is
heard to give it back, which the system does not always say, or until the player plays again. The system
may explain a pause a moment after it happened: the event `pausedby` (all in small letters, as an audio
element's are) fires when what is known of one changes after its `pause`. `audio.pausedNote` is what the
system said, in its own words, or null: put it in a log, and decide nothing by it. For an error it is the
code alone: `audio.error`'s message can hold a private feed's address. An `Audio` element has none of
these (`audio.native` is not true).

```typescript
const note = () => log(audio.pausedBy, audio.pausedNote, audio.interrupted)
audio.addEventListener('pause', note)
audio.addEventListener('pausedby', note)
audio.addEventListener('error', note) // an error stops it with no `pause`, as an audio element's does
```

A hidden page that plays nothing itself may have its timers held back (Android's WebView ran a
one-second interval in a burst every half minute or so behind the activity), while what the
shell's player reports reaches it at once: keep a player's account on its events (`timeupdate`,
`ended`), not on timers of its own.
