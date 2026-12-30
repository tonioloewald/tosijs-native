/*
  The settings page over a real native.settings (run by settings.test.ts in a process of its own:
  test-page.ts). Each row follows its own setting and is written when that one changes, so what is
  in use stays put; a change the schema refuses is taken back; and no page made leaves a listener.

    bun ui/controls/settings.model.ts
*/
import './test-page'
import { plugin } from 'bun'
import assert from 'node:assert/strict'

const source: any = await import('../../src/index.tjs' as string)
plugin({
  name: 'the package from its source',
  setup(build) {
    build.module('tosijs-native', () => ({ exports: source, loader: 'object' }))
  },
})
const { updates } = await import('tosijs')
const { initLocalization, setLocale, TosiLocalized } = await import(
  'tosijs-ui/localize'
)
const { settingsPage } = await import('./settings')

initLocalization(
  ['en\tfi', 'English\tFinnish', 'English\tsuomi', 'x\ty']
    .concat([
      'Volume\tVoimakkuus',
      'Sound\tÄäni',
      'Name\tNimi',
      'Quality\tLaatu',
      'High\tKorkea',
      'Low\tMatala',
      'Not set\tEi asetettu',
    ])
    .join('\n')
)
setLocale('en')

const schema = {
  type: 'object',
  properties: {
    // A state's own word, as a setting's name.
    value: {
      type: 'number',
      title: 'Volume',
      minimum: 0,
      maximum: 100,
      default: 50,
    },
    sound: { type: 'boolean', title: 'Sound', default: true },
    name: { type: 'string', title: 'Name', maxLength: 5, default: '' },
    display: {
      type: 'object',
      title: 'Display',
      properties: {
        quality: {
          title: 'Quality',
          anyOf: [
            { const: 'high', title: 'High' },
            { const: 'low', title: 'Low' },
          ],
          default: 'high',
        },
      },
    },
  },
}
const config = {
  appId: 'net.tosijs.settings-test',
  name: 'Settings',
  products: [],
  achievements: [],
  targets: ['web'],
  capabilities: { settings: schema },
}
const web = source.nativeBridge({
  capabilities: config.capabilities,
  storage: source.memoryStorage(),
  files: source.memoryFiles(),
})
const changed: (() => void)[] = []
let slow = Promise.resolve()
const native = await source.createNative(source.defineConfig(config), {
  ...web,
  call: async (method: string, args: unknown) => {
    if (method === 'settings.set') await slow
    return web.call(method, args)
  },
  on: (event: string, listener: () => void) => {
    if (event === 'settings.changed') changed.push(listener)
    return web.on(event, listener)
  },
})
// As the iOS Settings app changes one, behind the page's back.
const elsewhere = async (key: string, value: unknown) => {
  await web.call('settings.set', { key, value })
  for (const tell of changed) tell()
  await settled()
}
const settled = async () => {
  await new Promise((done) => setTimeout(done, 20))
  await updates()
  await new Promise((done) => setTimeout(done, 20))
}

let listeners = 0
const { onChange } = native.settings
native.settings.onChange = (listener: () => void, options?: object) => {
  listeners++
  return onChange(listener, options)
}

const pushed: HTMLElement[] = []
const stack = {
  push: (page: HTMLElement) => {
    pushed.push(page)
    document.body.append(page)
  },
  pop: () => pushed.pop()?.remove(),
}
const make = () =>
  settingsPage({
    native,
    schema: schema as any,
    stack: stack as any,
    localized: true,
  })
const page = make()
document.body.append(page)
await settled()
const slider = page.querySelector('input[type="range"]') as HTMLInputElement
const toggle = page.querySelector('input[type="checkbox"]') as HTMLInputElement
const text = page.querySelector('input[type="text"]') as HTMLInputElement
const row = (title: string) =>
  [...page.querySelectorAll('.tosi-row')].find((each) =>
    each.textContent!.includes(title)
  ) as HTMLElement
const change = (element: Element, type = 'change') =>
  element.dispatchEvent(new Event(type, { bubbles: true }))

assert.equal(slider.value, '50')
assert.equal(toggle.checked, true)
assert.match(row('Quality').textContent!, /High/)
assert.equal(slider.getAttribute('aria-label'), 'Volume')
assert.equal(text.getAttribute('placeholder'), 'Not set')

// A slider in use, as another setting changes: it stays, and no other row is written.
let writes: MutationRecord[] = []
const observer = new MutationObserver((records) => writes.push(...records))
slider.value = '70'
change(slider, 'input')
assert.match(row('Volume').textContent!, /70/)
await settled()
observer.observe(page, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
})
await elsewhere('display.quality', 'low')
assert.equal(slider.value, '70', 'the slider jumped back')
assert.match(row('Quality').textContent!, /Low/)
const elsewhereWrites = writes.filter(
  (record) => !row('Quality').contains(record.target as Node)
)
assert.equal(elsewhereWrites.length, 0, 'another row was written')
observer.disconnect()
// Nor as another page is made, which tosijs tells every row of.
const beside = make()
document.body.append(beside)
await settled()
assert.equal(slider.value, '70', 'another page made took the slider back')
beside.remove()

// Let go, it is stored; picked up again before the store has answered, it stays under the finger.
let answer = () => {}
slow = new Promise((done) => (answer = done))
change(slider)
await settled()
slider.value = '80'
change(slider, 'input')
answer()
await settled()
assert.equal(native.settings.values().value, 70)
assert.equal(slider.value, '80', 'the slider jumped to what was stored')
change(slider)
await settled()
assert.equal(native.settings.values().value, 80)
await elsewhere('value', 20)
assert.equal(slider.value, '20')

// Too long for its schema, entered with Return, so still in the field: what is kept is back.
text.focus()
text.value = 'Ada'
change(text)
await settled()
assert.equal(native.settings.values().name, 'Ada')
const { warn } = console
console.warn = () => {}
text.value = 'Ada Lovelace'
change(text)
await settled()
console.warn = warn
assert.equal(text.value, 'Ada', 'a refused text stayed')
// Changed elsewhere while it is typed in: left alone until it is left.
text.value = 'Gra'
await elsewhere('name', 'Alan')
assert.equal(text.value, 'Gra')
// The window left, not the field (WebKit blurs it all the same, with no change event).
change(text, 'blur')
assert.equal(text.value, 'Gra', 'half-typed text went with the window')
text.blur()
change(text, 'blur')
assert.equal(text.value, 'Alan')

toggle.checked = false
change(toggle)
await settled()
assert.equal(native.settings.values().sound, false)

// The app's own changes (a player's own speed button): the page on show follows them, and one made after
// has them, on show as when it was made.
await native.settings.set('value', 35)
await native.settings.set('sound', true)
await native.settings.set('name', 'Bo')
await native.settings.set('display.quality', 'high')
await settled()
assert.deepEqual(
  [slider.value, toggle.checked, text.value, /High/.test(page.textContent!)],
  ['35', true, 'Bo', true],
  "the app's own changes don't show"
)
const again = make()
const shownIn = (page: HTMLElement) => [
  (page.querySelector('input[type="range"]') as HTMLInputElement).value,
  (page.querySelector('input[type="checkbox"]') as HTMLInputElement).checked,
  (page.querySelector('input[type="text"]') as HTMLInputElement).value,
  /High/.test(page.textContent!),
]
assert.deepEqual(shownIn(again), ['35', true, 'Bo', true])
document.body.append(again)
await settled()
assert.deepEqual(shownIn(again), ['35', true, 'Bo', true], 'old values')
again.remove()
await elsewhere('display.quality', 'low')

// The page of a choice's choices, open while the setting changes elsewhere: its tick follows.
const ticked = () =>
  [...pushed[0].querySelectorAll('.tosi-row')]
    .filter((each) => each.querySelector('.tosi-row-value svg'))
    .map((each) => each.querySelector('.tosi-row-title')!.textContent!.trim())
;(row('Quality').querySelector('button') ?? row('Quality')).click()
await settled()
assert.deepEqual(ticked(), ['Low'])
await native.settings.set('display.quality', 'high')
await settled()
assert.deepEqual(ticked(), ['High'], 'the choices kept the old tick')
await elsewhere('display.quality', 'low')
assert.deepEqual(ticked(), ['Low'])
stack.pop()

// Another language: the values and the names a screen reader says.
setLocale('fi')
await settled()
assert.match(row('Laatu').textContent!, /Matala/)
assert.equal(slider.getAttribute('aria-label'), 'Voimakkuus')
assert.equal(text.getAttribute('placeholder'), 'Ei asetettu')

// However many pages are made, one listener; and what isn't on show hears nothing.
const following = TosiLocalized.allInstances.size
for (let i = 0; i < 5; i++) make()
await settled()
assert.equal(listeners, 1)
assert.equal(TosiLocalized.allInstances.size, following)

console.log('each row follows its own setting')
process.exit(0)
