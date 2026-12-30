# settingsPage()

  settingsPage(): the app's settings page, drawn from the same schema the system's settings
  page is made from (the iOS Settings app's, src/settings.tjs), so the two always agree. An
  app shows it where the platform has no settings page of its own (Android's App info gear,
  the Mac's Settings…, the web: native.settings.onShow says when the system asks), and
  wherever else it likes.

  Each setting is a row for its kind: a switch; a choice, which opens a page of its choices;
  a slider; a text field; a value, for a readOnly setting. A titled group is a heading over
  its own rows, with its description under them. Each row is bound to its own setting: a change,
  made here, by the app itself or elsewhere (the iOS Settings app, another window), shows in that
  row and no other. It belongs in the document, not in a shadow root of your own, where
  its rows would follow nothing (tosijs binds what is in the document).

  Each group is a block in `page.blocks`, where an app adds its own (its cards, a group of its
  own), drawn as the groups are: flat on the backdrop, the same corners and margins (the owner,
  2026-12-08: cards that were outlined and shadowed beside flat groups). One column of them,
  centred; two, side by side, where the page is 900px wide or more (an iPad held sideways),
  where one column of settings across the whole width looked absurd.
