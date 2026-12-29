import { Input } from '@/components/ui/liquid'
import { useState } from 'react'
import { ExternalLink, ArrowLeft } from 'lucide-react'
import { rpc } from '@/lib/studio'
import { Button } from '@/components/ui/button'

export type ArticlePage = { title: string; url: string; text: string; links: {url: string}[] | null }

export function ArticleBrowser({ initial, onAttach }: { initial: string; onAttach: (page: ArticlePage) => void }) {
  const [address, setAddress] = useState(initial)
  const [history, setHistory] = useState<ArticlePage[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const page = history.at(-1)
  const url = /^https?:\/\//i.test(address.trim()) ? address.trim() : 'https://' + address.trim()

  async function visit(target: string) {
    setLoading(true)
    setError('')
    setAddress(target)
    try {
      const next = await rpc<ArticlePage>('browser.read', { url: target })
      setHistory(previous => [...previous.slice(-9), next])
      setAddress(next.url)
    } catch (e) { setError(String(e)) }
    finally { setLoading(false) }
  }

  return <section className="article-browser">
    <form className="browser-address-bar" onSubmit={event => {
      event.preventDefault()
      if (!loading && address.trim()) void visit(url)
    }}>
      <Button className="browser-back" size="icon" variant="ghost" type="button" aria-label="后退" disabled={loading || history.length < 2} onClick={() => {
        const previous = history.at(-2)
        if (!previous) return
        setAddress(previous.url)
        setHistory(history.slice(0, -1))
        setError('')
      }}><ArrowLeft size={15}/></Button>
      <Input className="web-address" aria-label="网页地址" placeholder="粘贴文章链接" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={address} onChange={event => setAddress(event.target.value)} />
      <Button className="browser-read" size="sm" disabled={loading || !address.trim()} type="submit">{loading ? '读取中' : '读取'}</Button>
      <Button className="browser-external" type="button" variant="ghost" size="icon" title="用系统浏览器打开" aria-label="用系统浏览器打开" disabled={!address.trim()}
        onClick={() => rpc('browser.open', {url}).catch(e => setError(String(e)))}><ExternalLink size={15}/></Button>
    </form>
    {error && <p role="alert" className="chat-error">{error}</p>}
    {page && !loading && !error && <>
      <h3>{page.title}</h3>
      <Button size="sm" variant="outline" onClick={() => onAttach(page)}>引用正文 · {page.text.length} 字</Button>
      <p>{page.text}</p>
      {!!page.links?.length && <details><summary>页面链接</summary>
        {page.links.map(link => <button type="button" key={link.url} onClick={() => visit(link.url)}>{link.url}</button>)}
      </details>}
    </>}
  </section>
}
