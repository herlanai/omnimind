export type ArticleLayout = {
  name: string
  paper: string
  ink: string
  accent: string
  font: 'serif' | 'sans'
  heading: 'line' | 'bar' | 'panel' | 'center' | 'plain'
  quote: 'line' | 'panel' | 'center'
  titleAlign: 'left' | 'center'
  lead: 'plain' | 'accent' | 'panel'
  fontSize: number
  lineHeight: number
  paragraphGap: number
  imageRadius: number
}

const fields: (keyof ArticleLayout)[] = [
  'name', 'paper', 'ink', 'accent', 'font', 'heading', 'quote', 'titleAlign',
  'lead', 'fontSize', 'lineHeight', 'paragraphGap', 'imageRadius',
]

function channel(hex: string, offset: number) {
  return parseInt(hex.slice(offset, offset + 2), 16)
}

function blend(base: string, target: string, amount: number) {
  return '#' + [1, 3, 5].map(offset => {
    const n = channel(base, offset) * (1 - amount) + channel(target, offset) * amount
    return Math.round(n).toString(16).padStart(2, '0')
  }).join('').toUpperCase()
}

// Relative luminance in linear sRGB. Use the normal-text threshold even for
// headings because the same accent also appears in captions and small labels.
function luminance(hex: string) {
  function linear(offset: number) {
    const value = channel(hex, offset) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5)
}

function contrast(a: string, b: string) {
  const x = luminance(a), y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

function readable(text: string, paper: string) {
  if (contrast(text, paper) >= 4.5) return text
  const target = contrast('#FFFFFF', paper) > contrast('#000000', paper) ? '#FFFFFF' : '#000000'
  for (let i = 1; i < 100; i++) {
    const adjusted = blend(text, target, i / 100)
    if (contrast(adjusted, paper) >= 4.5) return adjusted
  }
  return target
}

function invalid(field: string): never {
  throw new Error(`AI 版式的${field}无效，请重新生成`)
}

// Never interpret a model's output as CSS. Validate even previously saved
// layouts at the point of rendering, and copy only known scalar properties.
export function normalizeArticleLayout(value: unknown): ArticleLayout {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('格式')
  const data = value as Record<string, unknown>
  if (Object.keys(data).length !== fields.length || fields.some(key => !Object.hasOwn(data, key))) invalid('字段')
  const name = data.name
  if (typeof name !== 'string' || !/^[\p{Script=Han}A-Za-z0-9 ·-]{1,12}$/u.test(name.trim())) invalid('名称')
  function color(key: string) {
    const hex = data[key]
    if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) invalid('颜色')
    return hex.toUpperCase()
  }
  function choice<const T extends string>(key: string, values: T[]) {
    const result = values.find(item => item === data[key])
    if (!result) invalid('样式')
    return result
  }
  function number(key: string, min: number, max: number, integer = false) {
    const n = data[key]
    if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) invalid('尺寸')
    return n
  }
  const paper = color('paper')
  return {
    name: name.trim(), paper,
    ink: readable(color('ink'), paper),
    accent: readable(color('accent'), paper),
    font: choice('font', ['serif', 'sans']),
    heading: choice('heading', ['line', 'bar', 'panel', 'center', 'plain']),
    quote: choice('quote', ['line', 'panel', 'center']),
    titleAlign: choice('titleAlign', ['left', 'center']),
    lead: choice('lead', ['plain', 'accent', 'panel']),
    fontSize: number('fontSize', 15, 18, true),
    lineHeight: number('lineHeight', 1.6, 2.2),
    paragraphGap: number('paragraphGap', 0.7, 1.8),
    imageRadius: number('imageRadius', 0, 20, true),
  }
}

export function articleDesign(value: unknown) {
  const layout = normalizeArticleLayout(value)
  const { ink, accent, paper } = layout
  // Tint panels only as far as both body text and links remain readable.
  let surface = paper
  for (let i = 9; i > 0; i--) {
    const tint = blend(paper, accent, i / 100)
    if (contrast(ink, tint) >= 4.5 && contrast(accent, tint) >= 4.5) {
      surface = tint
      break
    }
  }
  return {
    ...layout, surface, divider: blend(paper, accent, .35),
    family: layout.font === 'serif' ? 'Georgia,Songti SC,STSong,serif' : '-apple-system,PingFang SC,Microsoft YaHei,sans-serif',
  }
}

export type ArticleDesign = ReturnType<typeof articleDesign>
