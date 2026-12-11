import type { Doc, Message, Slide } from './studio'

export type Revision = Pick<Message, 'id' | 'target' | 'base' | 'proposal' | 'slide' | 'text'> & { live?: boolean }

export function deckMarkdown(slides: Slide[]) {
  return slides.map((slide) => '## ' + (slide.title.replaceAll('\n', ' ').trim() || '未命名页面') + '\n' + slide.body.trim()).join('\n\n')
}

export function slideMarkdown(slide: Slide) { return slide.title + '\n' + slide.body }

export function revisionBase(doc: Doc, target: Revision['target'], slide: number) {
  if (target === 'deck') return deckMarkdown(doc.slides)
  if (target === 'slide') return doc.slides[slide] ? slideMarkdown(doc.slides[slide]) : undefined
  return doc.body
}

export function revisionMatches(doc: Doc, revision: Revision) {
  if (revision.target === 'selection') {
    if (!revision.base) return false
    const start = doc.body.indexOf(revision.base)
    return start >= 0 && doc.body.indexOf(revision.base, start + revision.base.length) < 0
  }
  return revisionBase(doc, revision.target, revision.slide) === (revision.base ?? '')
}

function parseDeck(text: string, original: Slide[]) {
  return Array.from(text.matchAll(/^## ([^\n]+)(?:\n|$)([\s\S]*?)(?=^## |(?![\s\S]))/gm),
    (item, index): Slide => ({
      title: item[1]?.trim() || '',
      body: item[2]?.trim() || '',
      layout: original[index]?.layout || 'list',
      elements: original[index]?.elements,
    }))
}

export function revisionDraft(doc: Doc, revision: Revision): Doc {
  const proposed = revision.proposal
  if (!proposed) return doc
  switch (revision.target) {
    case 'article': return { ...doc, body: proposed }
    case 'selection': {
      if (!revision.base || !revisionMatches(doc, revision)) return doc
      return { ...doc, body: doc.body.replace(revision.base, () => proposed) }
    }
    case 'deck': {
      const slides = parseDeck(proposed, doc.slides)
      return slides.length ? { ...doc, slides } : doc
    }
    case 'slide': {
      const firstBreak = proposed.indexOf('\n')
      const title = firstBreak < 0 ? proposed : proposed.slice(0, firstBreak)
      return {
        ...doc, slides: doc.slides.map((slide, index) => index === revision.slide
          ? { ...slide, title, body: firstBreak < 0 ? (revision.live ? slide.body : '') : proposed.slice(firstBreak + 1) } : slide),
      }
    }
    default: return doc
  }
}
