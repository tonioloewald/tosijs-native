# tosi-nav-stack and covers

  `<tosi-nav-stack>`: pages pushed on top of one another, as iOS's navigation controller and
  Android's navigation host do. Only the top page is shown; the ones below keep their place.

  `push(page)` adds a page, `pop()` takes the top one off, `popToRoot()` all but the first.
  The motion is the look's (./nav-style.ts):

  - iOS: the page slides in from the right edge over the one below, which drifts left and
    dims; a drag from the left edge takes it off again, following the finger.
  - Material: the pages pass each other with a short slide and a fade (the shared X axis).
  - plain, or when the player asks for reduced motion: a fade.

  Every push is a history entry, so "back" means one thing everywhere: Android's back button
  and gesture (the shell goes back in the page's history before it leaves the app), a
  browser's back, the edge swipe and the page's own back button all go back in history, and
  the stack pops when history says so. With several stacks (a tab bar) the shown one owns the
  history: `syncHistory()` brings history to it when another is shown.

  Push from a tap's handler (or soon after one). Chromium skips, for Back, history entries a
  page made without a tap (its history intervention, against pages that trap Back), so on
  Android a page pushed by a timer alone would be passed over by Back.

  Columns. `columns` (1 unless set) is the most pages the stack shows side by side, as
  iPadOS's split view, the Mac's sidebar and Material's list-detail layout do, and it shows as
  many as fit: each column but the last is `column-width` wide (0, the default, is the look's:
  320px on iOS, 360 on Material) and the last needs `detail-width` (400). So a phone held
  upright shows one page at a time, pushed, and the same app turned sideways, on an iPad or in
  a wide Mac window keeps its list beside what was chosen from it. The stack is the same in
  every layout: page 0 in the first column, page 1 in the second, and the last column shows
  the top of the rest, with a back button once it holds more than one. Rotating or resizing
  lays out the same pages again, and history and Back are as with one column.

  `push(page, { from })` says what opened the page: the tap's target (`event.target`: tosijs
  hands every handler events from the body, so `currentTarget` is not the row), or the row. A push from a page
  that is not the top (a list beside its detail) replaces what was beyond that page instead
  of piling on, and while the page shows beside it the row is marked `aria-current` (the list
  draws it as chosen). `shownColumns` is how many show now, and the stack sends `columns` when
  that changes; `empty` is the panel where no page is yet, for the app to put a word in.

  Going back, the page a pop returns to is sent `uncover` (its `detail` the page leaving)
  before it shows: as the pop starts, or as an edge swipe starts to show it. A list can bring
  back into view the row the leaving page was about, as iOS's lists do.

  Covers. What shows over everything rather than in a stack (a code shown to a customer, a
  sheet, a lightbox) is a step in history as a page is: `openCover(element, { onClose })` adds
  it to the page (unless it is there already) and an entry to history; Back, Android's back or
  `closeCover(element)` (the top cover when none is named) goes back past that entry, and the
  cover closes as history gets there: it is taken out again and `onClose` is called. A cover
  opened over another closes before it. Pushing a page, popping one, or showing another tab
  closes every cover first. A reload on a cover's entry, or Forward to one already closed, goes
  back past it. How it looks is the app's (position: fixed, inset: 0, a z-index over the tab
  bar).
