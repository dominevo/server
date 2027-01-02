/** Which values a stream is given: judged by the stamp of the connection, never by the page. */
import type { MediaValuesReach } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { busValueSources } from '../stream-values.js'
import { HOME, openLive, SessionRig } from './fixtures/session-rig.js'
import { LOW, SyntheticCamera } from './fixtures/synthetic-camera.js'
import { TrackedFrameBus } from './fixtures/tracked-frame-bus.js'

const reachOf = (...cameras: readonly number[]): MediaValuesReach => ({ events: new Set(cameras) })

/** The values of cameras are at hand, as on every hub that names `values`. */
const rigWith = (valueReach?: MediaValuesReach): SessionRig =>
  new SessionRig('web-socket', HOME, {
    values: busValueSources({ eventBus: new TrackedFrameBus().bus, logger: specLogger() }),
    ...(valueReach === undefined ? {} : { valueReach }),
  })

async function opened(rig: SessionRig, stream: number, camera: number, values?: readonly string[]) {
  rig.cameras.set(camera, new SyntheticCamera(rig.clock, LOW, 5))
  rig.page.say({
    ...openLive(stream, camera),
    ...(values === undefined ? {} : { values: [...values] }),
  })
  await rig.run(40)
}

describe('the values a stream asks for', () => {
  it('an open that names kinds is answered once, after `opened`: served kinds given, the rest by name', async () => {
    const rig = rigWith(reachOf(101))
    await opened(rig, 1, 101, [
      'boxes',
      'motion',
      'audioLevel',
      'osd',
      'viewers',
      'parked',
      'sparkles',
    ])
    expect(rig.said('values')).toEqual([
      {
        t: 'values',
        stream: 1,
        given: ['boxes', 'motion', 'audioLevel'],
        refused: [
          { kind: 'osd', reason: 'not-available' },
          { kind: 'viewers', reason: 'not-available' },
          { kind: 'parked', reason: 'not-available' },
          { kind: 'sparkles', reason: 'unknown-kind' },
        ],
      },
    ])
    const order = rig.page.texts.map(({ t }) => t)
    expect(order.indexOf('values')).toBeGreaterThan(order.indexOf('opened'))
  })

  it('an open that names none is not answered', async () => {
    const rig = rigWith(reachOf(101))
    await opened(rig, 1, 101)
    await opened(rig, 2, 101, [])
    expect(rig.said('values')).toEqual([])
  })

  it('a camera outside the stamp: every known kind is `not-allowed`, served or not', async () => {
    const rig = rigWith(reachOf(102))
    await opened(rig, 1, 101, ['boxes', 'osd', 'sparkles'])
    expect(rig.said('values')).toEqual([
      {
        t: 'values',
        stream: 1,
        given: [],
        refused: [
          { kind: 'boxes', reason: 'not-allowed' },
          { kind: 'osd', reason: 'not-allowed' },
          { kind: 'sparkles', reason: 'unknown-kind' },
        ],
      },
    ])
  })

  it('a connection without a stamp of values reads none', async () => {
    const rig = rigWith()
    await opened(rig, 1, 101, ['boxes'])
    rig.page.say({ t: 'setValues', stream: 1, values: ['motion'] })
    await rig.run(20)
    expect(rig.said('values')).toMatchObject([
      { given: [], refused: [{ kind: 'boxes', reason: 'not-allowed' }] },
      { given: [], refused: [{ kind: 'motion', reason: 'not-allowed' }] },
    ])
  })

  it('`setValues` replaces what was asked, is answered each time, and a kind named twice counts once', async () => {
    const rig = rigWith(reachOf(101))
    await opened(rig, 1, 101, ['boxes'])
    rig.page.say({ t: 'setValues', stream: 1, values: ['motion', 'motion', 'ringing'] })
    rig.page.say({ t: 'setValues', stream: 1, values: [] })
    await rig.run(20)
    expect(rig.said('refused')).toEqual([])
    expect(rig.said('values').slice(1)).toEqual([
      {
        t: 'values',
        stream: 1,
        given: ['motion'],
        refused: [{ kind: 'ringing', reason: 'not-available' }],
      },
      { t: 'values', stream: 1, given: [], refused: [] },
    ])
  })

  it('the page cannot widen its own reach: another stream of a camera it may read changes nothing', async () => {
    const rig = rigWith(reachOf(102))
    await opened(rig, 1, 102, ['boxes'])
    await opened(rig, 2, 101, ['boxes'])
    expect(rig.said('values')).toMatchObject([
      { stream: 1, given: ['boxes'] },
      { stream: 2, given: [], refused: [{ kind: 'boxes', reason: 'not-allowed' }] },
    ])
  })
})
