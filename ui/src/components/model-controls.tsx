import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { rpc } from '@/lib/studio'

export type ModelChoice = { model: string; effort: string }
type Catalog = {
  models: { id: string; name: string; efforts?: string[] }[]
  efforts?: string[]
}

export const effortLabels: Record<string, string> = { '': '默认', low: '低', medium: '中', high: '高' }
const levels = ['', 'low', 'medium', 'high']

export function preference(key: string) {
  try { return localStorage.getItem('omnimind.ai.' + key) || '' } catch { return '' }
}

export function remember(key: string, value: string) {
  try { localStorage.setItem('omnimind.ai.' + key, value) } catch { /* Session state still works. */ }
}

export function useModelChoice(agent: string) {
  const [catalog, setCatalog] = useState<{ agent: string; data: Catalog; failed?: boolean }>()
  const [choices, setChoices] = useState<Record<string, ModelChoice>>({})
  useEffect(() => {
    if (!agent) return
    const controller = new AbortController()
    rpc<Catalog>('agent.models', { agent }, controller.signal).then(data => {
      if (!controller.signal.aborted) setCatalog({ agent, data })
    }).catch(() => {
      if (!controller.signal.aborted) setCatalog({ agent, data: { models: [] }, failed: true })
    })
    return () => controller.abort()
  }, [agent])

  const active = catalog?.agent === agent ? catalog : undefined
  const models = active?.data.models ?? []
  const saved = choices[agent] ?? { model: preference(agent + '.model'), effort: preference(agent + '.effort') }
  const selected = models.find(item => item.id === saved.model)
  const supported = selected ? selected.efforts : active?.data.efforts
  const effort = supported?.includes(saved.effort) ? saved.effort : ''
  const choice = { model: saved.model, effort }

  function update(next: ModelChoice) {
    setChoices(previous => ({ ...previous, [agent]: next }))
    remember(agent + '.model', next.model)
    remember(agent + '.effort', next.effort)
  }

  const valid = !choice.model || /^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,127}$/.test(choice.model)
  return { choice, models, supported, update, valid, loading: !!agent && !active, failed: active?.failed }
}

export function ModelControls({ settings }: { settings: ReturnType<typeof useModelChoice> }) {
  const { choice, models, supported, update, loading, failed, valid } = settings
  const [custom, setCustom] = useState(false)
  const manual = custom || !!choice.model && !models.some(item => item.id === choice.model)
  if (loading) return <div className="model-loading" role="status">正在读取模型…</div>
  return <>
    <div className="model-controls">
      <label className="composer-select">
        <select aria-label="模型" title={choice.model || '使用 CLI 默认模型'} value={manual ? '*' : choice.model}
          onChange={event => {
            const model = event.currentTarget.value
            setCustom(model === '*')
            update({ ...choice, model: model === '*' ? '' : model })
          }}>
          <option value="">默认模型</option>
          {models.map(item => <option value={item.id} key={item.id}>{item.name || item.id}</option>)}
          <option value="*">自定义模型…</option>
        </select>
        <ChevronDown size={12} />
      </label>
      <div className="effort-options" role="group" aria-label="推理强度">
        {levels.map(level => <button key={level} type="button" aria-pressed={choice.effort === level}
          title={level && !supported?.includes(level) ? '当前模型或 CLI 未提供此档位' : '推理强度 · ' + effortLabels[level]}
          disabled={!!level && !supported?.includes(level)}
          onClick={() => update({ ...choice, effort: level })}>{effortLabels[level]}</button>)}
      </div>
    </div>
    {manual && <input className="model-id" aria-label="自定义模型 ID" placeholder="输入模型 ID" maxLength={128}
      value={choice.model} aria-invalid={!valid} onChange={event => update({ ...choice, model: event.target.value.trim() })} />}
    {!valid && <div className="model-loading" role="alert">请检查模型 ID 格式</div>}
    {failed && <div className="model-loading" role="status">读取失败，可使用默认模型或输入模型 ID</div>}
  </>
}
