import { describe, expect, it } from 'vitest'
import {
  nextUpload,
  reduceUploads,
  uploadFraction,
  uploadOutcome,
  uploadReasonKey,
  uploadsBusy,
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
    expect(reduceUploads(mixed, { kind: 'clear' }).map((i) => i.name)).toEqual(['b.txt'])
    expect(uploadsBusy(failed)).toBe(false)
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
