import assert from 'node:assert/strict'
import test from 'node:test'
import { articleInteraction, wechatImages } from '../src/lib/article-interaction.ts'

const cards = [
  { heading: '开篇', excerpt: '读者 & 作者' },
  { heading: '第二节', excerpt: '</text><script>oops</script>' },
]
const strip = mode => articleInteraction(cards, mode, '#333333', '#ffffff', '#222222')

test('tap and swipe copies contain the article highlights with no executable markup', () => {
  for (const mode of ['tap', 'swipe']) {
    const html = strip(mode)
    assert.match(html, /开篇/)
    assert.match(html, /读者 &amp; 作者/)
    assert.match(html, /第二节/)
    assert.match(html, /&lt;script&gt;/)
    assert.doesNotMatch(html, /<script|onclick=/)
  }
  assert.match(strip('tap'), /<animateTransform .*begin="click"/)
  assert.match(strip('swipe'), /scroll-snap-type:x mandatory/)
  assert.equal(strip('static'), '')
  assert.equal(articleInteraction([], 'tap', '', '', ''), '')
})

test('WeChat image binding preserves order, upgrades HTTPS and validates hosts', () => {
  assert.deepEqual(wechatImages('http://mmbiz.qpic.cn/test?a=1&b=2\nhttps://mmbiz.qlogo.cn/image', 2),
    ['https://mmbiz.qpic.cn/test?a=1&b=2', 'https://mmbiz.qlogo.cn/image'])
  assert.throws(() => wechatImages('https://mmbiz.qpic.cn/one', 2))
  for (const url of ['https://qpic.cn.evil.test/a', 'https://attacker@qpic.cn/foo', 'javascript:alert(1)', 'not-a-url']) {
    assert.throws(() => wechatImages(url, 1))
  }
})
