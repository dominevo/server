import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { readCapped } from '../artifact-read-capped.js'

describe('readCapped', () => {
  it('reads a body handed over paused, as the peer-bytes facility does', async () => {
    const body = Readable.from([Buffer.from('one '), Buffer.from('two')])
    body.pause()
    expect((await readCapped(body, 'destroy'))?.toString()).toBe('one two')
  })
})
