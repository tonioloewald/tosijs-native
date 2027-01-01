// What this app's shell must be, checked from inside it: the shell was built from this
// app's config, so it has what the config declares, and refuses what it does not.
import type { Bridge, Native, NativeConfig } from 'tosijs-native'

type Outcome = { name: string; outcome: 'passed' | 'failed'; error?: string }

export async function checkShell(
  config: NativeConfig,
  bridge: Bridge,
  native: Native
): Promise<Outcome[]> {
  const declared = Object.keys(config.capabilities ?? {})
  const cases: [string, () => Promise<void>][] = [
    [
      'the shell has only capabilities this app declares, and files among them',
      async () => {
        const info = await bridge.call('info', {})
        const extra = info.capabilities.filter(
          (name: string) => !declared.includes(name)
        )
        if (extra.length > 0) throw new Error(`it also has ${extra.join(', ')}`)
        if (!native.can('files')) throw new Error('it has no files')
      },
    ],
    [
      'a note is written, listed, read and removed',
      async () => {
        const name = 'check-note.txt'
        if (!(await native.files.writeText(name, 'héllo')))
          throw new Error('not written')
        const listed = (await native.files.list()).map((file) => file.name)
        if (!listed.includes(name)) throw new Error(`listed ${listed}`)
        const read = await native.files.readText(name)
        if (read !== 'héllo') throw new Error(`read ${JSON.stringify(read)}`)
        await native.files.remove(name)
        if ((await native.files.readText(name)) !== null)
          throw new Error('still there after remove')
      },
    ],
    [
      'the shell itself refuses what this app does not declare',
      async () => {
        // Straight to the bridge: the API would refuse these before the shell saw them.
        const undeclared: [string, any, string][] = [
          ['awake.set', { on: true }, 'keepAwake'],
          ['links.open', { url: 'https://tosijs.net/' }, 'openExternal'],
          ['notifications.pending', {}, 'notifications'],
          ['permissions.query', { name: 'microphone' }, 'microphone'],
          ['reviews.request', {}, 'reviews'],
        ]
        for (const [method, args, capability] of undeclared) {
          const answer = await bridge.call(method, args).then(
            (value: unknown) => `answered ${JSON.stringify(value)}`,
            (error: Error) => error.message
          )
          if (!answer.includes(capability) || answer.startsWith('answered'))
            throw new Error(`${method}: ${answer}`)
        }
      },
    ],
    [
      'the page cannot reach the network, which this app does not declare',
      async () => {
        let refused = false
        const seen = () => (refused = true)
        document.addEventListener('securitypolicyviolation', seen)
        const outcome = await fetch('https://example.com/').then(
          () => 'fetched',
          () => 'failed'
        )
        await new Promise((done) => setTimeout(done, 50))
        document.removeEventListener('securitypolicyviolation', seen)
        if (outcome === 'fetched' || !refused)
          throw new Error(`the fetch ${outcome}, and no policy refused it`)
      },
    ],
    [
      // deviceBackup: the device's own backup holds the notes on Android (Auto Backup, turned on by
      // the build) and iOS (an app's container is in its backups); the Mac reports neither.
      'the device backup holds its data on Android and iOS, and says so',
      async () => {
        const { target } = await bridge.call('info', {})
        const backedUp = target === 'android' || target === 'ios'
        const durability = backedUp ? 'backup' : 'device'
        if (native.durability !== durability)
          throw new Error(`durability ${native.durability}, not ${durability}`)
        if (native.can('deviceBackup') !== backedUp)
          throw new Error(`can('deviceBackup') is ${!backedUp}`)
      },
    ],
    [
      // takePhoto: an iPhone's file input for pictures is left as the page wrote it, so it offers
      // Take Photo; one that could bring a film opens Files; and the page never gets the camera.
      'a photo comes from the file input alone, and only an iPhone’s is the shell’s doing',
      async () => {
        const { target } = await bridge.call('info', {})
        if (native.can('takePhoto') !== (target === 'ios'))
          throw new Error(`can('takePhoto') is ${target !== 'ios'}`)
        if (target === 'ios') {
          // No user gesture, so no chooser opens: what the shell does to the input is seen.
          const opened = (accept: string | null) => {
            const input = document.createElement('input')
            input.type = 'file'
            if (accept != null) input.accept = accept
            input.setAttribute('capture', 'environment')
            input.click()
            return `${input.accept}${
              input.hasAttribute('capture') ? ' capture' : ''
            }`
          }
          const seen = [
            'image/*',
            '.png,application/pdf',
            'application/pdf',
            null,
            'video/*,image/*',
            'video/*',
            'audio/*',
            '.opml',
            'text/plain;charset=utf-8',
            'image/*;capture=camera',
          ].map(opened)
          const files = 'application/octet-stream'
          const expected = [
            'image/* capture',
            '.png,application/pdf capture',
            'application/pdf',
            `image/*,${files}`,
            `image/*,${files}`,
            files,
            files,
            files,
            files,
            `image/*,${files}`,
          ]
          if (seen.join() !== expected.join())
            throw new Error(`opened with ${seen.join('; ')}`)
        }
        // The shell's guard is on the class: on the object it goes when WebKit remakes that.
        if (Object.keys(navigator.mediaDevices ?? {}).length > 0)
          throw new Error('the guard is on navigator.mediaDevices itself')
        // On Apple the guard itself has to answer: what gets past it ends an app that has the
        // camera's usage string and no microphone's.
        let reads = 0
        // No, and then yes: read once, it asks for nothing, which is WebKit's own error.
        const twice = {
          get audio() {
            return reads++ > 0
          },
        }
        for (const wants of [
          { video: true },
          { audio: true },
          { audio: true, video: true },
          // WebKit takes null for a yes.
          { audio: null },
          { video: null },
          twice,
        ] as any[]) {
          const answer = await Promise.resolve()
            .then(() => navigator.mediaDevices.getUserMedia(wants))
            .then(
              () => 'given',
              (error) => `${error.name}: ${error.message}`
            )
          if (answer === 'given')
            throw new Error('the page was given the camera or microphone')
          const guarded =
            wants === twice
              ? answer.startsWith('TypeError')
              : answer.includes('not declared in the config')
          if (target === 'ios' && !guarded)
            throw new Error(`something else answered: ${answer}`)
        }
      },
    ],
    [
      'an app with no products owns nothing',
      async () => {
        const { owned } = await bridge.call('products.owned', {})
        if (owned.length > 0) throw new Error(`owned ${owned}`)
      },
    ],
  ]
  // On an iPhone alone: a Mac would take the screen from whoever is using it, and nothing stands in for a tap
  // on Android. Here and not in the hello app only, which declares `library`: its page is held for the car, and
  // it was the app with no such thing that died (#6379).
  if ((await bridge.call('info', {})).target === 'ios')
    cases.push(fullScreen(bridge))
  const report: Outcome[] = []
  for (const [name, run] of cases) {
    try {
      await run()
      report.push({ name, outcome: 'passed' })
    } catch (error) {
      report.push({ name, outcome: 'failed', error: (error as Error).message })
    }
  }
  return report
}

// WebKit takes the web view out of the window for an element's full screen: with nothing else holding it, the
// app is gone by the end of the animation, and no report comes.
const fullScreen = (bridge: Bridge): [string, () => Promise<void>] => [
  "an element's full screen opens and closes, and the app lives through it",
  async () => {
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
    // It wants a tap, and what the shell runs in the page counts as one.
    const opened = new Promise<void>((done, failed) => {
      addEventListener(
        'tosijs-native:notes.tap',
        () => document.body.requestFullscreen().then(done, failed),
        { once: true }
      )
      setTimeout(() => failed(new Error('nothing after 8 s')), 8000)
    })
    await bridge.call('debug.emit', { event: 'notes.tap' })
    await opened
    await wait(1500)
    if (document.fullscreenElement !== document.body)
      throw new Error('it opened, and is not full screen')
    await document.exitFullscreen()
    await wait(1500)
    if (document.fullscreenElement) throw new Error('it did not close')
  },
]
