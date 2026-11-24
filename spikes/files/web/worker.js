// A classic worker fetching a CDN URL: the page's fetch wrapper does not exist in here.
onmessage = async () => {
  try {
    const r = await fetch('https://cdn.example.net/assets/data.json')
    postMessage({ ok: r.ok, json: await r.json() })
  } catch (e) {
    postMessage({ ok: false, error: String(e) })
  }
}
