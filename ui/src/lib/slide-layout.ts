import type { Slide, SlideElement } from './studio'

function bodyImages(body: string) {
  const counts = new Map<string, number>()
  return Array.from(body.matchAll(/^!\[([^\]\n]*)\]\((\/generated-media\/([a-f0-9]{24})\.(?:png|jpeg|svg))\)[ \t]*$/gm), match => {
    const base = 'embedded-' + match[3]
    const n = counts.get(base) ?? 0
    counts.set(base, n + 1)
    return { id: n ? base + '-' + n : base, url: match[2]!, raw: match[0], start: match.index }
  })
}

export function slideElements(slide: Slide): SlideElement[] {
  const stored = new Map(slide.elements?.map((element) => [element.id, element]))
  const imageMatches = bodyImages(slide.body)
  let body = slide.body
  const generated = imageMatches.map(({ id, raw, url }, index): SlideElement => {
    body = body.replace(raw, '')
    const columns = Math.min(imageMatches.length, 3)
    const rows = Math.ceil(imageMatches.length / columns)
    return {
      id, kind: 'image', x: 6 + (index % columns) * (88 / columns), y: 43 + Math.floor(index / columns) * (45 / rows),
      w: 85 / columns, h: 43 / rows, ...stored.get(id), value: url,
    }
  })
  const cover = slide.layout === 'cover'
  const content: SlideElement[] = [
    { id: 'title', kind: 'title', x: 6, y: cover ? 24 : 15, w: 88, h: 23, ...stored.get('title'), value: slide.title },
    { id: 'body', kind: 'body', x: 6, y: cover && generated.length === 0 ? 53 : 40, w: 88, h: generated.length ? 18 : cover ? 35 : 48,
      ...stored.get('body'), value: body },
  ]
  if (body.trim() && generated.length) {
    for (const image of generated) {
      if (!stored.has(image.id)) { image.y = 60 + (image.y - 43) * .65; image.h *= .65 }
    }
  }
  return [
    ...content.filter((element) => element.value?.trim() || stored.has(element.id)),
    ...generated,
    ...(slide.elements ?? []).filter((element) => element.kind !== 'title' && element.kind !== 'body' && !element.id.startsWith('embedded-')),
  ]
}

export function deleteSlideElement(slide: Slide, element: SlideElement): Partial<Slide> {
  const elements = (slide.elements ?? []).filter(({ id }) => id !== element.id)
  if (element.kind === 'title') return { elements, title: '' }
  if (element.kind === 'body') return { elements, body: bodyImages(slide.body).map(image => image.raw).join('\n\n') }
  if (element.id.startsWith('embedded-')) {
    const images = bodyImages(slide.body)
    const match = images.find(item => item.id === element.id)
    if (!match) return { elements }
    const body = (slide.body.slice(0, match.start) + slide.body.slice(match.start + match.raw.length)).trim()
    // Removing one occurrence shifts the IDs of later copies of this image.
    const copies = images.filter(image => image.url === match.url)
    return { body, elements: elements.map(el => {
      const i = copies.findIndex(image => image.id === el.id)
      return i > 0 && copies[i]!.start > match.start ? { ...el, id: copies[i - 1]!.id } : el
    }) }
  }
  return { elements }
}

export function editSlideElement(slide: Slide, element: SlideElement, value: string): Partial<Slide> {
  if (element.kind === 'title') return { title: value.replace(/[\r\n]+/g, ' ') }
  if (element.kind === 'body') {
    return { body: [value, ...bodyImages(slide.body).map(image => image.raw)].filter(Boolean).join('\n\n') }
  }
  return moveSlideElement(slide, { ...element, value })
}

export function moveSlideElement(slide: Slide, element: SlideElement): Partial<Slide> {
  const next = { ...element }
  if (next.kind === 'title' || next.kind === 'body' || next.id.startsWith('embedded-')) delete next.value
  const elements = slide.elements ?? []
  return { elements: elements.some(({ id }) => id === next.id)
    ? elements.map((existing) => existing.id === next.id ? next : existing)
    : [...elements, next] }
}
