// Run after npm run build with Playwright available on NODE_PATH. The test
// owns its preview process and never connects to an existing workspace.
const { chromium } = require('@playwright/test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')

module.exports = async function withGallery(check) {
  const root = path.resolve(__dirname, '../..')
  const binary = process.env.OMNIMIND_BINARY || path.join(root, 'build/omnimind')
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'omnimind-gallery-'))
  const app = spawn(binary, ['-preview', '-data', data])
  const exited = once(app, 'close').catch(() => {})
  let browser
  try {
    const ready = once(app.stderr, 'data')
    await once(app, 'spawn')
    const [log] = await ready
    assert.match(String(log), /http:\/\/127\.0\.0\.1:7331/, String(log))
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
    const page = await browser.newPage({ viewport: { width: 940, height: 660 } })
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto('http://127.0.0.1:7331')
    const button = name => page.getByRole('button', { name, exact: true })
    const editor = page.locator('.ProseMirror').first()
    const library = page.locator('.sidebar-media')
    const items = library.locator('.media-item')
    await editor.waitFor()
    await check({ page, root, button, editor, library, items })
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    app.kill()
    await exited
    await fs.rm(data, { recursive: true, force: true })
  }
}
