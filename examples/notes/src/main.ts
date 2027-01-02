// A tiny notes app, written as any app that uses tosijs-native is: the config, one API
// over whichever bridge the page finds, and no platform checks. The page is tosijs and
// tosijs-ui, in the look of the shell it runs in (tosijs-native/look).
import { createNative, nativeBridge, type Bridge } from 'tosijs-native'
import { elements, getListItem, tosi } from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import { postNotification } from 'tosijs-ui/notifications'
import config from '../tosijs-native.config'
import { card, startApp } from 'tosijs-native/look'
import { checkShell } from './check'

const bridge: Bridge = nativeBridge({ capabilities: config.capabilities })
const native = await createNative(config, bridge)
const { files } = native

const { notesExample: app } = tosi({
  notesExample: {
    where: '',
    // The notes, each marked current when it is the one being edited.
    titles: [] as { title: string; current: boolean }[],
    name: '',
    text: '',
    // The note's photo, a small JPEG as a data URL; '' for none.
    photo: '',
  },
})
const say = (message: string, type: 'success' | 'info' | 'warn' = 'info') =>
  postNotification({ message, type, duration: 2 })

// A note's name is its file's, less the extension; a file name may not be a path.
const fileOf = (title: string) =>
  `${title.trim().replace(/[^\p{L}\p{N} _-]/gu, '')}.txt`

const photoOf = (title: string) => fileOf(title).replace(/\.txt$/, '.photo')

const marked = (titles: string[]) =>
  titles.map((title) => ({ title, current: title === app.name.value }))
async function list() {
  app.titles.value = marked(
    (await files.list())
      .filter((file) => file.name.endsWith('.txt'))
      .map((file) => file.name.slice(0, -'.txt'.length))
  )
}
// The name changed (typed, opened or cleared): mark the note it names, if any.
const mark = () => {
  app.titles.value = marked(app.titles.value.map(({ title }) => title))
}
// Both files are read before anything changes, so one note's photo is never shown, or saved,
// under another's name; the last one asked for wins, and a note that can't be read says so.
let opened = 0
async function open(title: string) {
  const turn = ++opened
  const read = await Promise.all([
    files.readText(`${title}.txt`),
    files.readText(`${title}.photo`),
  ]).catch(() => null)
  if (turn !== opened) return
  if (!read) return say(`“${title}” can't be read just now.`, 'warn')
  app.name.value = title
  app.text.value = read[0] ?? ''
  app.photo.value = read[1] ?? ''
  mark()
}
function fresh() {
  opened++
  app.name.value = ''
  app.text.value = ''
  app.photo.value = ''
  mark()
}
async function save() {
  if (fileOf(app.name.value) === '.txt')
    return say('Give the note a name first.', 'warn')
  const [name, text, photo] = [app.name, app.text, app.photo].map(
    (part) => part.value
  )
  const saved = await files.writeText(fileOf(name), text)
  const photoSaved = !photo || (await files.writeText(photoOf(name), photo))
  if (!saved) say('Not saved: this device has nowhere to keep notes.', 'warn')
  else if (!photoSaved) say('Saved without its photo: no room for it.', 'warn')
  else say('Saved.', 'success')
  await list()
}
async function remove() {
  if (fileOf(app.name.value) === '.txt') return
  await files.remove(fileOf(app.name.value))
  await files.remove(photoOf(app.name.value))
  fresh()
  say('Deleted.')
  await list()
}
// A photo taken or chosen, kept small: 480 points wide at most.
async function addPhoto(event: Event) {
  const chooser = event.target as HTMLInputElement
  const [file] = chooser.files ?? []
  chooser.value = ''
  if (!file) return
  const turn = opened
  const picture = await createImageBitmap(file).catch(() => null)
  // Another note was opened meanwhile: the photo was for the one before.
  if (turn !== opened) return
  if (!picture) return say('That file is not a picture.', 'warn')
  const scale = Math.min(1, 480 / picture.width)
  const sheet = document.createElement('canvas')
  sheet.width = Math.round(picture.width * scale)
  sheet.height = Math.round(picture.height * scale)
  sheet.getContext('2d')!.drawImage(picture, 0, 0, sheet.width, sheet.height)
  app.photo.value = sheet.toDataURL('image/jpeg', 0.8)
}
async function share() {
  if (!native.can('share'))
    return say('This device has no way to share.', 'warn')
  const { status } = await native.share({
    title: app.name.value || 'A note',
    text: app.text.value,
  })
  if (status === 'shared') say('Shared.', 'success')
}

const { main } = startApp({
  title: 'Notes',
  target: native.target,
  accent: config.icon.background,
  actions: [
    elements.button(
      { class: 'icon text', title: 'New note', onClick: fresh },
      icons.plus()
    ),
  ],
})
const { p, ul, button, input, textarea, label, div, img } = elements
// Pictures alone, so an iPhone offers Take Photo and the photo library (takePhoto).
const chooser = input({
  type: 'file',
  accept: 'image/*',
  hidden: true,
  onChange: addPhoto,
})
const unnamed = app.name.tosi.as((name: string) => fileOf(name) === '.txt')
main.append(
  card(
    null,
    p({ class: 'muted' }, app.where),
    ul(
      { class: 'list' },
      ...app.titles.tosi.listBinding(
        ({ li, button }, note) =>
          li(
            button(
              {
                // A row is stamped from this template: its own note comes from the row.
                bind: {
                  value: '^.current',
                  binding: {
                    toDOM: (row: Element, current: boolean) =>
                      row.setAttribute('aria-current', String(current)),
                  },
                },
                onClick: (event: Event) =>
                  open(getListItem(event.target as Element).title),
              },
              icons.fileText(),
              note.title
            )
          ),
        { idPath: 'title' }
      )
    ),
    p(
      {
        class: 'empty',
        hidden: app.titles.tosi.as((t: unknown[]) => t.length > 0),
      },
      'No notes yet.'
    )
  ),
  card(
    null,
    label(
      { class: 'muted' },
      'Name',
      input({ autocomplete: 'off', bindValue: app.name, onInput: mark })
    ),
    label(
      { class: 'muted' },
      'Note',
      textarea({ placeholder: 'Write something', bindValue: app.text })
    ),
    img({
      alt: 'The photo with this note',
      style: { maxWidth: '100%' },
      hidden: app.photo.tosi.as((photo: string) => photo === ''),
      src: app.photo,
    }),
    chooser
  ),
  div(
    { class: 'row' },
    button({ class: 'filled', onClick: save }, icons.save(), 'Save'),
    button({ onClick: () => chooser.click() }, icons.image(), 'Photo'),
    button({ onClick: share }, icons.share(), 'Share'),
    button(
      { class: 'text danger', disabled: unnamed, onClick: remove },
      icons.trash(),
      'Delete'
    )
  )
)

const where = await files.info()
app.where.value =
  where.kind === 'none'
    ? 'This device has nowhere to keep notes.'
    : where.visible
    ? 'Notes are files in a folder of this app that you can open yourself.'
    : 'Notes are files that this app keeps to itself.'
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
