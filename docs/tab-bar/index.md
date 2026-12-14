# tosi-tab-bar

  `<tosi-tab-bar>`: the bottom bar of a tabbed app (iOS's tab bar, Material's navigation bar)
  over the tabs themselves.

  Each child is a tab: give it `name`, `label` and `icon` (a tosijs-ui icon name). Usually it
  is a nav stack (./nav-stack.ts), so each tab keeps its own pages, as on both platforms.
  `value` is the shown tab's name; changing it sends `change`. Tapping the shown tab again
  goes back to its first page, and on the first page scrolls it to the top.

  A child with the `action` attribute is not a tab but a button in the bar (its `label` and
  `icon` too): tapping it sends `action` to that child, and nothing is shown or chosen. For an
  app-wide action that belongs beside the tabs (getting episodes ready before going offline,
  say); it is never a page. The child's `disabled` attribute disables its button (dimmed), and
  follows changes.

  The bar is the look's (./nav-style.ts): on iOS a floating capsule of frosted glass, the
  shown tab in the accent; on Material a full-width bar whose shown tab has a pill behind
  its icon. The tabs' pages scroll under it: the bar sets --tosi-page-bottom-inset for them.
  Each button is at most 120px wide (they share a narrower bar evenly), so on a wide screen
  (an iPad, a phone on its side) the buttons stay together in the middle: the iOS capsule
  is only as wide as its buttons, and Material's bar keeps its full width with them centred.
