// Playwright from wherever it is installed: PLAYWRIGHT=/path/to/playwright/index.mjs
const { webkit } = await import(process.env.PLAYWRIGHT ?? 'playwright')
import { readFileSync } from 'node:fs'
const lib = readFileSync(new URL('./anchor.js', import.meta.url), 'utf8')
const html = `<div id=s style="height:400px;overflow:auto;overflow-anchor:none"><p id=t style="margin:0;height:20px">title</p><div id=root>${Array.from({length:50},(_, i)=>`<div class=b id=b${i} style="height:60px"><span>block ${i}</span></div>`).join('')}</div></div>`
const b = await webkit.launch(); const p = await b.newPage(); await p.setContent(html); await p.addScriptTag({ content: lib })
const frames = (n = 2) => p.evaluate((n) => new Promise(async (r) => { for (let i = 0; i < n; i++) await new Promise(q => requestAnimationFrame(q)); r() }), n)
await p.evaluate(() => {
  const s = document.getElementById('s')
  window.anch = (window.A.anchorScroll ?? window.A.default?.anchorScroll)(s, () => [document.getElementById('t'), document.getElementById('root')], { always: true })
  window.anch.watch([document.getElementById('t'), document.getElementById('root')])
})
const run = async (name, setup, change, expect) => {
  await p.evaluate(setup); await frames(); await p.evaluate(() => window.anch.pick())
  const before = await p.evaluate(() => document.getElementById('s').scrollTop)
  await p.evaluate(change); await frames(3)
  const after = await p.evaluate(() => document.getElementById('s').scrollTop)
  console.log((after - before === expect ? 'ok  ' : 'FAIL'), name, `scrolled ${before} → ${after} (want +${expect})`)
}
await run('a block above grows by 100', () => { document.getElementById('s').scrollTop = 600 }, () => { document.getElementById('b2').style.height = '160px' }, 100)
await run('the title above the content grows by 30', () => { document.getElementById('s').scrollTop = 600 }, () => { document.getElementById('t').style.height = '50px' }, 30)
await run('a block below the screen grows: nothing moves', () => { document.getElementById('s').scrollTop = 600 }, () => { document.getElementById('b40').style.height = '200px' }, 0)
await run('at the top, what arrives above pushes down', () => { document.getElementById('s').scrollTop = 0 }, () => { document.getElementById('b0').style.height = '120px' }, 0)
await run('a block above is removed (−60)', () => { document.getElementById('s').scrollTop = 900 }, () => { document.getElementById('b1').remove() }, -60)
await run('the anchor itself is redrawn (replaced) while a block above grows by 40', () => { document.getElementById('s').scrollTop = 900 }, () => {
  const s = document.getElementById('s'); const top = s.getBoundingClientRect().top
  const onScreen = [...document.querySelectorAll('.b')].find(el => el.getBoundingClientRect().top >= top)
  onScreen.replaceWith(onScreen.cloneNode(true)); document.getElementById('b3').style.height = '100px' }, 40)
await run('a block straddling the top grows inside, above what is on screen', () => { document.getElementById('s').scrollTop = 1000 + 30 }, () => {
  const s = document.getElementById('s'); const top = s.getBoundingClientRect().top
  const cut = [...document.querySelectorAll('.b')].find(el => el.getBoundingClientRect().bottom > top); cut.style.height = '90px' }, 0)
await b.close()
