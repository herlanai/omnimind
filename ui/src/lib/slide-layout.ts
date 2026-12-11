import type { Slide, SlideElement } from './studio'

function bodyImages(body: string) {
  return Array.from(body.matchAll(/^!\[([^\]\n]*)\]\((\/generated-media\/([a-f0-9]{24})\.(?:png|jpeg))\)[ \t]*$/gm))
}

export function slideElements(slide: Slide): SlideElement[] {
  const stored = new Map(slide.elements?.map((element) => [element.id, element]))
  const imageMatches = new Map(bodyImages(slide.body).map((match) => [match[3], match]))
  let body = slide.body
  const generated = Array.from(imageMatches, ([id, match], index): SlideElement => {
    body = body.replace(match[0], '')
    const key = 'embedded-' + id
    const columns = Math.min(imageMatches.size, 3)
    const rows = Math.ceil(imageMatches.size / columns)
    return {
      id: key, kind: 'image', x: 6 + (index % columns) * (88 / columns), y: 43 + Math.floor(index / columns) * (45 / rows),
      w: 85 / columns, h: 43 / rows, ...stored.get(key), value: match[2],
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
  if (element.kind === 'body') return { elements, body: bodyImages(slide.body).map((match) => match[0]).join('\n\n') }
  if (element.id.startsWith('embedded-')) {
    const match = bodyImages(slide.body).find((item) => 'embedded-' + item[3] === element.id)
    return { elements, body: match ? slide.body.replaceAll(match[0], '').trim() : slide.body }
  }
  return { elements }
}

export function editSlideElement(slide: Slide, element: SlideElement, value: string): Partial<Slide> {
  if (element.kind === 'title') return { title: value.replace(/[\r\n]+/g, ' ') }
  if (element.kind === 'body') {
    return { body: [value, ...bodyImages(slide.body).map((match) => match[0])].filter(Boolean).join('\n\n') }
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
