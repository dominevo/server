import { describe, expect, it } from 'vitest'
import {
  canCopy,
  canReplace,
  copyName,
  handlesLeft,
  nextUpload,
  reduceUploads,
  uploadFraction,
  uploadName,
  uploadOutcome,
  uploadPlanePath,
  uploadReasonKey,
  uploadsBusy,
  uploadsOf,
  type UploadItem,
} from '../net-uploads.js'

const TARGET = { hostId: 'h', shareId: 's' }
const picked = (name: string, handle: string) => ({ name, handle, size: 10 })
const add = (items: readonly UploadItem[], ...names: readonly string[]): readonly UploadItem[] =>
  reduceUploads(items, {
    kind: 'add',
    dir: 'docs',
    target: TARGET,
    files: names.map((n) => picked(n, `handle-${n}`)),
  })

describe('the upload queue', () => {
  it('queues every picked file at its path in the folder, without touching the list it was given', () => {
    const none: readonly UploadItem[] = []
    const two = add(none, 'a.txt', 'b.txt')
    expect(none).toEqual([])
    expect(two.map((i) => [i.address.path, i.state])).toEqual([
      ['docs/a.txt', 'queued'],
      ['docs/b.txt', 'queued'],
    ])
    expect(new Set(two.map((i) => i.id)).size).toBe(2)
  })
  it('fails a name the share would not take, before any byte is sent', () => {
    const items = add([], 'a/b.txt', 'ok.txt')
    expect(items.map((i) => [i.name, i.state, i.reason])).toEqual([
      ['a/b.txt', 'failed', 'bad-name'],
      ['ok.txt', 'queued', null],
    ])
  })
  it('sends one file at a time, in the order picked', () => {
    const queued = add([], 'a.txt', 'b.txt')
    const first = nextUpload(queued)
    expect(first?.name).toBe('a.txt')
    const sending = reduceUploads(queued, { kind: 'start', id: first!.id })
    expect(nextUpload(sending)).toBeNull()
    const done = reduceUploads(sending, {
      kind: 'settle',
      id: first!.id,
      outcome: { state: 'done', reason: null },
    })
    expect(nextUpload(done)?.name).toBe('b.txt')
    expect(uploadsBusy(done)).toBe(true)
    // A file that arrived leaves the queue: the folder listing shows it.
    expect(done.map((i) => i.name)).toEqual(['b.txt'])
  })
  it('reports progress as a fraction only when the total is known', () => {
    const [item] = reduceUploads(add([], 'a.txt'), { kind: 'start', id: add([], 'a.txt')[0]!.id })
    const started = reduceUploads(add([], 'a.txt'), { kind: 'start', id: item!.id })
    const half = reduceUploads(started, { kind: 'progress', id: item!.id, sent: 5, total: 10 })
    expect(uploadFraction(half[0]!)).toBe(0.5)
    const blind = reduceUploads(started, { kind: 'progress', id: item!.id, sent: 5, total: 0 })
    expect(uploadFraction(blind[0]!)).toBeNull()
  })
  it('a retry puts a failed file back in the queue; dismiss and clear drop what is over', () => {
    const [a] = add([], 'a.txt')
    const failed = reduceUploads([a!], {
      kind: 'settle',
      id: a!.id,
      outcome: { state: 'failed', reason: 'network' },
    })
    const again = reduceUploads(failed, { kind: 'retry', id: a!.id })
    expect([again[0]!.state, again[0]!.reason, again[0]!.sent]).toEqual(['queued', null, 0])
    expect(reduceUploads(failed, { kind: 'dismiss', id: a!.id })).toEqual([])
    const mixed = add(failed, 'b.txt')
    expect(reduceUploads(mixed, { kind: 'clear', hostId: 'h' }).map((i) => i.name)).toEqual([
      'b.txt',
    ])
    expect(uploadsBusy(failed)).toBe(false)
  })
  it('clear and forget touch one machine only, and every file that left the queue is named for release', () => {
    const other = reduceUploads([], {
      kind: 'add',
      dir: '',
      target: { hostId: 'other', shareId: 's' },
      files: [picked('z.txt', 'handle-z')],
    })
    const failedOther = reduceUploads(other, {
      kind: 'settle',
      id: other[0]!.id,
      outcome: { state: 'failed', reason: 'network' },
    })
    const both = add(failedOther, 'a.txt', 'b.txt')
    expect(reduceUploads(both, { kind: 'clear', hostId: 'h' }).map((i) => i.name)).toEqual([
      'z.txt',
      'a.txt',
      'b.txt',
    ])
    expect(uploadsOf(both, 'h').map((i) => i.name)).toEqual(['a.txt', 'b.txt'])
    const forgotten = reduceUploads(both, { kind: 'forget', hostId: 'h' })
    expect(forgotten.map((i) => i.name)).toEqual(['z.txt'])
    expect(handlesLeft(both, forgotten)).toEqual(['handle-a.txt', 'handle-b.txt'])
    expect(handlesLeft(both, both)).toEqual([])
  })
  it('a replace that is answered "exists" again is not asked a second time', () => {
    const [a] = add([], 'a.txt')
    const exists = {
      kind: 'settle',
      id: a!.id,
      outcome: { state: 'failed', reason: 'exists' },
    } as const
    const asked = reduceUploads([a!], exists)
    expect(canReplace(asked[0]!)).toBe(true)
    const again = reduceUploads(reduceUploads(asked, { kind: 'replace', id: a!.id }), exists)
    expect(again[0]!.reason).toBe('replace-refused')
    expect(canReplace(again[0]!)).toBe(false)
    expect(uploadReasonKey('replace-refused')).toBe('net.upload.replaceRefused')
  })
  it('a name that is taken is replaced only after the person says so, and only that file', () => {
    const [a, b] = add([], 'a.txt', 'b.txt')
    expect(uploadPlanePath(a!)).toBe('/addon/net-tools/upload/h/s?path=docs%2Fa.txt')
    const taken = reduceUploads([a!, b!], {
      kind: 'settle',
      id: a!.id,
      outcome: { state: 'failed', reason: 'exists' },
    })
    expect(canReplace(taken[0]!)).toBe(true)
    expect(canReplace(taken[1]!)).toBe(false)
    // A plain retry asks for a NEW file again: it never replaces on its own.
    const retried = reduceUploads(taken, { kind: 'retry', id: a!.id })
    expect(uploadPlanePath(retried[0]!)).toBe('/addon/net-tools/upload/h/s?path=docs%2Fa.txt')
    const replacing = reduceUploads(taken, { kind: 'replace', id: a!.id })
    expect([replacing[0]!.state, replacing[0]!.reason]).toEqual(['queued', null])
    expect(uploadPlanePath(replacing[0]!)).toBe(
      '/addon/net-tools/upload/h/s?path=docs%2Fa.txt&replace=1',
    )
    expect(uploadPlanePath(replacing[1]!)).toBe('/addon/net-tools/upload/h/s?path=docs%2Fb.txt')
  })
  it('replace does nothing to a file that failed for another reason', () => {
    const [a] = add([], 'a.txt')
    const failed = reduceUploads([a!], {
      kind: 'settle',
      id: a!.id,
      outcome: { state: 'failed', reason: 'network' },
    })
    expect(canReplace(failed[0]!)).toBe(false)
    expect(reduceUploads(failed, { kind: 'replace', id: a!.id })).toEqual(failed)
  })
  it('a cancelled file leaves the queue, a failed one stays with its reason', () => {
    const [a, b] = add([], 'a.txt', 'b.txt')
    const cancelled = reduceUploads([a!, b!], {
      kind: 'settle',
      id: a!.id,
      outcome: { state: 'cancelled', reason: null },
    })
    expect(cancelled.map((i) => i.name)).toEqual(['b.txt'])
    const failed = reduceUploads(cancelled, {
      kind: 'settle',
      id: b!.id,
      outcome: { state: 'failed', reason: 'exists' },
    })
    expect(failed.map((i) => [i.name, i.state, i.reason])).toEqual([['b.txt', 'failed', 'exists']])
  })
})

describe('a file the machine will not replace', () => {
  const [a] = add([], 'app.conf')
  const settle = (items: readonly UploadItem[], outcome: Parameters<typeof uploadOutcome>[0]) =>
    reduceUploads(items, { kind: 'settle', id: a!.id, outcome: uploadOutcome(outcome) })
  const refused = settle([a!], {
    ok: false,
    failure: 'http',
    status: 403,
    body: '{"reason":"denied","cause":"owner-not-kept"}',
  })
  const taken = { ok: false, failure: 'http', status: 409, body: '{"reason":"exists"}' } as const
  it('names the cause and can be sent beside it, under the names the machine side gives', () => {
    expect(refused[0]).toMatchObject({ state: 'failed', reason: 'denied', cause: 'owner-not-kept' })
    expect(canCopy(refused[0]!)).toBe(true)
    const copy = reduceUploads(refused, { kind: 'copy', id: a!.id })[0]!
    expect(copy).toMatchObject({ state: 'queued', cause: null, replace: false })
    expect(copy.address.path).toBe('docs/app (copy).conf')
    expect(uploadName(copy)).toBe('app (copy).conf')
    expect(copyName('.bashrc', 2)).toBe('.bashrc (copy 2)')
  })
  it('tries the next free name by itself, five times at most, and never asks to replace a copy', () => {
    let items = reduceUploads(refused, { kind: 'copy', id: a!.id })
    items = settle(items, taken)
    expect(items[0]).toMatchObject({ state: 'queued', address: { path: 'docs/app (copy 2).conf' } })
    for (let n = 0; n < 4; n += 1) items = settle(items, taken)
    expect(items[0]).toMatchObject({ state: 'failed', reason: 'exists' })
    expect(canReplace(items[0]!)).toBe(false)
  })
  it('a plain refusal offers no copy', () => {
    const denied = settle([a!], {
      ok: false,
      failure: 'http',
      status: 403,
      body: '{"reason":"denied"}',
    })
    expect(canCopy(denied[0]!)).toBe(false)
  })
})

describe('a file that arrived and that somebody can no longer read', () => {
  it('keeps its row, says who, gives its bytes back, and goes with a clear', () => {
    const [a] = add([], 'a.txt')
    const noted = reduceUploads([a!], {
      kind: 'settle',
      id: a!.id,
      outcome: uploadOutcome({
        ok: true,
        status: 201,
        body: '{"kind":"written","lostAccess":"group"}',
      }),
    })
    expect(noted[0]).toMatchObject({ state: 'noted', lostAccess: 'group' })
    expect(uploadsBusy(noted)).toBe(false)
    expect(nextUpload(noted)).toBeNull()
    expect(handlesLeft([a!], noted)).toEqual(['handle-a.txt'])
    expect(handlesLeft(noted, [])).toEqual([])
    expect(reduceUploads(noted, { kind: 'clear', hostId: 'h' })).toEqual([])
  })
  it('a value this app does not know is still somebody', () => {
    const { lostAccess } = uploadOutcome({ ok: true, status: 201, body: '{"lostAccess":"other"}' })
    expect(lostAccess).toBe('someone')
  })
})

describe('the outcome of one upload', () => {
  it('is done for a 2xx answer', () => {
    expect(uploadOutcome({ ok: true, status: 201, body: '' })).toEqual({
      state: 'done',
      reason: null,
    })
  })
  it('names the refusal the plane wrote in its body', () => {
    expect(
      uploadOutcome({ ok: false, failure: 'http', status: 409, body: '{"reason":"exists"}' }),
    ).toEqual({ state: 'failed', reason: 'exists' })
    expect(uploadOutcome({ ok: false, failure: 'http', status: 500, body: 'oops' })).toEqual({
      state: 'failed',
      reason: 'http-500',
    })
  })
  it('tells a cancel from a lost connection', () => {
    expect(uploadOutcome({ ok: false, failure: 'cancelled', status: null, body: '' })).toEqual({
      state: 'cancelled',
      reason: null,
    })
    expect(uploadOutcome({ ok: false, failure: 'network', status: null, body: '' })).toEqual({
      state: 'failed',
      reason: 'network',
    })
    expect(uploadOutcome({ ok: false, failure: 'unknown-handle', status: null, body: '' })).toEqual(
      { state: 'failed', reason: 'file-gone' },
    )
  })
})

describe('the sentence of a failed upload', () => {
  it('has its own words for what only an upload can hit, and the refusal catalog for the rest', () => {
    expect(uploadReasonKey('network')).toBe('net.upload.network')
    expect(uploadReasonKey('bad-name')).toBe('net.upload.badName')
    expect(uploadReasonKey('file-gone')).toBe('net.upload.fileGone')
    expect(uploadReasonKey('exists')).toBe('net.refusal.exists')
    expect(uploadReasonKey('http-500')).toBe('net.refusal.other')
  })
})
