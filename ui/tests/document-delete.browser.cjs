const { expect } = require('@playwright/test')
const withGallery = require('./gallery-fixture.cjs')

withGallery(async ({ page, editor }) => {
  const rows = page.locator('.document-list .document-row:not(.create-in-project)')
  const title = page.locator('input.article-title')
  const saved = page.locator('.save-status')
  const empty = page.locator('.empty-project')
  const confirmation = page.getByRole('dialog', { name: '删除作品', exact: true })
  const article = '把注意力还给生活'
  const deck = '冬日编辑部 · 选题会'

  async function selectArticle(index, body) {
    await rows.nth(index).click()
    await expect(rows.nth(index)).toHaveAttribute('aria-current', 'page')
    await expect(editor).toContainText(body)
    await expect(page.getByRole('menu')).toHaveCount(0)
  }

  async function requestDelete(index, name, action = '删除') {
    await rows.nth(index).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    await expect(confirmation).toContainText(name)
    await confirmation.getByRole('button', { name: action, exact: true }).click()
    await expect(confirmation).toBeHidden()
  }

  await expect(rows).toHaveText([article, '周末散步地图', deck])
  await rows.nth(1).focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: '删除' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await selectArticle(1, '从旧桥出发')
  await title.fill(article)
  await expect(rows).toHaveText([article, article, deck])
  await expect(saved).toContainText('已保存到本机')
  await selectArticle(0, '早晨醒来')

  // Target the second duplicate so a lookup by title would delete the wrong article.
  await requestDelete(1, article, '取消')
  await expect(rows).toHaveText([article, article, deck])
  await expect(rows.first()).toHaveAttribute('aria-current', 'page')
  await expect(editor).toContainText('早晨醒来')
  // The UI must keep the work (and a retry path) if deletion is rejected.
  const calls = '**/omniweb/v1/call'
  const rejectDelete = async route => {
    const request = route.request().postDataJSON()
    if (request.method !== 'document.delete') return route.continue()
    await route.fulfill({ json: { v: 1, id: request.id, result: { value: false, error: '无法删除测试作品' } } })
  }
  await page.route(calls, rejectDelete)
  await rows.nth(1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除' }).click()
  await expect(confirmation).toContainText('第 2 项')
  await confirmation.getByRole('button', { name: '删除', exact: true }).click()
  await expect(confirmation.getByRole('alert')).toContainText('无法删除测试作品')
  await expect(rows).toHaveText([article, article, deck])
  await confirmation.getByRole('button', { name: '取消' }).click()
  await page.unroute(calls, rejectDelete)
  await requestDelete(1, article)
  await expect(rows).toHaveText([article, deck])
  await expect(rows.first()).toHaveAttribute('aria-current', 'page')
  await expect(editor).toContainText('早晨醒来')
  await page.reload()
  await expect(rows).toHaveText([article, deck])
  await expect(editor).toContainText('早晨醒来')

  await requestDelete(0, article)
  await expect(rows).toHaveText([deck])
  await expect(rows).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('input.deck-name')).toHaveValue(deck)
  await requestDelete(0, deck)
  await expect(empty).toContainText('慢一点研究所')
  await expect(rows).toHaveCount(0)
  await page.reload()
  await expect(empty).toContainText('慢一点研究所')
  await expect(rows).toHaveCount(0)

  await empty.getByRole('button', { name: '新建作品' }).click()
  await page.getByRole('dialog', { name: '新建作品' }).getByRole('button', { name: /Markdown 文章/ }).click()
  await title.fill('重新开始')
  await expect(rows).toHaveText(['重新开始'])
  await expect(saved).toContainText('已保存到本机')
  await page.reload()
  await expect(rows).toHaveText(['重新开始'])
  await expect(title).toHaveValue('重新开始')
  console.log('Verified article and deck deletion, cancellation, duplicate titles, selection, empty project and persistence.')
}).catch(error => { console.error(error); process.exitCode = 1 })
