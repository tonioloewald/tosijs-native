// Playwright from wherever it is installed: PLAYWRIGHT=/path/to/playwright/index.mjs
const { webkit, chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright')
const html = `<x-page id=host><p id=a style="margin:0">top</p>${Array.from({length:50},(_, i)=>`<div style="height:60px">block ${i}</div>`).join('')}</x-page>
<script>customElements.define('x-page', class extends HTMLElement { constructor(){ super(); this.attachShadow({mode:'open'}).innerHTML = '<div part=scroller style="height:400px;overflow:auto"><slot></slot></div>' } })</script>`
for (const [name, type] of [['webkit', webkit], ['chromium', chromium]]) {
  const b = await type.launch(); const p = await b.newPage(); await p.setContent(html)
  const r = await p.evaluate(async () => {
    const s = document.getElementById('host').shadowRoot.querySelector('[part=scroller]'); s.scrollTop = 600
    await new Promise(r => requestAnimationFrame(r))
    const before = s.scrollTop
    document.getElementById('a').style.height = '120px'
    await new Promise(r => requestAnimationFrame(r)); await new Promise(r => requestAnimationFrame(r))
    return { before, after: s.scrollTop }
  })
  console.log(name, 'shadow scroller + slot', JSON.stringify(r))
  await b.close()
}
