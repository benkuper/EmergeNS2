import { digest } from '@core/extension-sdk/loader.js'
import { del, get, set } from 'idb-keyval'
import type { EscapeProgress } from './escape-ensemble'

type Pending = { text: string; apiBase: string; key: string }
type Status = {
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
  reason?: string
  sha256?: string
  partial?: Omit<EscapeProgress, 'horizon'>
}

export async function submitResearchJob<T extends { evidence: object }>(
  apiBase: string,
  payload: unknown,
  signal: AbortSignal,
  progress?: (partial: NonNullable<Status['partial']>) => void,
): Promise<T> {
  async function send(path: string, method: string, body?: string, key?: string) {
    const response = await fetch(apiBase + '/jobs' + path, {
      method,
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      redirect: 'error',
      cache: 'no-store',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body,
    })
    if (!response.ok) throw Error('Lab research request failed (' + response.status + ').')
    return response
  }

  const submitKey = 'pending-research-submit'
  const snapshot = JSON.stringify(payload, null, 2)
  const previous = await get<Pending>(submitKey)
  const key =
    previous?.text === snapshot && previous.apiBase === apiBase ? previous.key : crypto.randomUUID()
  await set(submitKey, { text: snapshot, apiBase, key })
  const { id } = await (await send('', 'POST', snapshot, key)).json()
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(id)) throw Error('Invalid research job ID')
  await del(submitKey)

  const path = '/' + id
  for (;;) {
    signal.throwIfAborted()
    const current: Status = await (await send(path, 'GET')).json()
    if (current.partial) progress?.(current.partial)
    if (current.state === 'completed') {
      const response = await send(path + '/chunks/evidence', 'GET')
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (!current.sha256 || bytes.length > 6 * 1024 * 1024 || (await digest(bytes)) !== current.sha256)
        throw Error('Research evidence checksum mismatch')
      signal.throwIfAborted()
      const document = JSON.parse(new TextDecoder().decode(bytes))
      if (!document?.evidence || typeof document.evidence !== 'object')
        throw Error('Invalid research evidence')
      return document
    }
    if (current.state === 'failed' || current.state === 'cancelled')
      throw Error(current.reason ?? 'Lab research ' + current.state)
    await new Promise((resolve) => setTimeout(resolve, 750))
  }
}
