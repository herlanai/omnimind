import { OmniWebStreams } from './omniweb.gen'
import { rpc, type Message } from './studio'
import { normalizeArticleLayout } from './article-layout'

type DocumentKey = { project: string; id: string; requestID?: string }
type AgentFrame = { text: string; replace?: boolean }
type AgentResult = { done: boolean; error?: string; reply: { user: Message; assistant: Message; layout?: unknown } }

export async function watchAgent(key: DocumentKey, onFrame: (frame: AgentFrame) => void, signal?: AbortSignal) {
  const streams = new OmniWebStreams<{
    'agent.watch': { input: DocumentKey; value: AgentFrame; output: AgentResult }
  }>()
  try {
    const channel = streams.call('agent.watch', key, { readyTimeoutMs: 10000, signal })
    for await (const frame of channel) if (frame.text || frame.replace) onFrame(frame)
    return await channel.result
  } finally {
    streams.close()
  }
}

export async function generateArticleLayout(doc: DocumentKey, prompt: string, reference: string, signal: AbortSignal) {
  const key = { ...doc, requestID: crypto.randomUUID() }
  signal.throwIfAborted()
  // Wait for the start acknowledgement even on close, so a late start can
  // still be cancelled without stopping another request on this document.
  await rpc('agent.run', { ...key, mode: 'layout', prompt, reference })
  const read = () => {
    signal.throwIfAborted()
    return watchAgent(key, () => {}, signal)
  }
  let completed = false
  try {
    const job = await read().catch(read)
    completed = true
    if (job.error) throw new Error(job.error)
    return normalizeArticleLayout(job.reply.layout)
  } finally {
    if (!completed) await rpc('agent.stop', key).catch(() => {})
  }
}

// OmniX streams structured JSON for editable proposals. Read the complete
// characters of the proposal string as its JSON escapes arrive.
export function liveProposal(response: string): string {
  const start = response.indexOf('{')
  if (start < 0) return ''
  const object = response.slice(start)
  const match = /^\{\s*(?:"message"\s*:\s*"(?:[^"\\]|\\.)*"\s*,\s*)?"proposal"\s*:\s*"/.exec(object)
  if (!match) return ''
  const prefix = /^(?:[^"\\\x00-\x1F]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*/.exec(object.slice(match[0].length))?.[0]
  try { return prefix ? JSON.parse('"' + prefix + '"') as string : '' } catch { return '' }
}
