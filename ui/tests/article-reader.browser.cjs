// Run with Node 24 and Playwright available on NODE_PATH, e.g.
// NODE_PATH=/path/to/node_modules node ui/tests/article-reader.browser.cjs
// Set CHROME_PATH to use an installed Chrome instead of Playwright's Chromium.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('@playwright/test')

async function check() {
  const { build } = await import('vite')
  const root = path.resolve(__dirname, '..')
  const bundle = await build({
    root, configFile: false, logLevel: 'error',
    build: {
      write: false,
      lib: { entry: path.join(root, 'src/lib/article-export.ts'), name: 'publication', formats: ['iife'] },
    },
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 780 } })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    // Intercept the clipboard in both copies, leaving the system clipboard alone.
    await page.addInitScript(() => {
      document.execCommand = () => false
      Object.defineProperty(navigator, 'clipboard', { value: {
        async write([item]) {
          window.rich = await (await item.getType('text/html')).text()
          window.plain = await (await item.getType('text/plain')).text()
        },
      } })
    })
    let html = '<!doctype html>'
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
    await page.goto('https://omnimind.test/')
    await page.addScriptTag({ content: bundle[0].output[0].code })
    const result = await page.evaluate(async () => {
      const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      const doc = {
        title: '导出 </title><script>alert(1)</script>{{nonce}}', theme: 'paper', kind: 'article',
        body: ['第一段。', '## 第一节', '第二段 $E=mc^2$。', '![A](' + png + ')', '![B](' + png + ')',
          '> 问：晨光从哪里照进来？\n>\n> 答：从东窗照进来。', '## 第二节', '行内 ![C](' + png + ') 图片。', '<span id="strip" style="position:fixed" onclick="alert(1)">最后的文字</span>'].join('\n\n'),
      }
      const options = { mode: 'tap', includeHeading: false }
      return {
        html: await publication.standaloneArticle(doc, 'forest', options),
        copy: await publication.portableArticle(doc, 'forest', options),
        static: await publication.portableArticle(doc, 'forest', { ...options, mode: 'static' }),
      }
    })
    assert.match(result.copy, /animateTransform/)
    assert.match(result.copy, /scroll-snap-type/)
    assert.match(result.copy, /<math/)
    assert.doesNotMatch(result.copy, /<script|onclick|position:fixed|<h1/)
    assert.doesNotMatch(result.static, /animateTransform|scroll-snap-type/)
    assert.equal(result.static.match(/<img /g)?.length, 3)

    html = result.html
    await page.goto('https://omnimind.test/reader')
    assert.equal(await page.locator('script').count(), 1)
    assert.equal(await page.locator('#strip').count(), 1)
    assert.match(await page.title(), /<script>alert\(1\)<\/script>{{nonce}}$/)
    const graphic = page.locator('#strip svg')
    const firstCardOffset = () => graphic.evaluate(svg => svg.lastElementChild.getCTM().e)
    const start = await firstCardOffset()
    await graphic.click()
    await page.waitForFunction(x => document.querySelector('#strip svg').lastElementChild.getCTM().e > x + 100, start)
    await page.locator('#reset').click()
    assert.equal(await firstCardOffset(), start)
    const mask = page.locator('[data-question] svg')
    await mask.click()
    await page.waitForFunction(() => document.querySelector('[data-question] svg g').getCTM().a < .1)
    const group = page.locator('[data-photos]')
    assert.equal(await group.locator('img').count(), 2)
    assert.ok(await group.evaluate(el => el.scrollWidth > el.clientWidth))
    await group.locator('img').first().click()
    assert.equal(await page.locator('#large').getAttribute('alt'), 'A')
    await page.keyboard.press('ArrowRight')
    assert.equal(await page.locator('#large').getAttribute('alt'), 'B')
    await page.keyboard.press('Escape')
    await page.locator('summary').first().click()
    assert.equal(await group.isVisible(), false)
    await page.locator('#jump').selectOption('chapter-0')
    assert.ok(await group.isVisible())
    await page.locator('summary').last().click()
    await page.locator('#publish').click()
    await page.locator('[data-mode="static"]').click()
    await page.locator('[data-copy="article"]').click()
    await page.waitForFunction(() => window.rich && window.plain)
    const copy = await page.evaluate(() => ({ html: window.rich, text: window.plain }))
    assert.doesNotMatch(copy.html, /scroll-snap-type|<details|<script|<h1|<button|animateTransform/)
    assert.equal(copy.html.match(/<img /g)?.length, 3)
    assert.match(copy.html, /最后的文字/)
    assert.match(copy.html, /从东窗照进来/)
    assert.doesNotMatch(copy.html, /点按查看答案/)
    assert.match(copy.text, /最后的文字/)
    await page.locator('[data-mode="swipe"]').click()
    await page.locator('[data-copy="article"]').click()
    await page.waitForFunction(() => window.rich.includes('scroll-snap-type'))
    assert.ok(await group.isVisible())
    assert.match(await page.evaluate(() => window.rich), /滑动查看答案/)
    assert.deepEqual(errors, [])
    console.log('Verified reader, tap, swipe, galleries, zoom, chapters, script isolation and publishing copies.')
  } finally {
    await browser.close()
  }
}

check().catch(error => { console.error(error); process.exitCode = 1 })
