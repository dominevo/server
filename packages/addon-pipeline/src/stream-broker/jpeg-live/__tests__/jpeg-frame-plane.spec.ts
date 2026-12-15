import { describe, expect, it } from 'vitest'

import { JpegFramePlane } from '../jpeg-frame-plane.js'
import { JpegFrameSplitter } from '../jpeg-frame-splitter.js'

const jpeg = (fill: number): Buffer => Buffer.from([0xff, 0xd8, 0xff, fill, fill, 0xff, 0xd9])

describe('JpegFramePlane', () => {
  it('answers at once when a newer frame exists', async () => {
    const plane = new JpegFramePlane(() => 1000)
    const first = plane.publish(jpeg(1))
    const result = await plane.waitForNext(first.seq - 1, 50)
    expect(result).toEqual({ kind: 'frame', frame: first })
  })

  it('parks a poller until the NEXT frame, then returns that one', async () => {
    const plane = new JpegFramePlane(() => 1000)
    const first = plane.publish(jpeg(1))
    const waiting = plane.waitForNext(first.seq, 1000)
    expect(plane.waiterCount).toBe(1)
    const second = plane.publish(jpeg(2))
    const result = await waiting
    expect(result.kind).toBe('frame')
    if (result.kind === 'frame') expect(result.frame.seq).toBe(second.seq)
    expect(second.seq).toBe(first.seq + 1)
    expect(plane.waiterCount).toBe(0)
  })

  it('times out with nothing newer', async () => {
    const plane = new JpegFramePlane()
    const first = plane.publish(jpeg(1))
    expect(await plane.waitForNext(first.seq, 10)).toEqual({ kind: 'timeout' })
    expect(plane.waiterCount).toBe(0)
  })

  it('tells every parked poller when the producer ends', async () => {
    const plane = new JpegFramePlane()
    const a = plane.waitForNext(0, 5000)
    const b = plane.waitForNext(0, 5000)
    plane.end('gone')
    expect(await a).toEqual({ kind: 'ended', reason: 'gone' })
    expect(await b).toEqual({ kind: 'ended', reason: 'gone' })
    expect(await plane.waitForNext(0, 5000)).toEqual({ kind: 'ended', reason: 'gone' })
  })

  it('a respawned plane outruns the sequence an old poller holds', () => {
    const old = new JpegFramePlane(() => 5_000)
    const held = old.publish(jpeg(1)).seq
    const respawned = new JpegFramePlane(() => 6_000)
    expect(respawned.publish(jpeg(2)).seq).toBeGreaterThan(held)
  })
})

describe('JpegFrameSplitter', () => {
  it('cuts frames across arbitrary chunk boundaries', () => {
    const splitter = new JpegFrameSplitter()
    const stream = Buffer.concat([jpeg(1), jpeg(2), jpeg(3)])
    const out: Buffer[] = []
    for (let i = 0; i < stream.length; i += 3) out.push(...splitter.push(stream.subarray(i, i + 3)))
    expect(out).toEqual([jpeg(1), jpeg(2), jpeg(3)])
  })
})
