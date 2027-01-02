// A feed checker, written as an app using tosijs-native would be: it checks a site every
// 15 minutes and tells the player when it has changed. The same handler runs when the app
// starts overdue, while it is open, and in the background where the platform allows. The page
// is tosijs and tosijs-ui, in the look of the shell it runs in (tosijs-native/look).
import { createNative, nativeBridge, type TaskRun } from 'tosijs-native'
import { elements, tosi } from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import config from '../tosijs-native.config'
import { card, startApp } from 'tosijs-native/look'
import { checkShell } from './check'

const FEED = 'https://tosijs.net/'

const bridge = nativeBridge({ capabilities: config.capabilities })
const native = await createNative(config, bridge)

// The runs so far, newest first: kept in the saves, so a run in the background shows here.
type Run = {
  reason: TaskRun['reason']
  at: number
  headless: boolean
  status: string
}
const runs = (): Run[] =>
  JSON.parse(native.saves.storage().getItem('runs') ?? '[]')

const { feedExample: app } = tosi({
  feedExample: {
    schedule: '',
    notifications: 'Tell me when it changes',
    checking: native.saves.storage().getItem('checking') !== 'off',
    runs: [] as { at: number; when: string; what: string }[],
  },
})
const show = () => {
  app.runs.value = runs().map((run) => ({
    at: run.at,
    when: new Date(run.at).toLocaleTimeString(),
    what: `${run.reason}${run.headless ? ', with no window' : ''}: ${
      run.status
    }`,
  }))
}

// One check: fetch the feed, compare it with the last, and tell the player if it changed.
native.tasks.onRun(async (run) => {
  let status: string
  try {
    const response = await fetch(FEED, { cache: 'no-store' })
    const stamp =
      response.headers.get('etag') ??
      response.headers.get('last-modified') ??
      String((await response.text()).length)
    const before = native.saves.storage().getItem('stamp')
    native.saves.storage().setItem('stamp', stamp)
    status = before == null || before === stamp ? 'no change' : 'changed'
    if (status === 'changed')
      await native.notifications.schedule({
        id: 'feed',
        title: 'The feed has changed',
        at: Date.now() + 1000,
      })
  } catch (e) {
    status = `could not check (${(e as Error).message})`
  }
  const entry: Run = {
    reason: run.reason,
    at: Date.now(),
    headless: native.headless,
    status,
  }
  native.saves
    .storage()
    .setItem('runs', JSON.stringify([entry, ...runs()].slice(0, 20)))
  await native.saves.flush()
  show()
})

const { main } = startApp({
  title: 'Feed',
  target: native.target,
  accent: config.icon.background,
})
const { p, ul, button, label, input } = elements
main.append(
  card(
    null,
    label(
      input({
        type: 'checkbox',
        bindValue: app.checking,
        onChange: async () => {
          native.saves
            .storage()
            .setItem('checking', app.checking.value ? 'on' : 'off')
          await native.saves.flush()
          await look()
        },
      }),
      ' Check on its own'
    ),
    p({ class: 'muted' }, app.schedule),
    button(
      {
        class: 'filled',
        onClick: async () => {
          app.notifications.value = `Notifications: ${await native.permissions.request(
            'notifications'
          )}`
        },
      },
      icons.bell(),
      app.notifications
    )
  ),
  card(
    'Checks',
    ul(
      { class: 'rows' },
      ...app.runs.tosi.listBinding(
        ({ li, span, small }, run) => li(span(run.what), small(run.when)),
        { idPath: 'at' }
      )
    ),
    p(
      {
        class: 'muted',
        hidden: app.runs.tosi.as((r: unknown[]) => r.length > 0),
      },
      'No checks yet.'
    )
  )
)

// As the player chose: switched off, nothing is asked for any more, by a run with no window either.
async function look() {
  if (!app.checking.value) {
    await native.tasks.cancel()
    app.schedule.value = 'Not checking.'
    return
  }
  const { status } = await native.tasks.schedule({
    every: 15 * 60 * 1000,
    network: true,
  })
  app.schedule.value =
    status === 'background'
      ? 'Checks every 15 minutes, also while the app is closed, when the system allows.'
      : status === 'foreground'
      ? 'Checks every 15 minutes while the app is open, and when it is opened.'
      : 'This device cannot check on its own.'
}
await look()
show()
native.saves.onChange(show)
await native.ready()

// A debug shell launched for a check run says so; the page checks the shell it was built into.
const mode = await bridge.call('debug.mode', {}).catch(() => null)
if (mode?.contract)
  await bridge.call('debug.report', {
    report: await checkShell(config, bridge, native),
  })
