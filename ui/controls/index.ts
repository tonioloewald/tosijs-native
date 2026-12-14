/*#
# Native controls (tosijs-native/controls)

The platforms' standard controls where tosijs-ui has none, written as tosijs-ui components: a
page with its top bar (`tosiPage`), a stack of pages pushed and popped as each platform does it,
kept in history so a browser's Back and Android's Back pop it (`tosiNavStack`), covers shown over
everything as a step in history (`openCover`), a bottom tab bar (`tosiTabBar`), list rows for
tosijs's virtual lists (`tosiList`, `row`), and the settings page drawn from the app's settings
schema (`settingsPage`). Each follows the platform its look is drawn for (`navStyle`, from
`tosijs-native/look`).

```typescript
import { applyLook } from 'tosijs-native/look'
import { tosiTabBar, tosiNavStack, tosiPage, row } from 'tosijs-native/controls'

applyLook(native.target, '#5b3fa0')
const shows = tosiNavStack({ name: 'shows', label: 'Shows', icon: 'list' }, tosiPage({ heading: 'Shows' }))
document.body.append(tosiTabBar(shows))
```

tosijs, tosijs-ui and this package's API are the app's own (peer dependencies): the controls
import them, never a copy of their own.

They are offered to tosijs-ui (tosijs-ui #4684). If it adopts them, `tosijs-native/controls`
stays the import path and becomes a re-export of tosijs-ui's, never a second copy, until a later
minor version drops it; `settingsPage` stays here, since it is drawn from this package's
settings schema.
*/
export { navStyle, type NavStyle } from './nav-style'
export { TosiPage, tosiPage, scrollPagesToTop } from './page'
export {
  TosiNavStack,
  tosiNavStack,
  syncHistory,
  openCover,
  closeCover,
} from './nav-stack'
export { TosiTabBar, tosiTabBar } from './tab-bar'
export { TosiList, tosiList, row, rowHeight } from './list'
export { settingsPage } from './settings'
