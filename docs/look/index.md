# The look (tosijs-native/look)

  How an app looks: native on each platform. For an app built with tosijs and tosijs-ui,
  `startApp` (or `applyLook`, for an app that builds its own frame) gives it the look of the
  shell it runs in, chosen from the
  API's `target` (never from the user agent): Material on Android, Glass on iOS and macOS, and
  a plain look on the web and elsewhere.

  A look is CSS variables, light and dark: the tosi-* chain that tosijs-ui's own components
  read, so a notification or a dialog matches the app, and the app's own (--app-*) for its
  bar, cards, buttons and fields. An app passes its accent (its icon's background, say), and
  the look derives the rest from it.

  The tosi-* palette is tosijs-ui's own preset for the look (tosijs-ui/theme-presets, 1.20.3:
  Glass on Apple, Material on Android, none for the plain look), applied in light, dark and high
  contrast, so its components (notifications, dialogs, menus, fields) match in every mode. What
  this look chooses differently is written into the preset's modes: a backdrop tinted by the
  app's accent, a solid page colour (a pushed page must not show the one under it), and what the
  native controls read (bars, tabs, separators, pressed rows), which no preset has.
