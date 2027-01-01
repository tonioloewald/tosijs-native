# What can be played, by name

An app that plays audio can be asked for something without being looked at: by voice (Siri), or
from the car's screen (CarPlay). The page says what it has, and answers when something is asked
for; the shell does the rest. On iPhone only so far: Android Auto isn't built, and there
`native.can('library')` is false and nothing asks.

```typescript
await native.library.set({
  tabs: [
    { id: 'queue', title: 'Up next', icon: 'queue', empty: 'Nothing up next', items: [{ id: 'ep:42', title: 'Episode 42', subtitle: 'A Show' }] },
    { id: 'shows', title: 'Shows', icon: 'shows', items: [{ id: 'show:7', title: 'A Show', artwork }] },
  ],
  // What can be asked for by name, the likeliest first: more than the car's screen lists.
  names: [{ id: 'show:7', title: 'A Show' }],
})

native.library.onAsk(async ({ id, name, latest, from }) => {
  if (id != null) return play(id)          // picked in the car, or a name that matched
  if (latest) return play(newest())        // "play the latest podcast"
  if (name == null) return resume()        // "play <the app>": carry on
  return playSearch(name)                  // asked for by a name that matched nothing here
}, {
  // What asking for it would play, without playing it: what Siri then says it is playing.
  look: async (ask) => {
    const episode = await wouldPlay(ask)
    return episode && { id: episode.id, title: episode.title, subtitle: episode.show }
  },
})
```

A tab with no `items` shows its `empty`, in a few words ("Nothing up next"); without one the car's
screen is blank under the tabs. Until the first `library.set` the car shows the app's name and a
spinner (iOS 18.4 and later), so give the library once you have read it, not before. With nothing
to list, signed out say, give one tab whose `empty` says what to do ("Sign in on your iPhone"): with
no tabs at all the car shows the app's name.

Give a `look` and Siri names what it plays ("The Santa Suit, by Planet Money") and says when the app
has no such thing; without one it repeats the words it heard, or the app's own name. It is asked
first and has eight seconds; what it answers is spoken aloud, on a locked phone too, so leave it
out if titles are private; what it finds comes to the handler by its `id`, with no `name`.

`onAsk`'s handler starts the audio and resolves `true` once it has, or `false` when there is
nothing to play. Siri waits 9 seconds and a car 20, and an answer after that counts as a failure;
whichever way it fails, Siri says only that something went wrong. A phone in a pocket may have
started the app just for this: its page is then the whole app with no window (`native.headless` is
false, `document.visibilityState` is `hidden`), and opening the phone shows that same page.

A name marked `untaught: true` is matched like any other and left out of what Siri is taught to
hear: for one that isn't to be handed over beforehand, such as a private feed's. Asked for, it is
like any other: what your `look` answers is given to Siri, which says it aloud, so leave the `title`
out there if it is private.

Matching a spoken name is done here, once, the same on every shell (`matchName`): whole titles
before parts, ignoring case, accents, punctuation and a leading "the", and the page's own order
between equals.

A title as it is compared: lower case, no accents, words of letters and digits with one space
between them, no leading article, and no more than its first 200 characters.

The id of the entry a spoken name means, or `null`. The best match wins, and the first given
between equals, so the page puts the likeliest first.

What is wrong with a library, as the page gives it: a sentence each, none when it is fine.
`artwork` answers whether an image may be fetched (the config’s network).

A checked library as the shell is given it: only the fields it has, no more tabs, rows or names
than a car or Siri takes, and each picture as the address that was checked (`checked`).
