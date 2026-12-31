/**
 * Two qualities of one camera have the same codec string and other parameter sets. Their pictures
 * carry none of them, so each has to be appended behind the init segment of its own config, also
 * when the run that brought the config is one that the view does not take.
 */
import { type VideoConfig, encodeVideoConfig } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSourceBuffer } from '../../sink/__tests__/fake-media'
import { FEATURES } from './recorded-rig'
import { accepts, delivers, flush, type Open, rig } from './view-rig'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'

const hex = (text: string): Uint8Array =>
  Uint8Array.from(text.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16))
const PPS = hex('68ee3c80')
const SETS = {
  low: { width: 640, height: 360, sps: '674d00338a8a505017fcbff80008000b6400000fa000030d4010' },
  high: {
    width: 3840,
    height: 2160,
    sps: '674d00338a8a501e0021f7fe00020002d900000303e80000c35004',
  },
} as const
type Quality = keyof typeof SETS

const configOf = (quality: Quality): VideoConfig => {
  const { width, height, sps } = SETS[quality]
  const parameterSets = [hex(sps), PPS]
  return { codec: 'h264', codecString: 'avc1.4d0033', width, height, parameterSets }
}
const asHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

const NOON = 1_700_000_000_000

interface Said {
  readonly run: number
  readonly source: 'live' | 'recorded'
  readonly cmd?: number
  readonly config?: Quality
}

async function view() {
  const appended = vi.spyOn(FakeSourceBuffer.prototype, 'appendBuffer')
  const made = rig({
    features: () => FEATURES,
    onOpen: (open: Open, socket: FakeSocket) => {
      accepts(open, socket, { recorded: true })
      delivers(socket, open.stream)
    },
  })
  made.session.start()
  await made.drawn()
  const socket = made.hub.last()
  const stream = made.opens()[0]?.stream ?? 0
  let timeMs = 1_000
  /** A run of the hub: its word, its config if it has one, a keyframe and the next picture. */
  const says = async ({ run, source, cmd, config }: Said): Promise<void> => {
    timeMs += 1_000
    const numbered = cmd === undefined ? {} : { cmd }
    const atMs = NOON
    socket.say({ t: 'run', stream, run, source, atMs, rate: 1, ptsBase: timeMs, ...numbered })
    if (config !== undefined) {
      const header = { kind: 'video-config', timeMs, epoch: run, run, stream } as const
      socket.media(header, encodeVideoConfig(configOf(config)))
    }
    socket.picture(stream, timeMs, { keyframe: true }, 8, run)
    socket.picture(stream, timeMs + 40, {}, 8, run)
    await made.drawn()
  }
  const inits = (): readonly string[] =>
    appended.mock.calls
      .map(([data]) => asHex(data))
      .filter((data) => data.slice(8, 16) === asHex(new TextEncoder().encode('ftyp')))
  /** The quality whose sets the last appended init segment holds. */
  const decodes = (): Quality | 'none' => {
    const last = inits().at(-1)
    if (last === undefined) return 'none'
    return (['low', 'high'] as const).find((one) => last.includes(SETS[one].sps)) ?? 'none'
  }
  const seeks = async (atMs: number): Promise<number | undefined> => {
    made.session.timeline.seek(atMs)
    await flush()
    return socket.said('seek').at(-1)?.cmd
  }
  return { ...made, says, decodes, inits, seeks, socket, stream }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('two qualities with one codec string', () => {
  it('from live to a recording and back, each is decoded with its own sets', async () => {
    const made = await view()
    await made.says({ run: 2, source: 'live', config: 'high' })
    expect(made.decodes()).toBe('high')
    const cmd = await made.seeks(NOON - 60_000)
    await made.says({ run: 3, source: 'recorded', cmd, config: 'low' })
    expect(made.decodes()).toBe('low')
    await made.says({ run: 4, source: 'live', config: 'high' })
    expect(made.decodes()).toBe('high')
  })

  it.each<[Quality, Quality]>([
    ['high', 'low'],
    ['low', 'high'],
  ])('between live qualities, %s then %s', async (first, then) => {
    const made = await view()
    await made.says({ run: 2, source: 'live', config: first })
    await made.says({ run: 3, source: 'live', config: then })
    expect(made.decodes()).toBe(then)
  })

  it.each<[Quality, Quality]>([
    ['high', 'low'],
    ['low', 'high'],
  ])('between recorded qualities, %s then %s', async (first, then) => {
    const made = await view()
    const one = await made.seeks(NOON - 60_000)
    await made.says({ run: 2, source: 'recorded', cmd: one, config: first })
    const two = await made.seeks(NOON - 30_000)
    await made.says({ run: 3, source: 'recorded', cmd: two, config: then })
    expect(made.decodes()).toBe(then)
  })

  it('keeps the config of a run that an older command got, whenever the hub says it', async () => {
    const made = await view()
    await made.says({ run: 2, source: 'live', config: 'high' })
    const older = await made.seeks(NOON - 60_000)
    const newer = await made.seeks(NOON - 30_000)
    await made.says({ run: 3, source: 'recorded', cmd: older, config: 'low' })
    await made.says({ run: 4, source: 'recorded', cmd: newer })
    expect(made.decodes()).toBe('low')
  })

  it('gives the decoder a config once, also when each run of a drag says it again', async () => {
    const made = await view()
    await made.says({ run: 2, source: 'live', config: 'high' })
    const first = await made.seeks(NOON - 90_000)
    await made.says({ run: 3, source: 'recorded', cmd: first, config: 'low' })
    const given = made.inits().length
    let run = 3
    for (let step = 1; step <= 5; step += 1) {
      const older = await made.seeks(NOON - 60_000 + step * 100)
      const newer = await made.seeks(NOON - 60_000 + step * 200)
      // The run of the older command is not taken.
      await made.says({ run: (run += 1), source: 'recorded', cmd: older, config: 'low' })
      await made.says({ run: (run += 1), source: 'recorded', cmd: newer, config: 'low' })
    }
    expect(made.inits()).toHaveLength(given)
    expect(made.decodes()).toBe('low')
  })
})
