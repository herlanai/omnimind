// macOS integration test. This uses a synthetic image and the real Vision worker.
const assert = require('node:assert/strict')
const { expect } = require('@playwright/test')
const withGallery = require('./gallery-fixture.cjs')

withGallery(async ({ page, button, library, items }) => {
  await page.setViewportSize({ width: 1280, height: 880 })
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1680
    canvas.height = 920
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#1546be'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#ffffff'
    ctx.font = 'bold 126px PingFang SC'
    ctx.fillText('夏日音乐节', 132, 420)
    ctx.font = '64px Helvetica'
    ctx.fillText('Harbor Studio 2026', 140, 560)
    return canvas.toDataURL().split(',')[1]
  })
  await button('导入图片').click()
  await page.getByLabel('选择素材图片').setInputFiles([
    { name: '01.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
    { name: '02.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="#db3938"/><text x="25" y="130" font-size="28" fill="#fff">迎春花市</text></svg>') },
  ])
  await expect(items).toHaveCount(2)
  await library.getByRole('tab', { name: '全部素材' }).click()
  await expect(items).toHaveCount(2)
  await expect(library.getByText(/正在索引图片/)).toHaveCount(0, { timeout: 30000 })
  const search = library.getByLabel('搜索全部素材')
  await button('筛选素材').click()
  await button('蓝色').click()
  await expect(items).toHaveCount(1)
  await expect(items).toHaveAttribute('aria-label', '01.png')
  await button('PNG').click()
  await button('横图').click()
  await expect(search).toHaveValue('蓝色 PNG 横图')
  await search.fill('蓝色 SVG')
  await expect(items).toHaveCount(0)
  await search.fill('蓝色 PNG 夏日音乐节 1680×920')
  await expect(items).toHaveCount(1)
  await items.click()
  const preview = page.getByRole('dialog', { name: '预览图片' })
  await expect(preview).toContainText('PNG · 1680 × 920')
  await button('图片信息').click()
  await expect(preview).toContainText('Harbor Studio')
  await expect(preview).toContainText('夏日音乐节')
  await expect(preview).toContainText('蓝色')
  await page.keyboard.press('Escape')
  await search.fill('迎春 SVG 竖图')
  await expect(items).toHaveAttribute('aria-label', '02.svg')
  await search.fill('红色 Harbor')
  await expect(items).toHaveCount(0)
  await button('清空搜索').click()
  await expect(items).toHaveCount(2)
  for (const width of [236, 120, 380]) {
    await page.evaluate(w => document.querySelector('.studio').style.setProperty('--nav-preferred', w + 'px'), width)
    assert.ok(await library.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  }
  console.log('Verified Vision OCR, full resolution, color and format filters, SVG, details and resizing.')
}).catch(error => { console.error(error); process.exitCode = 1 })
