/** planning#1607: the face of a raised notification never delays or drops it. */
import type { NotificationFace } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import {
  NcRaisedFaces,
  type NcRaisedFacesDeps,
  RAISED_FACE_FRESH_MS,
} from '../raise/raised-face.js'

const face = (name: string): NotificationFace => ({ id: name, name, color: '#336699' })
const RAISE = { addonId: 'agenda' }

function facesWith(read: NcRaisedFacesDeps['read'], over: Partial<NcRaisedFacesDeps> = {}) {
  const clock = { now: 1_000 }
  const faces = new NcRaisedFaces({
    logger: makeSilentLogger(),
    read,
    language: () => 'en',
    now: () => clock.now,
    waitMs: 20,
    ...over,
  })
  return { faces, clock }
}

describe('the face of a raised notification', () => {
  it('is read for the app it opens, once for a burst', async () => {
    const read = vi.fn<NcRaisedFacesDeps['read']>(async () => face('Agenda'))
    const { faces } = facesWith(read)
    const raise = { ...RAISE, open: { app: 'calendar', target: 'day:1' } }
    const got = await Promise.all([1, 2, 3].map(() => faces.faceOf(raise)))
    expect(got.map((one) => one?.name)).toEqual(['Agenda', 'Agenda', 'Agenda'])
    expect(read.mock.calls).toEqual([['agenda', 'calendar']])
  })

  it('is left out when the read does not answer in time, and there for the next one', async () => {
    let answer: (value: NotificationFace) => void = () => undefined
    const { faces } = facesWith(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    expect(await faces.faceOf(RAISE)).toBeUndefined()
    answer(face('Agenda'))
    await vi.waitFor(async () => expect((await faces.faceOf(RAISE))?.name).toBe('Agenda'))
  })

  it('is left out when the read fails or the addon has no app', async () => {
    const failing = facesWith(async () => {
      throw new Error('down')
    })
    expect(await failing.faces.faceOf(RAISE)).toBeUndefined()
    expect(await facesWith(async () => null).faces.faceOf(RAISE)).toBeUndefined()
  })

  it('serves the one it knows while it reads it anew, and keeps it when that fails', async () => {
    const read = vi
      .fn<NcRaisedFacesDeps['read']>()
      .mockResolvedValueOnce(face('Before'))
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce(face('After'))
    const { faces, clock } = facesWith(read)
    expect((await faces.faceOf(RAISE))?.name).toBe('Before')
    clock.now += RAISED_FACE_FRESH_MS
    expect((await faces.faceOf(RAISE))?.name).toBe('Before')
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
    await vi.waitFor(async () => expect((await faces.faceOf(RAISE))?.name).toBe('After'))
  })

  it('is read again when the hub changes language', async () => {
    let language = 'en'
    const { faces } = facesWith(async () => face(language), { language: () => language })
    expect((await faces.faceOf(RAISE))?.name).toBe('en')
    language = 'it'
    expect((await faces.faceOf(RAISE))?.name).toBe('it')
  })

  it('is known already when it was warmed', async () => {
    const read = vi.fn<NcRaisedFacesDeps['read']>(async () => face('Agenda'))
    const { faces } = facesWith(read, { waitMs: 0 })
    faces.warm(RAISE)
    await vi.waitFor(async () => expect((await faces.faceOf(RAISE))?.name).toBe('Agenda'))
    expect(read).toHaveBeenCalledTimes(1)
  })
})
