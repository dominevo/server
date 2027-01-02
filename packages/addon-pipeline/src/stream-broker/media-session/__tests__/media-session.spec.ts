/** The connection itself: what it takes, what it refuses, and its one exit. */
import type { PageMessage } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { CONTROL_WAITING_MAX, PEER_STALLED_MS } from '../limits.js'
import type { LiveOpener, LiveOpening } from '../live-source.js'
import { NotRewrittenLog } from '../not-rewritten-log.js'
import { HOME, OPENED, openLive, SessionRig } from './fixtures/session-rig.js'
import { LOW, SyntheticCamera } from './fixtures/synthetic-camera.js'

const rigWith = (options?: ConstructorParameters<typeof SessionRig>[2]): SessionRig =>
  new SessionRig('web-socket', HOME, options)

const camera = (rig: SessionRig): SyntheticCamera => new SyntheticCamera(rig.clock, LOW, 5)

describe('what a page asks', () => {
  it('is told the limit in force, and gets an answer to its ping', async () => {
    const rig = rigWith({ streams: 1 })
    rig.page.say({ t: 'hello', caps: [] })
    rig.page.say({ t: 'ping', id: 7 })
    await rig.run(20)
    expect(rig.page.texts).toEqual([
      {
        t: 'welcome',
        limits: { streams: 1 },
        features: ['auto', 'sound', 'sound-clock', 'auto-hold'],
      },
      { t: 'pong', id: 7 },
    ])
  })

  it('without the values of cameras none is given and the welcome does not name them; a stream of one fixed quality has no automatic quality to hold', async () => {
    const rig = rigWith({ streams: 1 })
    await rig.open(1, 101, camera(rig))
    rig.page.say({ t: 'setValues', stream: 1, values: ['boxes'] })
    rig.page.say({ t: 'setAutoHold', stream: 1, on: true })
    await rig.run(20)
    expect(rig.said('welcome')[0]?.features).not.toContain('values')
    expect(rig.said('welcome')[0]?.features).toContain('auto-hold')
    expect(rig.said('autoHold')).toEqual([])
    expect(rig.said('refused')).toMatchObject([
      { stream: 1, command: 'setAutoHold', reason: 'command-unsupported' },
    ])
    expect(rig.said('values')).toMatchObject([{ stream: 1, given: [] }])
    expect(rig.page.media.filter(({ header }) => header.kind === 'values')).toEqual([])
  })

  it('one stream too many is refused as busy, with a line for its camera', async () => {
    const rig = rigWith({ streams: 1 })
    await rig.open(1, 101, camera(rig))
    await rig.open(2, 102, camera(rig))
    expect(rig.said('refused')).toMatchObject([{ stream: 2, reason: 'busy', fallback: false }])
    expect(rig.lines('media stream refused')).toMatchObject([
      { deviceId: 102, meta: { reason: 'busy' } },
    ])
    rig.page.say({ t: 'close', stream: 1 })
    await rig.open(3, 102, camera(rig))
    expect(rig.said('opened').map(({ stream }) => stream)).toEqual([1, 3])
  })

  it('a stream id is used once, and asking again does not disturb the stream that has it', async () => {
    const rig = rigWith()
    await rig.open(1, 101, camera(rig))
    await rig.open(1, 101, camera(rig))
    expect(rig.said('refused')).toMatchObject([
      { stream: 1, command: 'open', reason: 'bad-request' },
    ])
    const before = rig.page.units(1).length
    await rig.run(500)
    expect(rig.page.units(1).length).toBeGreaterThan(before)
  })

  it('what is not served here is refused by name', async () => {
    const rig = rigWith()
    await rig.open(1, 101, camera(rig))
    const recorded = { kind: 'recorded', atMs: 1_000 } as const
    rig.page.say({ ...openLive(2, 101), start: recorded })
    const commands: readonly PageMessage[] = [
      { t: 'goLive', stream: 1 },
      { t: 'pause', stream: 9 },
    ]
    for (const command of commands) rig.page.say(command)
    rig.session.receiveText('{"t":"dance","stream":1}')
    rig.session.receiveText('{"t":"seek","stream":1}')
    rig.session.receiveText('{"t":"from a later version"}')
    await rig.run(20)
    const refusals = rig
      .said('refused')
      .map(({ command, reason, fallback }) => [command, reason, fallback])
    expect(refusals).toEqual([
      ['dance', 'command-unsupported', false],
      ['seek', 'bad-request', false],
      ['open', 'command-unsupported', true],
      ['goLive', 'command-unsupported', false],
      ['pause', 'bad-request', false],
    ])
  })

  it('a command for a stream that just ended is not an error', async () => {
    const rig = rigWith()
    await rig.open(1, 101, camera(rig))
    rig.page.say({ t: 'close', stream: 1 })
    rig.page.say({ t: 'pause', stream: 1 })
    await rig.run(20)
    expect(rig.said('refused')).toEqual([])
    expect(rig.lines('media stream ended')).toMatchObject([
      { deviceId: 101, meta: { reason: 'closed by the page' } },
    ])
  })
})

describe('the opener', () => {
  const answering = (opening: Promise<LiveOpening>): LiveOpener => ({ open: () => opening })

  it('answers after the page closed the stream: nothing is attached', async () => {
    const attach = vi.fn()
    const release = vi.fn()
    let answer: (opening: LiveOpening) => void = () => {}
    const pending = new Promise<LiveOpening>((resolve) => {
      answer = resolve
    })
    const rig = rigWith({ opener: answering(pending) })
    rig.page.say(openLive(1, 101))
    await rig.run(20)
    rig.page.say({ t: 'close', stream: 1 })
    await rig.run(20)
    answer({ ok: true, opened: OPENED, attach, release })
    await rig.run(20)
    expect(attach).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledOnce()
    expect(rig.said('opened')).toEqual([])
    expect(rig.lines('media stream ended')).toHaveLength(1)
  })

  it('refuses, fails or cannot attach: said to the page, and the place is free again', async () => {
    const refusal = { reason: 'battery-asleep', fallback: false, wakeable: true } as const
    const release = vi.fn()
    const answers: (() => Promise<LiveOpening>)[] = [
      () => Promise.resolve({ ok: false, refusal }),
      () => Promise.reject(new Error('gone')),
      () =>
        Promise.resolve({
          ok: true,
          opened: OPENED,
          attach: () => {
            throw new Error('no broker')
          },
          release,
        }),
    ]
    const opener: LiveOpener = { open: () => answers.shift()?.() ?? Promise.reject(new Error()) }
    const rig = rigWith({ streams: 1, opener })
    for (const stream of [1, 2, 3]) {
      rig.page.say(openLive(stream, 101))
      await rig.run(20)
    }
    expect(rig.said('refused')).toMatchObject([
      { stream: 1, reason: 'battery-asleep', wakeable: true },
      { stream: 2, reason: 'source-unavailable', fallback: true },
    ])
    expect(rig.said('ended')).toMatchObject([{ stream: 3, reason: 'failed', fallback: true }])
    // One of the two is called, and that was the attach.
    expect(release).not.toHaveBeenCalled()
  })

  it('comes back closed from a broker that is stopping', async () => {
    const attach = () => ({ phase: 'closed' as const, close: () => {} })
    const rig = rigWith({
      opener: answering(Promise.resolve({ ok: true, opened: OPENED, attach, release: () => {} })),
    })
    rig.page.say(openLive(1, 101))
    await rig.run(20)
    expect(rig.said('ended')).toMatchObject([{ reason: 'source-lost' }])
  })
})

describe('the end of a connection', () => {
  async function watching(): Promise<{ rig: SessionRig; sources: readonly SyntheticCamera[] }> {
    const rig = rigWith()
    const sources = [camera(rig), camera(rig)]
    await rig.open(1, 101, sources[0]!)
    await rig.open(2, 102, sources[1]!)
    await rig.run(500)
    return { rig, sources }
  }

  function oneLineEach(rig: SessionRig, reason: string): void {
    const lines = rig.lines('media stream ended')
    expect(lines.map(({ deviceId, meta }) => [deviceId, meta['reason']])).toEqual([
      [101, reason],
      [102, reason],
    ])
    expect(rig.lines('media session ended')).toMatchObject([{ meta: { reason, streams: 2 } }])
  }

  it('a peer that takes nothing is cut after 10 s, not before', async () => {
    const { rig, sources } = await watching()
    rig.carrier.onConfirmed = () => {}
    await rig.run(PEER_STALLED_MS - 200)
    expect(rig.carrier.closedWith).toBeNull()
    await rig.run(400)
    expect(rig.carrier.closedWith).toBe('peer-stalled')
    expect(sources.every((source) => source.closed)).toBe(true)
    oneLineEach(rig, 'peer-stalled')
    await rig.run(30_000, 100)
    oneLineEach(rig, 'peer-stalled')
  })

  it('a connection without a stream is quiet, not stalled', async () => {
    const rig = rigWith()
    await rig.run(60_000, 50)
    rig.page.say({ t: 'ping', id: 1 })
    await rig.run(2_000)
    expect(rig.carrier.closedWith).toBeNull()
    expect(rig.clock.pending).toBe(0)
  })

  it('a changed right is said before the close, and nothing is sent after it', async () => {
    const { rig } = await watching()
    rig.session.close('access-changed')
    const media = rig.page.media.length
    await rig.run(500)
    expect(rig.said('bye')).toEqual([{ t: 'bye', reason: 'access-changed' }])
    expect(rig.carrier.closedWith).toBe('access-changed')
    // Only what was with the carrier already.
    expect(rig.page.media.length - media).toBeLessThan(5)
    oneLineEach(rig, 'access-changed')
  })

  it('a lost link closes the sources and says nothing to nobody', async () => {
    const { rig, sources } = await watching()
    rig.session.carrierLost('1006')
    expect(sources.every((source) => source.closed)).toBe(true)
    expect(rig.carrier.closedWith).toBeNull()
    oneLineEach(rig, 'carrier-lost')
  })

  it('a carrier that throws is a lost link', async () => {
    const { rig, sources } = await watching()
    rig.carrier.send = () => {
      throw new Error('not open')
    }
    await rig.run(100)
    expect(sources.every((source) => source.closed)).toBe(true)
    oneLineEach(rig, 'carrier-lost')
  })

  it.each([
    ['text that is not a message', (rig: SessionRig) => rig.session.receiveText('{')],
    ['bytes without a header', (rig: SessionRig) => rig.session.receiveBinary(new Uint8Array(3))],
  ])('%s is a protocol error', async (_name, send) => {
    const { rig } = await watching()
    send(rig)
    expect(rig.carrier.closedWith).toBe('protocol-error')
    oneLineEach(rig, 'protocol-error')
  })

  it('a page that asks and does not read does not fill the memory', async () => {
    const { rig } = await watching()
    rig.carrier.onConfirmed = () => {}
    await rig.run(1_000)
    for (let id = 0; id < 20_000 && rig.carrier.closedWith === null; id += 1) {
      rig.session.receiveText(`{"t":"ping","id":${id}}`)
    }
    expect(rig.carrier.closedWith).toBe('peer-stalled')
    expect(CONTROL_WAITING_MAX).toBeLessThan(1_000)
  })
})

describe('a set that cannot be rewritten', () => {
  it('is named once for its camera, however many streams show it', () => {
    const rig = rigWith()
    const log = new NotRewrittenLog(rig.logger)
    for (const deviceId of [5, 5, 6]) log.note(deviceId, 'malformed')
    const lines = rig.lines('media stream: the parameter set of the camera is sent as it is')
    expect(lines.map(({ deviceId }) => deviceId)).toEqual([5, 6])
  })
})
