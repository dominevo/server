/** What a page that misbehaves, or a carrier that breaks, can make the hub hold: nothing for long. */
import { encodeMediaPieces, type HubMessage } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  LINES_AT_ONCE,
  OPENING_MAX_MS,
  OPENING_WAIT_MAX_MS,
  OPENS_PER_CONNECTION_MAX,
} from '../limits.js'
import type { LiveOpener } from '../live-source.js'
import { HOME, OPENED, openLive, SessionRig } from './fixtures/session-rig.js'
import { LOW, SyntheticCamera } from './fixtures/synthetic-camera.js'

/** The bit of the second byte of a message. */
const MORE_FOLLOWS = 16
const silent: LiveOpener = { open: () => new Promise(() => {}) }

describe('a carrier that breaks', () => {
  it.each<HubMessage['t']>([
    'opened',
    'run',
    'state',
    'attach',
    'drop',
  ])('while "%s" is said: closed, nothing is held and nothing goes on', async (word) => {
    const rig = new SessionRig('web-socket', HOME)
    const camera = new SyntheticCamera(rig.clock, LOW, 5)
    const attached = vi.spyOn(camera, 'attach')
    rig.breakAt(word)
    await rig.open(1, 101, camera)
    await rig.run(500)
    rig.page.acks = word !== 'drop'
    await rig.run(6_000)
    expect(rig.carrier.closed).toBe(true)
    expect(rig.carrier.closedWith).toBeNull()
    expect(attached).toHaveBeenCalledTimes(word === 'opened' ? 0 : 1)
    expect(camera.closed).toBe(word !== 'opened')
    expect(rig.clock.pending).toBe(0)
    const lines = vi.mocked(rig.logger.info).mock.calls.map(([line]) => line)
    expect(lines.slice(-2)).toEqual(['media stream ended', 'media session ended'])
  })

  it('is closed even when it cannot take the goodbye', () => {
    const rig = new SessionRig('web-socket', HOME)
    rig.breakAt('bye')
    rig.session.close('access-changed')
    expect(rig.carrier.closedWith).toBe('access-changed')
  })
})

describe('a page that did not say hello', () => {
  it('opens nothing until it does', async () => {
    const rig = new SessionRig('web-socket', HOME, { hello: false })
    const camera = new SyntheticCamera(rig.clock, LOW, 5)
    await rig.open(1, 101, camera)
    expect(rig.said('refused')).toEqual([
      { t: 'refused', stream: 1, command: 'open', reason: 'bad-request', fallback: false },
    ])
    expect(rig.said('opened')).toEqual([])
    rig.page.say({ t: 'hello', caps: [] })
    await rig.open(1, 101, camera)
    expect(rig.said('opened')).toHaveLength(1)
  })
})

describe('an opener that does not answer', () => {
  const refused = { stream: 1, command: 'open', reason: 'source-unavailable', fallback: true }

  it('is waited for so long, then the page is told; the place is taken until it answers', async () => {
    const rig = new SessionRig('web-socket', HOME, { opener: silent, streams: 1 })
    rig.page.say(openLive(1, 101))
    await rig.run(OPENING_MAX_MS - 100, 10)
    expect(rig.said('refused')).toEqual([])
    await rig.run(200, 10)
    expect(rig.said('refused')).toMatchObject([refused])
    expect(rig.lines('media stream refused')).toMatchObject([{ deviceId: 101 }])
    rig.page.say(openLive(2, 101))
    await rig.run(OPENING_MAX_MS + 100, 10)
    expect(rig.said('refused').map(({ reason }) => reason)).toEqual(['source-unavailable', 'busy'])
  })

  it('is forgotten when the page closes the stream: no refusal follows', async () => {
    const rig = new SessionRig('web-socket', HOME, { opener: silent })
    rig.page.say(openLive(1, 101))
    await rig.run(100)
    rig.page.say({ t: 'close', stream: 1 })
    await rig.run(100)
    expect(rig.clock.pending).toBe(0)
    await rig.run(OPENING_MAX_MS, 10)
    expect(rig.said('refused')).toEqual([])
  })

  it('and answers too late: nothing is attached', async () => {
    const attach = vi.fn()
    const release = vi.fn()
    let answer = (): void => {}
    const opener: LiveOpener = {
      open: () =>
        new Promise((resolve) => {
          answer = () => resolve({ ok: true, opened: OPENED, attach, release })
        }),
    }
    const rig = new SessionRig('web-socket', HOME, { opener })
    rig.page.say(openLive(1, 101))
    await rig.run(OPENING_MAX_MS + 100, 10)
    answer()
    await rig.run(100)
    expect(attach).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledOnce()
    expect(rig.said('opened')).toEqual([])
  })

  it('has longer for a camera that is being woken, once', async () => {
    const wakes: (() => void)[] = []
    const opener: LiveOpener = {
      open: (_request, onWait) => {
        wakes.push(() => onWait('waking'))
        return new Promise(() => {})
      },
    }
    const rig = new SessionRig('web-socket', HOME, { opener })
    rig.page.say(openLive(1, 101))
    await rig.run(OPENING_MAX_MS / 2, 10)
    for (let elapsed = 0; elapsed < OPENING_WAIT_MAX_MS - 200; elapsed += 1_000) {
      wakes[0]?.()
      await rig.run(Math.min(1_000, OPENING_WAIT_MAX_MS - 200 - elapsed), 10)
    }
    expect(rig.said('refused')).toEqual([])
    await rig.run(300, 10)
    expect(rig.said('refused')).toMatchObject([refused])
    expect(rig.said('state')).toEqual([{ t: 'state', stream: 1, state: 'waking' }])
    wakes[0]?.()
    await rig.run(100)
    expect(rig.said('state')).toHaveLength(1)
  })
})

describe('a page that opens and closes without end', () => {
  /** Stops where it is when nobody waits any more, as the contract asks. */
  const stopping: LiveOpener = {
    open: (_request, _waking, signal) =>
      new Promise((resolve) => {
        const refusal = { reason: 'source-unavailable', fallback: true } as const
        signal.addEventListener('abort', () => resolve({ ok: false, refusal }))
      }),
  }
  const settled = async (): Promise<void> => {
    for (let turn = 0; turn < 4; turn += 1) await Promise.resolve()
  }

  it('gets a new connection after so many streams, and few lines in the log', async () => {
    const rig = new SessionRig('web-socket', HOME, { opener: stopping })
    for (let id = 1; id <= OPENS_PER_CONNECTION_MAX; id += 1) {
      rig.session.receiveText(JSON.stringify(openLive(id, 101)))
      rig.session.receiveText(`{"t":"close","stream":${id}}`)
      await settled()
      // As fast as it can, but it reads what it is told.
      if (id % 32 === 0) rig.clock.advance(20)
    }
    expect(rig.carrier.closed).toBe(false)
    const lines = rig.lines('media stream ended').length
    expect(lines).toBeGreaterThanOrEqual(LINES_AT_ONCE)
    expect(lines).toBeLessThan(LINES_AT_ONCE * 2)
    rig.session.receiveText(JSON.stringify(openLive(60_000, 101)))
    expect(rig.carrier.closedWith).toBe('ids-used-up')
    await rig.run(50)
    expect(rig.said('bye')).toEqual([{ t: 'bye', reason: 'ids-used-up' }])
    const [end] = rig.lines('media session ended')
    expect(end!.meta['linesLeftOut']).toBe(OPENS_PER_CONNECTION_MAX - lines)
  })

  it('writes few lines when it asks for the same id again and again', async () => {
    const rig = new SessionRig('web-socket', HOME)
    await rig.open(1, 101, new SyntheticCamera(rig.clock, LOW, 5))
    for (let count = 0; count < 5_000; count += 1) {
      rig.session.receiveText(JSON.stringify(openLive(1, 101)))
      if (count % 32 === 0) rig.clock.advance(20)
    }
    expect(rig.lines('media stream refused').length).toBeLessThan(LINES_AT_ONCE * 2)
  })

  it('leaves nothing behind of messages it never finished', async () => {
    const rig = new SessionRig('web-socket', HOME, { opener: stopping })
    for (let stream = 1; stream <= 400; stream += 1) {
      rig.session.receiveText(JSON.stringify(openLive(stream, 101)))
      const header = { kind: 'voice', stream, seq: 1, timeMs: 0, epoch: 0, run: 0 } as const
      const [whole] = encodeMediaPieces(header, new Uint8Array(200))
      // No honest writer splits voice: "more follows", and nothing does.
      const unfinished = whole!.map((byte, at) => (at === 1 ? byte | MORE_FOLLOWS : byte))
      rig.session.receiveBinary(unfinished)
      rig.session.receiveText(`{"t":"close","stream":${stream}}`)
      await settled()
      if (stream % 32 === 0) rig.clock.advance(20)
    }
    expect(rig.carrier.closedWith).toBeNull()
  })
})
