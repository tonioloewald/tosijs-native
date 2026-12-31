// The web fallback's net.text, with no network: what it says of text the page has already.
import { afterEach, expect, test } from 'bun:test'
import { webBridge } from './web.tjs'

const real = globalThis.fetch
afterEach(() => {
  globalThis.fetch = real
})
const url = 'https://feeds.example.com/show.xml'
const serve = (text: string, status = 200) => {
  globalThis.fetch = (async () => new Response(text, { status })) as any
}

test('text read again with its mark is "same", and sent again once it has changed', async () => {
  const bridge = webBridge({ network: ['https://'] })
  serve('<rss>one</rss>')
  const first = await bridge.call('net.text', { url })
  expect(first).toMatchObject({ status: 'ok', text: '<rss>one</rss>' })
  const again = await bridge.call('net.text', { url, have: first.mark })
  expect(again).toEqual({ status: 'same', mark: first.mark })
  // As long, and one letter different.
  serve('<rss>onf</rss>')
  const changed = await bridge.call('net.text', { url, have: first.mark })
  expect(changed).toMatchObject({ status: 'ok', text: '<rss>onf</rss>' })
  expect(changed.mark).not.toBe(first.mark)
})

test('a page that is not there has no mark, and is never "same"', async () => {
  const bridge = webBridge({ network: ['https://'] })
  serve('gone', 404)
  const first = await bridge.call('net.text', { url })
  expect(first).toMatchObject({ status: 'ok', code: 404, mark: null })
  expect(await bridge.call('net.text', { url, have: 'gone' })).toMatchObject({
    status: 'ok',
    code: 404,
  })
})
