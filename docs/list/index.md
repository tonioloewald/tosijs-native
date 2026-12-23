# tosi-list and row()

  `<tosi-list>` and its rows: lists in the platform's style, for tosijs list bindings, which
  virtualize them (only the rows on screen exist, so 10,000 rows cost what 15 do).

  Rows are of one height at the ordinary text sizes, and grow with their words at the accessibility
  ones. `rowHeight()` gives it, which is what lets a binding virtualize,
  for the look and for rows with a subtitle or without, grown with the system's text size
  (tosijs-native's --tosi-text-scale). In a page (./page.ts) the list scrolls with the page, and
  the text size can change while it is up, so bind it with `virtual: { height: rowHeight(),
  minHeight: rowHeight(false, 1), scrollContainer: 'window' }` (tosijs measures the rows).

  - iOS: rows of 44px (60 with a subtitle), separators inset to the text, a chevron on rows
    that open a page, icons on coloured tiles. `inset` makes a rounded group on the backdrop,
    as Settings has.
  - Material: rows of 56px (72 with a subtitle), no separators, a plain icon, no chevron;
    `inset` makes a rounded group, as Android 16's settings have.

  `row()` makes one: a button when it does something, otherwise a div.

  Swipe actions (`swipe`): the row slides aside under the finger to show actions under it, as
  in iOS's lists and Android's. `leading` actions lie under the start edge (a swipe towards the
  end shows them: the kind thing, as marking played), `trailing` under the end (a swipe towards
  the start: the drastic thing, as unfollowing). A tap on an action runs it; a swipe past half
  the row runs that side's first action at once, unless it says `full: false` (for what is hard
  to undo). A vertical drag still scrolls; a tap elsewhere, or a scroll, closes an open row.
  An action is given the row's bound list item (getListItem) and the row, and `swipe` may be a
  function of them, asked as a swipe starts (so its labels can say the item's state). The
  gesture is the row's own pointer handlers, which tosijs delegates like its onClick, so a
  bound list's rows (clones of one) all have it; a row in a plain list closes over its item.

  A swipe is a touch gesture, which VoiceOver and TalkBack keep for themselves, and a keyboard
  cannot make: so a row with swipe actions also has an Actions button, which offers them as a
  menu (tosijs-ui's). Screen readers find it after the row; it shows when the keyboard reaches
  it, and is otherwise out of sight. A button cannot hold another, so such a row is a div
  holding the row's own button (`.tosi-row-main`) and the Actions button (`.tosi-row-more`).
  The row is still the `.tosi-row`, which is styled, bound and pushed from: find it from a
  click's target with `closest('.tosi-row')`, not `closest('button')`.
