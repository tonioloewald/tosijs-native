// The test server: 127.0.0.1 only (the emulator reaches it as 10.0.2.2). Every request is
// appended to requests.log with its time, so a fetch made with nobody looking can be proven
// from this side too.
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

const logFile = join(import.meta.dir, 'requests.log')
let unread = 0
Bun.serve({
  hostname: '127.0.0.1',
  port: 8757,
  fetch(request) {
    unread++
    appendFileSync(
      logFile,
      `${new Date().toISOString()} ${request.method} ${
        new URL(request.url).pathname
      } origin=${request.headers.get('origin')} ua=${request.headers.get(
        'user-agent'
      )}\n`
    )
    return new Response(JSON.stringify({ unread, at: Date.now() }), {
      headers: {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
      },
    })
  },
})
console.log('listening on 127.0.0.1:8757')
