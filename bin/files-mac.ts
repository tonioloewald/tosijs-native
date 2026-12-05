/*
  Checks the Swift shell's file chooser on the Mac end to end, with the hello app: a click on a
  file input opens the system's open panel (WebKit cancels at once unless the shell answers
  runOpenPanel), Escape tells the page it was cancelled, and a file chosen in the panel reaches
  the page whole.

    bun bin/files-mac.ts

  Not yet seen to pass (2026-12-05): its first run could not see the panel, because the Mac's
  screen was locked and asleep (nobody at it), and a locked screen takes no clicks.

  It drives the Mac with real events (bin/mac-events.swift: a click, keys), so it needs this
  terminal allowed to control the computer (System Settings, Privacy & Security,
  Accessibility), and nobody using the Mac for the few seconds it runs. The hello page's input
  covers its window in this mode (`try` is `choose`), so a click in the middle is a real click on
  it: WebKit opens a chooser only for one. The file is chosen by typing its path into the
  panel's Go to Folder.
*/
import { join } from 'node:path'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { PKG, run, stage } from './app'
import { helloApp } from './hello'

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const work = mkdtempSync(join(tmpdir(), 'tosijs-files-'))
const events = join(work, 'mac-events')
run(['swiftc', '-O', join(PKG, 'bin/mac-events.swift'), '-o', events])
run(['swift', 'build'], { cwd: join(PKG, 'shells/swift') })
const app = await helloApp()
const web = await stage(app)
const saveFile = join(
  homedir(),
  'Library/Application Support',
  app.id,
  'tosijs-native.json'
)
const chose = () => {
  try {
    return JSON.parse(readFileSync(saveFile, 'utf8')).saves?.chose ?? ''
  } catch {
    return ''
  }
}
const until = async (what: () => boolean, ms = 6000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(250))
    if (what()) return true
  return false
}

const shell = Bun.spawn(
  [join(PKG, 'shells/swift/.build/debug/TosijsNativeShell')],
  {
    env: {
      ...process.env,
      TOSIJS_NATIVE_WEB: web,
      TOSIJS_NATIVE_TRY: 'choose',
    },
    stdout: 'ignore',
    stderr: 'ignore',
  }
)
const send = (...args: string[]) => run([events, String(shell.pid), ...args])
const windows = () => send('windows').split('\n').filter(Boolean).length
const fail = (message: string) => {
  console.error(`✗ ${message}`)
  shell.kill()
  rmSync(work, { recursive: true, force: true })
  process.exit(1)
}

// A file only this run made.
const name = `tosijs-files-${Date.now()}.txt`
const text = `chosen by bin/files-mac.ts at ${new Date().toISOString()}`
const file = join(work, name)
writeFileSync(file, text)

if (!(await until(() => chose() === 'ready', 30000)))
  fail(`the page did not get ready (it said "${chose()}")`)
const before = windows()
send('click')
// The panel is a sheet on the app's window: one more window of the app's.
if (!(await until(() => windows() > before)))
  fail('a click on a file input opened nothing')
console.log('✓ a click on a file input opens the open panel')

send('key', '53') // Escape
if (!(await until(() => chose() === 'cancelled')))
  fail(`closing the panel did not reach the page (it said "${chose()}")`)
console.log('✓ closing the panel tells the page it was cancelled')

send('click')
if (!(await until(() => windows() > before)))
  fail('the second click opened nothing')
await pause(500)
send('key', '5', 'cmd', 'shift') // Go to Folder
await pause(800)
send('type', file)
await pause(300)
send('key', '36') // Return: to the file
await pause(800)
send('key', '36') // Return: Open
const whole = `${name}, ${text.length} bytes: ${text.slice(0, 40)}`
if (!(await until(() => chose() === whole)))
  fail(
    `the file chosen did not reach the page whole: it said "${chose()}", not "${whole}"`
  )
console.log(
  '✓ a file chosen in the panel reaches the page, name, size and contents'
)

shell.kill()
rmSync(work, { recursive: true, force: true })
