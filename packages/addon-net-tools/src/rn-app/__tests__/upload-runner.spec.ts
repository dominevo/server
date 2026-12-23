import type { KitUploadResult } from '@dominevo/viewer-kit'
import { describe, expect, it } from 'vitest'
import type { UploadItem } from '../net-uploads.js'
import { createUploadRunner, type UploadKit } from '../upload-runner.js'

const OK: KitUploadResult = { ok: true, status: 200, body: '' }
const EXISTS: KitUploadResult = {
  ok: false,
  failure: 'http',
  status: 409,
  body: JSON.stringify({ reason: 'exists' }),
}
const CANCELLED: KitUploadResult = { ok: false, failure: 'cancelled', status: null, body: '' }

interface Sent {
  readonly handle: string
  readonly url: string
  readonly signal: AbortSignal | undefined
  readonly answer: (result: KitUploadResult) => void
}

/** A kit whose uploads stay on the wire until the spec answers them. */
function world() {
  const sent: Sent[] = []
  const released: string[] = []
  const arrived: string[] = []
  let items: readonly UploadItem[] = []
  const kit: UploadKit = {
    uploadFile: (handle, request, options) =>
      new Promise<KitUploadResult>((resolve) => {
        const entry: Sent = { handle, url: request.url, signal: options?.signal, answer: resolve }
        // The platform answers an aborted upload with `cancelled`.
        options?.signal?.addEventListener('abort', () => resolve(CANCELLED))
        sent.push(entry)
      }),
    release: async (handle) => {
      released.push(handle)
    },
  }
  const runner = createUploadRunner({
    kit,
    request: (item) => ({ url: `plane:${item.address.path}${item.replace ? '?replace' : ''}`, method: 'PUT' }),
    onItems: (next) => {
      items = next
    },
    onArrived: (item) => arrived.push(item.name),
  })
  const add = (hostId: string, ...names: readonly string[]): void =>
    runner.dispatch({
      kind: 'add',
      target: { hostId, shareId: 's' },
      dir: '',
      files: names.map((name) => ({ name, handle: `handle-${hostId}-${name}`, size: 10 })),
    })
  const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
  return { runner, sent, released, arrived, add, flush, items: () => items }
}

describe('the upload runner', () => {
  it('sends one file at a time, and hands a file back to the platform when it has arrived', async () => {
    const w = world()
    w.add('h1', 'a.txt', 'b.txt')
    expect(w.sent.map((s) => s.url)).toEqual(['plane:a.txt'])
    w.sent[0]?.answer(OK)
    await w.flush()
    expect(w.arrived).toEqual(['a.txt'])
    expect(w.released).toEqual(['handle-h1-a.txt'])
    expect(w.sent.map((s) => s.url)).toEqual(['plane:a.txt', 'plane:b.txt'])
    expect(w.items().map((i) => [i.name, i.state])).toEqual([['b.txt', 'sending']])
  })

  it('hands a file back when the person cancels it, on the wire or still waiting', async () => {
    const w = world()
    w.add('h1', 'a.txt', 'b.txt')
    const waiting = w.items()[1]?.id ?? ''
    w.runner.cancel(waiting)
    expect(w.released).toEqual(['handle-h1-b.txt'])
    const moving = w.items()[0]?.id ?? ''
    w.runner.cancel(moving)
    expect(w.sent[0]?.signal?.aborted).toBe(true)
    expect(w.released).toEqual(['handle-h1-b.txt', 'handle-h1-a.txt'])
    await w.flush()
    expect(w.items()).toEqual([])
    expect(w.arrived).toEqual([])
  })

  it('keeps a failed file until the person dismisses it or clears the list, and hands it back then', async () => {
    const w = world()
    w.add('h1', 'a.txt', 'b.txt')
    w.sent[0]?.answer(EXISTS)
    await w.flush()
    w.sent[1]?.answer(EXISTS)
    await w.flush()
    expect(w.items().map((i) => i.state)).toEqual(['failed', 'failed'])
    expect(w.released).toEqual([])
    w.runner.dispatch({ kind: 'dismiss', id: w.items()[0]?.id ?? '' })
    expect(w.released).toEqual(['handle-h1-a.txt'])
    w.runner.dispatch({ kind: 'clear', hostId: 'h1' })
    expect(w.released).toEqual(['handle-h1-a.txt', 'handle-h1-b.txt'])
  })

  it('a replace the hub answers with "exists" again says the hub did not replace, and stops asking', async () => {
    const w = world()
    w.add('h1', 'a.txt')
    w.sent[0]?.answer(EXISTS)
    await w.flush()
    expect(w.items()[0]?.reason).toBe('exists')
    w.runner.dispatch({ kind: 'replace', id: w.items()[0]?.id ?? '' })
    expect(w.sent[1]?.url).toBe('plane:a.txt?replace')
    w.sent[1]?.answer(EXISTS)
    await w.flush()
    expect(w.items()[0]).toMatchObject({ state: 'failed', reason: 'replace-refused' })
  })

  it('closing a machine stops its files only, hands them back and says how many had not finished', async () => {
    const w = world()
    w.add('h1', 'a.txt', 'b.txt')
    w.add('h2', 'c.txt')
    expect(w.runner.unfinished('h1')).toBe(2)
    expect(w.runner.forgetHost('h1')).toBe(2)
    expect(w.sent[0]?.signal?.aborted).toBe(true)
    expect(w.released).toEqual(['handle-h1-a.txt', 'handle-h1-b.txt'])
    await w.flush()
    // The other machine's file goes on, and the aborted one is not reported as arrived or failed.
    expect(w.items().map((i) => [i.name, i.state])).toEqual([['c.txt', 'sending']])
    expect(w.arrived).toEqual([])
  })

  it('stopping the app aborts what is on the wire, hands every file back and counts what was not finished', async () => {
    const w = world()
    w.add('h1', 'a.txt', 'b.txt', 'bad/name')
    expect(w.runner.stop()).toBe(2)
    expect(w.sent[0]?.signal?.aborted).toBe(true)
    expect([...w.released].sort()).toEqual([
      'handle-h1-a.txt',
      'handle-h1-b.txt',
      'handle-h1-bad/name',
    ])
    await w.flush()
    // Nothing starts after the stop, and a second stop has nothing left to report.
    expect(w.sent).toHaveLength(1)
    expect(w.runner.stop()).toBe(0)
  })
})
