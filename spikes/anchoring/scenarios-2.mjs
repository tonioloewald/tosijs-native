// Playwright from wherever it is installed: PLAYWRIGHT=/path/to/playwright/index.mjs
const { webkit } = await import(process.env.PLAYWRIGHT ?? 'playwright')
import { readFileSync } from 'node:fs'
const lib = readFileSync(new URL('./anchor.js', import.meta.url), 'utf8')
const blocks = Array.from({length:50},(_, i)=> i === 20
  ? `<div class=b id=box style="height:500px;overflow-y:auto">${Array.from({length:30},(_, j)=>`<div style="height:60px">inner ${j}</div>`).join('')}</div>`
  : i === 30
  ? `<div class=b id=vlist><div class="virtual-list-padding" id=vtop style="height:200px"></div>${Array.from({length:10},(_, j)=>`<div style="height:${40 + (j%3)*30}px">row ${j}</div>`).join('')}<div class="virtual-list-padding" style="height:400px"></div></div>`
  : `<div class=b id=b${i} style="height:60px"><span>block ${i}</span></div>`).join('')
const html = `<div id=s style="height:400px;overflow:auto;overflow-anchor:none"><p id=t style="margin:0;height:20px">title</p><div id=root>${blocks}</div></div>`
const b = await webkit.launch(); const p = await b.newPage(); await p.setContent(html); await p.addScriptTag({ content: lib })
const frames = (n = 2) => p.evaluate((n) => new Promise(async (r) => { for (let i = 0; i < n; i++) await new Promise(q => requestAnimationFrame(q)); r() }), n)
await p.evaluate(() => {
  const s = document.getElementById('s'); window.writes = 0
  s.addEventListener('anchor', () => window.writes++)
  window.anch = window.A.anchorScroll(s, () => [document.getElementById('t'), document.getElementById('root')], { always: true })
  window.anch.watch([document.getElementById('t'), document.getElementById('root')])
})
const run = async (name, setup, change, expect) => {
  await p.evaluate(setup); await frames(); await p.evaluate(() => { window.anch.pick(); window.writes = 0 })
  const before = await p.evaluate(() => document.getElementById('s').scrollTop)
  await p.evaluate(change); await frames(3)
  const [after, writes] = await p.evaluate(() => [document.getElementById('s').scrollTop, window.writes])
  console.log((after - before === expect ? 'ok  ' : 'FAIL'), name, `scrolled ${before} → ${after} (want +${expect}), ${writes} writes`)
}
const boxTop = await p.evaluate(() => document.getElementById('box').offsetTop)
await run('a box that scrolls itself, cut by the top and scrolled 300 inside; a block below the screen grows', () => {
  const s = document.getElementById('s'); s.scrollTop = document.getElementById('box').offsetTop - s.offsetTop + 100
}, async () => { document.getElementById('box').scrollTop = 300; await new Promise(r => requestAnimationFrame(r)); document.getElementById('b45').style.height = '200px' }, 0)
await run('a virtual list cut by the top, a row on screen: its top spacer shrinks as it spreads (no writes)', () => {
  const s = document.getElementById('s'); s.scrollTop = document.getElementById('vlist').offsetTop - s.offsetTop + 250
}, () => { document.getElementById('vtop').style.height = '120px' }, 0)
await run('a block above the virtual list grows by 50', () => {
  const s = document.getElementById('s'); s.scrollTop = document.getElementById('vlist').offsetTop - s.offsetTop + 150
}, () => { document.getElementById('b25').style.height = '110px' }, 50)
await run('a block above grows by 100 (still)', () => { document.getElementById('s').scrollTop = 600 }, () => { document.getElementById('b2').style.height = '160px' }, 100)
await run('paused (a smooth scroll to the top under way): nothing moves', () => { document.getElementById('s').scrollTop = 700 }, () => { window.anch.pause(1000); document.getElementById('b3').style.height = '160px' }, 0)
await b.close()
