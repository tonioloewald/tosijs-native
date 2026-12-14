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
