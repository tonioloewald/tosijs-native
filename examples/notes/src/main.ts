// A tiny notes app, written as any app that uses tosijs-native is: the config, one API
// over whichever bridge the page finds, and no platform checks.
import { createNative, nativeBridge, type Bridge } from 'tosijs-native'
import config from '../tosijs-native.config'
import { checkShell } from './check'

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T

const bridge: Bridge = nativeBridge({ capabilities: config.capabilities })
const native = await createNative(config, bridge)
const { files } = native

const where = await files.info()
$('where').textContent =
  where.kind === 'none'
    ? 'This device has nowhere to keep notes.'
    : where.visible
    ? 'Notes are files in a folder of this app that you can open yourself.'
    : 'Notes are files that this app keeps to itself.'

const name = $<HTMLInputElement>('name')
const text = $<HTMLTextAreaElement>('text')
const say = (message: string) => ($('said').textContent = message)
// A note's name is its file's, less the extension; a file name may not be a path.
const fileOf = (title: string) =>
  `${title.trim().replace(/[^\p{L}\p{N} _-]/gu, '')}.txt`

async function list() {
  const notes = (await files.list()).filter((file) =>
    file.name.endsWith('.txt')
  )
  $('notes').replaceChildren(
    ...notes.map((file) => {
      const title = file.name.slice(0, -'.txt'.length)
      const button = document.createElement('button')
      button.textContent = title
      button.setAttribute('aria-current', String(title === name.value))
      button.onclick = async () => {
        name.value = title
        text.value = (await files.readText(file.name)) ?? ''
        await list()
      }
      const item = document.createElement('li')
      item.append(button)
      return item
    })
  )
}

$('save').onclick = async () => {
  if (fileOf(name.value) === '.txt') return say('Give the note a name first.')
  const saved = await files.writeText(fileOf(name.value), text.value)
  say(saved ? 'Saved.' : 'Not saved: this device has nowhere to keep notes.')
  await list()
}
$('remove').onclick = async () => {
  await files.remove(fileOf(name.value))
  name.value = text.value = ''
  say('Deleted.')
  await list()
}
$('fresh').onclick = async () => {
  name.value = text.value = ''
  say('')
  await list()
}
$('share').onclick = async () => {
  if (!native.can('share')) return say('This device has no way to share.')
  const { status } = await native.share({
    title: name.value || 'A note',
    text: text.value,
  })
  say(status === 'shared' ? 'Shared.' : '')
}
// Another window, or the Files app, changed the folder.
files.onChange(list)

await list()
await native.ready()

// A debug shell launched for a check run says so. The page then checks the shell it was
// built into and hands the result back, as the hello app does with the contract suite.
const mode = await bridge.call('debug.mode', {}).catch(() => null)
if (mode?.contract)
  await bridge.call('debug.report', {
    report: await checkShell(config, bridge, native),
  })
