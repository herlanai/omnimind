import type { ArticleDesign } from './article-layout'
import type { Interaction } from './article-interaction'

// Store questions as ordinary Markdown blockquotes so they survive a round
// trip through Tiptap and remain readable in plain text and static exports.
export function articleQuestions(body: HTMLElement) {
  const questions: { quote: Element; question: string; answer: string }[] = []
  for (const quote of body.querySelectorAll('blockquote')) {
    if (quote.querySelector(':not(p,br)')) continue
    const lines = Array.from(quote.children, p => p.textContent?.trim()).join('\n')
    const match = /^问[：:]\s*([^\n]+)\n+\s*答[：:]\s*([^\n]+)$/.exec(lines)
    if (!match || !match[1]?.trim() || !match[2]?.trim()) continue
    questions.push({ quote, question: match[1].trim(), answer: match[2].trim() })
  }
  return questions
}

export function questionHTML(question: string, answer: string, mode: Interaction, accent: string, paper: string, design?: ArticleDesign) {
  const root = document.createElement('section')
  root.style.cssText = 'margin:22px 0;font-size:16px;line-height:1.7;overflow-wrap:anywhere;'
  const front = document.createElement('p')
  const back = document.createElement('p')
  front.textContent = '问：' + question
  back.textContent = '答：' + answer
  front.style.cssText = 'font-weight:600;color:' + accent + ';margin:0 0 10px'
  back.style.cssText = 'padding:14px 16px;margin:0;background:rgba(128,128,128,.09);border-radius:13px'
  if (design) {
    root.style.fontSize = design.fontSize + 'px'
    root.style.lineHeight = String(design.lineHeight)
    back.style.background = design.surface
    back.style.color = design.ink
  }
  root.append(front, back)
  if (mode === 'swipe') {
    root.style.cssText += ';overflow-x:auto;scroll-snap-type:x mandatory;white-space:nowrap;-webkit-overflow-scrolling:touch'
    root.tabIndex = 0
    for (const p of [front, back]) {
      p.style.cssText += ';display:inline-block;vertical-align:top;white-space:normal;scroll-snap-align:start;box-sizing:border-box;width:95%;margin:0 10px 0 0;padding:16px;border:1px solid ' + accent + ';border-radius:13px'
    }
    const hint = document.createElement('small')
    hint.style.cssText = 'display:block;margin-top:14px;font-weight:400'
    hint.textContent = '滑动查看答案 →'
    front.append(hint)
  } else if (mode === 'tap') {
    // Keep the real answer in the document. If an editor removes the SVG,
    // readers still get the complete question and answer.
    const reveal = document.createElement('section')
    reveal.style.cssText = 'display:grid;grid-template-columns:minmax(0,1fr);overflow:hidden;border-radius:13px'
    back.style.gridArea = '1 / 1'
    const mask = document.createElement('section')
    mask.style.cssText = 'grid-area:1 / 1;align-self:stretch;contain:size;min-height:56px;line-height:0;overflow:hidden'
    mask.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" aria-label="点按查看答案" width="100%" height="100%" style="display:block;cursor:pointer;overflow:hidden;user-select:none">
      <g><animateTransform attributeName="transform" type="scale" from="1 1" to="0 1" begin="click" dur=".22s" fill="freeze" restart="never"/>
      <rect width="100%" height="100%" rx="12" fill="${accent}"/>
      <text x="50%" y="50%" dy=".35em" text-anchor="middle" fill="${paper}" font-size="15" letter-spacing="1">点按查看答案　→</text></g>
    </svg>`
    reveal.append(back, mask)
    root.append(reveal)
  }
  return root.outerHTML
}
