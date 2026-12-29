// Run like article-reader.browser.cjs with @playwright/test available on NODE_PATH.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('@playwright/test')

async function check() {
  const { build } = await import('vite')
  const root = path.resolve(__dirname, '..')
  const bundle = await build({
    root, configFile: false, logLevel: 'error',
    build: { write: false, lib: { entry: path.join(root, 'src/lib/article-export.ts'), name: 'publication', formats: ['iife'] } },
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  try {
    const page = await browser.newPage({ viewport: { width: 420, height: 980 } })
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
    await page.goto('https://omnimind.test/')
    await page.addScriptTag({ content: bundle[0].output[0].code })
    const result = await page.evaluate(async () => {
      const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      const doc = Object.freeze({
        title: '一座城市的清晨', theme: 'paper',
        body: ['六点半的老街，第一家面馆支起了遮阳棚。', '## 从东窗照进来的光', '窗台上是昨夜摊开的笔记本，最后一行写着 $E=mc^2$。',
          '> 在河对岸，卖花的人刚刚停好自行车。', '> 问：光从哪来？\n>\n> 答：从东窗。', '![相片](' + png + ')', '![河岸](' + png + ')'].join('\n\n'),
      })
      const aiLayout = {
        name: '夜读', paper: '#132334', ink: '#ECECE5', accent: '#F4C983', font: 'serif', heading: 'bar', quote: 'center',
        titleAlign: 'center', lead: 'panel', fontSize: 17, lineHeight: 1.9, paragraphGap: 1.2, imageRadius: 8,
      }
      const options = { mode: 'tap', includeHeading: true, aiLayout }
      const check = markup => {
        const body = new DOMParser().parseFromString(markup, 'text/html').body
        const article = body.querySelector('main > section') || body.firstElementChild
        return {
          size: article.style.fontSize, spacing: article.style.lineHeight,
          alignment: article.querySelector('h1').style.textAlign,
          lead: article.querySelector('p').style.backgroundColor,
          heading: article.querySelector('h2').style.borderLeftWidth,
          quote: article.querySelector('blockquote').style.textAlign,
          radius: article.querySelector('img').style.borderRadius,
          math: article.querySelectorAll('math').length,
          cards: article.querySelectorAll('svg').length,
        }
      }
      const preview = publication.articlePreview(doc, 'ai', options).html
      const copy = await publication.portableArticle(doc, 'ai', options)
      const html = await publication.standaloneArticle(doc, 'ai', options)
      const preset = publication.articlePreview(doc, 'forest', options).html
      let rejected = false
      try {
        publication.articlePreview(doc, 'ai', { ...options, aiLayout: { ...aiLayout, paper: 'url(evil)' } })
      } catch { rejected = true }
      document.body.innerHTML = preview
      return { preview: check(preview), copy: check(copy), html: check(html), preset: check(preset), rejected }
    })
    assert.deepEqual(result.preview, result.copy)
    assert.deepEqual(result.preview, result.html)
    assert.ok(result.preview.lead && result.rejected)
    assert.deepEqual(result.preview, {
      size: '17px', spacing: '1.9', alignment: 'center', lead: result.preview.lead,
      heading: '4px', quote: 'center', radius: '8px', math: 1, cards: 2,
    })
    assert.equal(result.preset.size, '16px')
    assert.equal(result.preset.alignment, '')
    if (process.env.LAYOUT_SCREENSHOT) await page.screenshot({ path: process.env.LAYOUT_SCREENSHOT })
    console.log('Verified AI layout parity across preview, copy and HTML, preset isolation and invalid color rejection.')
  } finally {
    await browser.close()
  }
}

check().catch(error => { console.error(error); process.exitCode = 1 })
