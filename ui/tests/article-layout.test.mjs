import assert from 'node:assert/strict'
import test from 'node:test'
import { articleDesign, normalizeArticleLayout } from '../src/lib/article-layout.ts'

const layout = {
  name: '山林读本', paper: '#F7FCF8', ink: '#202924', accent: '#235740', font: 'serif',
  heading: 'bar', quote: 'center', titleAlign: 'left', lead: 'accent',
  fontSize: 17, lineHeight: 1.9, paragraphGap: 1.2, imageRadius: 12,
}

test('valid layouts retain their values and layout bounds are inclusive', () => {
  assert.deepEqual(normalizeArticleLayout(layout), layout)
  for (const bounds of [
    { fontSize: 15, lineHeight: 1.6, paragraphGap: 0.7, imageRadius: 0 },
    { fontSize: 18, lineHeight: 2.2, paragraphGap: 1.8, imageRadius: 20 },
  ]) {
    const value = { ...layout, ...bounds }
    assert.deepEqual(normalizeArticleLayout(value), value)
  }
})

test('invalid model output cannot supply styles, extra properties or invalid measurements', () => {
  const bad = [
    { name: ' ' }, { name: '1234567890123' }, { name: '<a>' }, { style: 'position:fixed' },
    { font: 'url(test)' }, { titleAlign: 'left;color:red' }, { heading: 'toString' },
    { ink: '#333' }, { accent: '#fff123;opacity:0' }, { paper: 'url(https://example.test/)' },
    { quote: ['center'] }, { lead: undefined }, { lineHeight: NaN }, { paragraphGap: Infinity },
    { fontSize: '17' }, { fontSize: 16.5 }, { fontSize: 19 }, { imageRadius: -1 }, { imageRadius: 9.2 },
    { paragraphGap: 1.85 }, { lineHeight: 1.55 },
  ]
  for (const value of [null, {}, [], 'test', ...bad.map(delta => ({ ...layout, ...delta }))]) {
    assert.throws(() => normalizeArticleLayout(value), /版式/)
  }
})

function luminance(color) {
  const [r, g, b] = color.slice(1).match(/../g).map(c => {
    const n = parseInt(c, 16) / 255
    return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4
  })
  return .2126 * r + .7152 * g + .0722 * b
}

test('ink and accent reach 4.5 contrast on paper and shaded cards, even with a low-contrast palette', () => {
  for (const paper of ['#000000', '#102130', '#757575', '#777777', '#808080', '#FFFFFF', '#FFAA00', '#19B4E2']) {
    const colors = { ...layout, paper, ink: paper, accent: '#808080' }
    const normalized = normalizeArticleLayout(colors)
    assert.deepEqual(normalizeArticleLayout(normalized), normalized)
    const design = articleDesign(colors)
    assert.equal(design.paper, paper)
    for (const bg of [design.paper, design.surface]) {
      for (const fg of [design.ink, design.accent]) {
        const [low, high] = [luminance(bg), luminance(fg)].sort((a, b) => a - b)
        assert.ok((high + .05) / (low + .05) >= 4.5, [fg, bg].join(' / '))
      }
    }
  }
})
