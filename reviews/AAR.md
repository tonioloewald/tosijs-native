# After-action reports

One short entry per release: what happened, facts only. The quarterly pass reads them for patterns
(tosijs-coding-practices, releasing.md step 10).

## 0.7.0 (2026-12-14)

- **What shipped:** the look, the native controls (with covers) and the build helpers as public
  entry points (`tosijs-native/look`, `/controls`, `/build`), so our apps stop importing this
  repo's files by path; the nav stack's history rebuilt (moves one at a time, pops at once);
  Google Play upload to testing tracks.
- **Review:** pre-minor, full depth, 18 agents: GO_WITH_FOLLOWUPS, no blockers, four verified majors,
  all fixed before the tag (each cleared by a test that fails with the fix reverted). The cover
  desync was the fourth bug in a week in the nav stack's history, and the first one found by a model
  test rather than a consumer.
- **What slipped:**
  - A `git commit -am` swept the regenerated site in `docs/` (served by Pages) into a test fix;
    unapproved and documenting an unreleased API, it was live about three minutes before it was
    reverted (1331399). Stage paths explicitly here.
  - The publish dry run caught a test that passed locally only because an example's old web build
    was on disk; the command checked flags after loading the app (#5365, fixed before the tag).
  - A check added to the catalog used `closeCover` without importing it; nothing typechecks the
    examples (#5372).
  - The 60-minute approval window passed; the verify-only run covered it after approval.
- **Adoption:** the podcast app moved to `^0.7.0` the same day (package imports, its own device
  picker replaced by `emulatorTarget()`, a test against backhand dependencies); Viivat and
  manta-recon have cards (#5337, #5338).

## 0.13.0 (2026-12-30)

- **What shipped:** the settings page's rows each bound to their own setting, Glass's contrast from the
  accent, `untaught` names, and the Simulator's helpers in `tosijs-native/build`.
- **Review:** pre-minor, full depth, 16 agents: BLOCK on one line, one major in the same file, both new in
  this release and both in the rewritten settings page. The re-review found a third of the same kind (another
  page made took a dragged slider back). All three fixed, each with a case in `settings.model.ts` that fails
  without its fix. The rewrite's own test had none of the three: it never changed a setting from the app, never
  left the window, and never made a second page on show.
- **What slipped:** `untaught` doesn't let the app that asked for it drop its matcher (#5846): it was built from
  the request, and not tried in that app first.
- **Adoption:** both apps the same day. Their scripts lost 230 lines for the new helpers; one app's own
  purchase check ran on the packed tarball before the tag, and was the first real use of `cues()` and
  `testStore`.

## 0.13.1 (2026-12-30)

- **What shipped:** `native.settings.onChange(listener, { own: true })`, and `settingsPage()` using it, the same
  evening as 0.13.0.
- **Why so soon:** the review of the first app to move to 0.13.0 found that its settings page still showed an old
  value. 0.13.0's blocker had been the same fault seen from one side (a page made again), and was fixed there
  and not at its cause: nothing told the page what the app itself sets.
- **Review:** always-on, 6 agents: GO, 5 minors and 2 nits; all but one nit fixed before the tag.
- **What slipped:** the Android contract's first launch ended with no report, once, on a freshly started
  emulator (#4256), and passed when run again.

## 0.14.0 (2026-12-31)

- **What shipped:** `native.net.text` says when a feed has not changed, `pausedAt` in `media.held()` and
  `playback.state`, and a player that is made again when the system's media service starts again.
- **Review:** pre-minor, full depth: GO_WITH_FOLLOWUPS, one major, in the docs' example for `pausedAt` (it could
  save an older place over a newer one). The re-review of the fixes was a BLOCK: Android's new `remake()` read the
  place from the player that had just died. Every test and contract had remade a healthy player; killing the real
  media server showed it at once. `bin/crash-android.ts` does that now.
- **What slipped:** a config changed between two Android builds of the same version and number did not reach the
  second one's manifest ([#6198](https://virta.tosijs.net/?6198)), since 0.5.0. The re-review met it by accident.

## 0.15.0 (2026-12-31)

- **What shipped:** the shell's player says why it paused, pauses on Android when the headphones go, and a changed
  config reaches the next Android build.
- **Review:** pre-minor, 13 agents: GO_WITH_FOLLOWUPS, no blockers, one verified major, fixed before the tag:
  headphones that went during a call were not noticed, and the player played on aloud after it. It was new in this
  release, in the fix for the same fault outside a call: the listener was tied to "is playing" and not to "will
  play". Three checks fail without the fix, one of them a real call on the emulator.
- **What slipped:** the first dry run failed on GitHub's machine: a new teeth test ran a case that plays half a
  second out, with hardly more than half a second of patience. It passed on the Mac and in a Linux container, busy
  or not; measuring at which patience it starts to fail (between 0.09 and 0.095, run at 0.1) found it.
- **Not checked by anyone:** a real AirPod, a real call on a phone, and iOS's headphones during a call
  ([#6254](https://virta.tosijs.net/?6254), [#6256](https://virta.tosijs.net/?6256)).

## 0.16.0 (2027-01-01)

- **What shipped:** the launch screen is the app's icon and name by default; a car's first screen and its empty tabs
  are no longer blank (#6293, a tester's report the same day).
- **Review:** pre-minor, full depth, 12 agents: GO_WITH_FOLLOWUPS, no blockers, two verified majors, both fixed before
  the tag. The first was ours to have seen: the hand-over from Android's splash had been filmed with one app, whose
  colours hid the jump that the defaults made. The second was a changelog that did not say every app now has a cover.
- **What slipped:**
  - Filmed with one app's config and called seamless on the card; the default config was never looked at. A change to
    a default is looked at with the default.
  - An iOS contract run took a Simulator another session was using, and failed there (#6295).
  - The empty tab was found only because the Simulator's app had no library: nobody had looked at a car with nothing in it.
- **Adoption:** one app moved to `^0.16.0` the same day; manta-recon has a card (#6299).

## 0.17.0 (2027-01-01)

- **What shipped:** an app's `languages`, a permission's reason in each, and `takePhoto`; the iPhone's file inputs
  and the camera guard, each closed where it had been open since 0.5.0 and 0.6.0.
- **Review:** always-on, full depth, 9 agents: one major, in code older than the release, that two lenses found
  apart. A second reader, over the fixes before they were committed, said no to two of them: a clean-looking
  `accept` that WebKit drops, and `null`, which it takes for yes. The first test had passed both, because its copy
  of WebKit's rule was simpler than WebKit's. Nobody read the second round of fixes: that reader's own
  harness, run on the final file, is its evidence.
- **What slipped:**
  - The rule listed what was dangerous. Two releases had added to the list; none had asked what WebKit does with
    what isn't on it. A guard lists what is safe.
  - The guard on `navigator.mediaDevices` was lost in 6 launches of 15, and every run had been green: a refusal
    by the system looked like a refusal by the guard. A check names whose answer it wants.
  - The Mac's file types are not the iPhone's (.rar, .eml, .woff). Found only by asking the Simulator.
  - `format:check` had been failing on generated files, so nobody read it. It reads only ours now.
- **Not seen:** the iPhone's own menu for these inputs, which needs a real camera.

## 0.17.1 (2027-01-02)

- **What shipped:** an element's full screen no longer ends an iPhone app (#6379), and what is typed in a field no
  longer looks like its hint (the owner, on a device checklist).
- **Review:** always-on, fast depth, 9 agents: no blocker, one verified major, which was the release's own headline
  not fixed in one of its own controls (a setting's text field), and one check red on Android. Both fixed before the
  tag, with most of its unverified minors. Those last fixes had every test and contract, and no second reader until
  after the tag.
- **What slipped:**
  - A colour was fixed where the owner saw it, and not looked for in the other places that set it. A grep for the
    variable would have found the settings field before the review did.
  - The new full-screen check was written on an iPhone and failed on Android and Linux, each for its own reason. A
    shell check runs on every shell before it is committed.
  - The first fix for the hint worked it out against the page's backdrop and not the field it sits in, which made it
    nearly as dark as what is typed. Measured on real pages, it showed at once.
- **Found on the way:** a page iOS has let go kept its store, which could write old saves over new ones (#6403, older
  than this release). Fixed for 0.17.2.

## 0.17.2 (2027-01-02)

- **What shipped:** a placeholder is pale and slanted, as the owner chose from five drawn side by side; a page iOS has
  let go takes its store with it (#6403); a background run asks for the next one (#6405).
- **Review:** always-on, fast depth, 9 agents: no blocker, one verified major, found by three lenses: `tasks.cancel()`
  from a background run did nothing, which this release's own fix had made matter. Fixed before the tag with a step
  that fails without it, and most of the minors with it. Those fixes had no second reader until after the tag.
- **What slipped:**
  - 0.17.1's hint passed every measurement (4.5:1, and far from the text's colour) and failed the owner's eye at
    once. What a person must tell apart at a glance is shown to them before it is released, several ways at once.
  - A check asked the browser for a placeholder's computed style. WebKit answers with the field's own, so it failed
    where the page was right. It reads the rule now.
  - `tasks-ios` left its example switched off when a run of it failed, and the example's own check failed on that in
    the full run. It cleans up however it ends.
  - The release doctor warned that a refusal had no Breaking marker after the attestation was made, so it was made
    twice. Run the doctor before attesting as well as after.
- **Found on the way:** a run that has ended could still write old saves while a call of its page waited (#6432).
  Fixed on main, for the next version.
