// A catalog of the native controls (tosijs-native/controls), written as an app using
// tosijs-native would be: a tab bar over four stacks of pages, in the look of the shell it
// runs in. Lists push pages, and one list has 10,000 rows, virtualized by tosijs. Its
// settings are declared in its config: the Settings tab draws them, and on iOS so does the
// Settings app.
import { createNative, nativeBridge } from 'tosijs-native'
import { bind, elements, getListItem, tosi } from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import { postNotification } from 'tosijs-ui/notifications'
import { tosiSegmented } from 'tosijs-ui/segmented'
import config from '../tosijs-native.config'
import { applyLook, card } from 'tosijs-native/look'
import {
  row,
  rowHeight,
  scrollPagesToTop,
  settingsPage,
  tosiList,
  tosiNavStack,
  tosiPage,
  tosiTabBar,
} from 'tosijs-native/controls'
import { checkShell } from './check'

const bridge = nativeBridge({ capabilities: config.capabilities })
const native = await createNative(config, bridge)
// A tap on an iPhone's status bar: the page in front goes back to its top.
native.on('scrollToTop', () => scrollPagesToTop())
const look = applyLook(native.target, config.icon.background)
document.body.classList.add('fills')

const { div, p, h2, button, input, select, option, label, progress } = elements

const { catalogExample: app } = tosi({
  catalogExample: {
    rows: Array.from({ length: 10000 }, (_, index) => ({
      id: index + 1,
      title: `Row ${(index + 1).toLocaleString()}`,
      detail: `${
        ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Violet'][index % 6]
      }, number ${index + 1}`,
    })),
    appearance: 'Automatic',
    volume: 70,
  },
})

const say = (message: string) =>
  postNotification({ message, type: 'info', duration: 2 })

// --- Lists: a stack of pages pushed from lists ----------------------------------------

// Up to three columns, as Mail and Music have on an iPad: the lists, a list, and what was
// chosen in it. A phone held upright shows one at a time; sideways, two.
const lists = tosiNavStack({
  name: 'lists',
  label: 'Lists',
  icon: 'list',
  columns: 3,
})
lists.empty.append(p('Choose a list, then something in it.'))

// A page for one row, from which the next row can be opened: as deep as the player likes.
const rowPage = (id: number) =>
  tosiPage(
    { heading: `Row ${id.toLocaleString()}` },
    div(
      { class: 'page-body' },
      card(
        null,
        p(`This is row ${id.toLocaleString()} of 10,000.`),
        p(
          { class: 'muted' },
          'Go back with the button in the bar, a swipe from the left edge on iOS, or the back gesture on Android.'
        ),
        div(
          { class: 'row' },
          button(
            {
              class: 'filled',
              disabled: id >= 10000,
              onClick: (event: Event) =>
                lists.push(rowPage(id + 1), {
                  from: event.target as Element,
                }),
            },
            icons.chevronRight(),
            `Open row ${(id + 1).toLocaleString()}`
          ),
          button(
            { class: 'text', onClick: () => lists.popToRoot() },
            'Back to the start'
          )
        )
      )
    )
  )

const rowsPage = () =>
  tosiPage(
    { heading: '10,000 Rows' },
    tosiList(
      ...app.rows.tosi.listBinding(
        (_, item) =>
          row({
            title: item.title,
            subtitle: item.detail,
            opens: true,
            onClick: (event) =>
              lists.push(rowPage(getListItem(event.target as Element).id), {
                from: event.target as Element,
              }),
          }),
        {
          idPath: 'id',
          virtual: {
            height: rowHeight(true),
            minHeight: rowHeight(true, 1),
            scrollContainer: 'window',
          },
        }
      )
    )
  )

const APPEARANCES = ['Automatic', 'Light', 'Dark']
const appearancePage = () =>
  tosiPage(
    { heading: 'Appearance' },
    tosiList(
      { inset: true, style: { marginTop: '16px' } },
      ...APPEARANCES.map((name) =>
        row({
          title: name,
          value: name === app.appearance.value ? icons.check() : '',
          onClick: () => {
            app.appearance.value = name
            lists.pop()
          },
        })
      )
    )
  )

const heading = (text: string) => p({ class: 'tosi-list-heading' }, text)

// Grouped rows with values, as a settings page looks (the real one is the Settings tab).
const groupedPage = () =>
  tosiPage(
    { heading: 'Grouped' },
    heading('Display'),
    tosiList(
      { inset: true },
      row({
        icon: icons.sun(),
        tile: '#007aff',
        title: 'Appearance',
        value: app.appearance,
        opens: true,
        onClick: (event) =>
          lists.push(appearancePage(), {
            from: event.target as Element,
          }),
      }),
      row({
        icon: icons.type(),
        tile: '#5856d6',
        title: 'Text size',
        value: 'Default',
      })
    ),
    heading('Sound'),
    tosiList(
      { inset: true },
      row({
        icon: icons.volume2(),
        tile: '#ff2d55',
        title: 'Volume',
        // (A .tosi.as() is not drawn as a child: the value is bound instead.)
        value: bind(elements.span(), app.volume, {
          toDOM: (element: Element, volume: number) =>
            (element.textContent = `${volume}%`),
        }),
      }),
      row({
        icon: icons.bell(),
        tile: '#ff9500',
        title: 'Ringtone',
        value: 'Radar',
      })
    ),
    heading('Account'),
    tosiList(
      { inset: true },
      row({
        icon: icons.user(),
        tile: '#34c759',
        title: 'Name',
        value: 'Ada Lovelace',
      })
    )
  )

const deepPage = (level: number): HTMLElement =>
  tosiPage(
    { heading: `Level ${level}` },
    tosiList(
      { inset: true, style: { marginTop: '16px' } },
      row({
        icon: icons.layers(),
        tile: '#ff9500',
        title: `Go to level ${level + 1}`,
        opens: true,
        onClick: (event) =>
          lists.push(deepPage(level + 1), {
            from: event.target as Element,
          }),
      }),
      row({
        icon: icons.home(),
        tile: '#8e8e93',
        title: 'Back to the start',
        onClick: () => lists.popToRoot(),
      })
    )
  )

lists.append(
  tosiPage(
    { heading: 'Lists', large: true },
    tosiList(
      { inset: true, style: { marginTop: '8px' } },
      row({
        icon: icons.list(),
        tile: '#007aff',
        title: '10,000 rows',
        subtitle: 'Only the rows on screen exist',
        opens: true,
        onClick: (event) =>
          lists.push(rowsPage(), { from: event.target as Element }),
      }),
      row({
        icon: icons.settings(),
        tile: '#8e8e93',
        title: 'Grouped rows',
        subtitle: 'With values, as a settings page has',
        opens: true,
        onClick: (event) =>
          lists.push(groupedPage(), { from: event.target as Element }),
      }),
      row({
        icon: icons.layers(),
        tile: '#ff9500',
        title: 'Pages within pages',
        subtitle: 'As deep as you like',
        opens: true,
        onClick: (event) =>
          lists.push(deepPage(1), { from: event.target as Element }),
      })
    ),
    div(
      { class: 'page-body' },
      p(
        { class: 'muted' },
        `The ${look} look. Each tab keeps its own pages; tap a tab again to go back to its start. Turn the phone sideways, or widen the window, and the lists stay beside what you open.`
      )
    )
  )
)

// --- Controls: what tosijs-ui and the platform already have, in this look --------------

const controls = tosiNavStack({
  name: 'controls',
  label: 'Controls',
  icon: 'sliders',
})
controls.append(
  tosiPage(
    { heading: 'Controls', large: true },
    div(
      { class: 'page-body' },
      card(
        'Buttons',
        div(
          { class: 'row' },
          button({ class: 'filled', onClick: () => say('Filled') }, 'Filled'),
          button({ onClick: () => say('Tonal') }, 'Tonal'),
          button({ class: 'text', onClick: () => say('Text') }, 'Text'),
          button(
            { class: 'icon', title: 'Heart', onClick: () => say('Icon') },
            icons.heart()
          )
        )
      ),
      card(
        'Segmented',
        tosiSegmented({
          value: 'day',
          choices: 'day=Day, week=Week, month=Month',
        })
      ),
      card(
        'Fields (the system pickers)',
        label(
          { class: 'muted' },
          'Text',
          input({
            placeholder: 'A placeholder is a bonus: the label says what',
          })
        ),
        label(
          { class: 'muted' },
          'Choice',
          select(option('One'), option('Two'), option('Three'))
        ),
        // (WebKit draws an empty date field blank, with no placeholder: it starts at today.)
        label(
          { class: 'muted' },
          'Date',
          input({
            type: 'date',
            value: new Date().toLocaleDateString('en-CA'),
          })
        ),
        label(
          { class: 'muted' },
          'Time',
          input({ type: 'time', value: '12:30' })
        ),
        label(
          { class: 'muted' },
          'Volume',
          input({
            type: 'range',
            min: 0,
            max: 100,
            bindValue: app.volume,
          })
        ),
        progress({ max: 100, bindValue: app.volume })
      ),
      // An inset list in a page body is as wide as the cards beside it (#5604).
      tosiList(
        { inset: true },
        row({ title: 'A list in the page', value: 'as wide' }),
        row({ title: 'as the cards above', value: 'it' })
      )
    )
  )
)

// --- About -----------------------------------------------------------------------------

// The safe area the page is told about (env(), or the Android shell's --tosi-safe-*),
// measured: an element padded by it reports it.
const insets = p({ class: 'muted' })
const measure = () => {
  const probe = div({
    style: {
      position: 'fixed',
      visibility: 'hidden',
      padding: ['top', 'right', 'bottom', 'left']
        .map(
          (side) =>
            `max(env(safe-area-inset-${side}), var(--tosi-safe-${side}, 0px))`
        )
        .join(' '),
    },
  })
  document.body.append(probe)
  const style = getComputedStyle(probe)
  const px = (side: string) =>
    parseFloat(style.getPropertyValue(`padding-${side}`))
  insets.textContent = `Safe area: top ${px('top')}, right ${px(
    'right'
  )}, bottom ${px('bottom')}, left ${px(
    'left'
  )} (CSS px, ${devicePixelRatio}× pixels).`
  probe.remove()
}
addEventListener('resize', measure)
setTimeout(measure, 500)

// The settings as the app reads them, live: a change shows here, in the iOS Settings app or in this one.
const settingsNow = p({ class: 'muted' })
const showSettings = () => {
  // Each setting as `key: value`, a group's as `group.key`, so the line wraps on a phone.
  const flat = (values: Record<string, unknown>, prefix = ''): string[] =>
    Object.entries(values).flatMap(([key, value]) =>
      value != null && typeof value === 'object'
        ? flat(value as Record<string, unknown>, `${prefix}${key}.`)
        : [`${prefix}${key}: ${JSON.stringify(value)}`]
    )
  settingsNow.textContent = flat(native.settings.values()).join(', ')
}
showSettings()
native.settings.onChange(showSettings, { own: true })

const about = tosiNavStack({ name: 'about', label: 'About', icon: 'info' })
about.append(
  tosiPage(
    { heading: 'About', large: true },
    button(
      {
        slot: 'actions',
        class: 'icon text',
        title: 'Say hello',
        onClick: () => say('Hello from the bar'),
      },
      icons.messageCircle()
    ),
    div(
      { class: 'page-body' },
      card(
        null,
        h2('Catalog'),
        p(
          'tosijs-native’s native controls (tosijs-native/controls): a page with its bar, a stack of pages, a tab bar and lists, written as tosijs-ui components and offered to it.'
        ),
        p({ class: 'muted' }, `Target: ${native.target}. Look: ${look}.`),
        insets
      ),
      card('Settings now', settingsNow)
    )
  )
)

// --- Settings: drawn from the config's schema, as the iOS Settings app draws them ---------

const settingsTab = tosiNavStack({
  name: 'settings',
  label: 'Settings',
  icon: 'settings',
})
settingsTab.append(
  settingsPage({
    native,
    schema: config.capabilities.settings,
    stack: settingsTab,
  })
)

const tabs = tosiTabBar(lists, controls, settingsTab, about)
// Android's App info gear and the Mac's Settings… ask for them.
native.settings.onShow(() => {
  tabs.value = 'settings'
})
document.body.append(tabs)
await native.ready()

const mode = await bridge.call('debug.mode', {}).catch(() => null)
if (mode?.contract)
  await bridge.call('debug.report', {
    report: await checkShell(config, bridge, native),
  })
