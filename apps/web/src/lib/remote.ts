import type { RunSpec, ResultManifest } from '@core/contracts/types'
import { validResult } from '@core/contracts/validate.js'
import { get, set, del } from 'idb-keyval'
export type Ticket = { id: string; cursor: number }
export class RemoteJobCancelled extends Error {
  constructor() {
    super('Lab run cancelled')
  }
}
export async function request(
  base: string,
  path: string,
  method = 'GET',
  body?: RunSpec | RunSpec[],
  key?: string,
) {
  const response = await fetch(base + '/jobs' + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok)
    throw Error('Lab request failed (' + response.status + '). Check job limits or expiry.')
  if (response.status !== 204) return response.json()
}
export async function submit(base: string, spec: RunSpec | RunSpec[]) {
  const previous = await get('pending-submit')
  const snapshot = JSON.stringify(spec)
  const key = previous?.spec === snapshot ? previous.key : crypto.randomUUID()
  await set('pending-submit', { key, spec: snapshot })
  const { id } = await request(base, '', 'POST', spec, key)
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(id)) throw Error('Invalid ticket')
  const ticket = { id, cursor: 0 }
  await set('ticket', ticket)
  await del('pending-submit')
  return ticket
}
export async function poll(
  base: string,
  t: Ticket,
  progress: (p: number) => void,
): Promise<{ outputs: ResultManifest[]; completedAt?: number }> {
  for (;;) {
    const row = await request(base, '/' + t.id)
    progress(row.progress)
    if (row.lastEvent > t.cursor) {
      t.cursor = row.lastEvent
      await set('ticket', t)
    }
    if (row.state === 'completed') {
      const response = await request(base, '/' + t.id + '/result')
      const outputs = Array.isArray(response) ? response : [response]
      if (!outputs.length || outputs.length > 4) throw Error('Invalid batch size')
      for (const out of outputs) {
        if (
          !validResult(out) ||
          out.values.length !== out.spec.model.species.length ||
          out.values.some((a: number[]) => a.length !== out.t.length)
        )
          throw Error('Invalid remote result')
      }
      const completedAt = typeof row.completedAt === 'string' ? Date.parse(row.completedAt) : NaN
      return { outputs, completedAt: Number.isFinite(completedAt) ? completedAt : undefined }
    }
    if (row.state === 'cancelled') throw new RemoteJobCancelled()
    if (!['queued', 'running'].includes(row.state)) throw Error(row.reason || row.state)
    await new Promise((resolve) => setTimeout(resolve, 750))
  }
}
