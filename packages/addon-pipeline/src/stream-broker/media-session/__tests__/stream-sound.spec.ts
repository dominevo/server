/** The sound of live streams over a whole session, on both carriers (planning#1368). */
import { decodeAudioConfig } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { PictureClock } from '../picture-clock.js'
import { FakeSteps } from './fixtures/auto-rig.js'
import type { ReceivedMedia } from './fixtures/page-model.js'
import { type CarrierName, HOME, OPEN_GATE, OPENED, SessionRig } from './fixtures/session-rig.js'
import { LOW, SIXTEEN_MBIT, SyntheticCamera } from './fixtures/synthetic-camera.js'
import { configOf, SOUND_FRAME_MS, SyntheticSound } from './fixtures/synthetic-sound.js'

const BOTH: readonly CarrierName[] = ['web-socket', 'data-channel']
const CAMERA = 104

const framesOf = (rig: SessionRig, stream = 1): readonly ReceivedMedia[] =>
  rig.page.sound(stream).filter(({ header }) => header.kind === 'audio-frame')
const timesOf = (frames: readonly ReceivedMedia[]): readonly number[] =>
  frames.map(({ header }) => header.timeMs)
const stepsOf = (times: readonly number[]): readonly number[] =>
  times.slice(1).map((time, at) => time - times[at]!)

function rigWith(
  carrier: CarrierName,
  shape: ConstructorParameters<typeof SyntheticSound>[1] = {},
  path = HOME,
): { rig: SessionRig; sound: SyntheticSound } {
  const rig = new SessionRig(carrier, path)
  const sound = new SyntheticSound(rig.clock, shape)
  rig.sounds.set(CAMERA, sound)
  return { rig, sound }
}

describe.each(BOTH)('sound over a %s', (carrier) => {
  it('says with the run where it places sound: the time of every frame follows from it', async () => {
    const { rig } = rigWith(carrier)
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 46), true)
    await rig.run(2_000)
    const [run] = rig.said('run')
    const [clock] = rig.said('clock')
    expect(clock).toMatchObject({ stream: 1, run: run?.run })
    const frames = framesOf(rig)
    expect(frames.length).toBeGreaterThan(10)
    for (const { header, payload } of frames) {
      // Where a page would place what the hub heard at that moment, by the clock alone.
      const placed = (at: number): number => (clock?.timeMs ?? 0) + at - (clock?.atMs ?? 0)
      const wallOf = (heardAt: number): number => rig.clock.wallNow() - rig.clock.now() + heardAt
      const heardAt = Math.round((header.timeMs - placed(wallOf(0))) / SOUND_FRAME_MS)
      expect(payload[0]).toBe(heardAt & 0xff)
      expect(
        Math.abs(placed(wallOf(heardAt * SOUND_FRAME_MS)) - header.timeMs),
      ).toBeLessThanOrEqual(2)
    }
  })

  it('begins at the first picture of the burst, right after it, on the time of the pictures', async () => {
    const { rig } = rigWith(carrier, { heldMs: 6_000 })
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 46), true)
    await rig.run(1_000)
    expect(rig.page.refusals).toEqual([])
    const kinds = rig.page.media.map(({ header }) => header.kind)
    expect(kinds.slice(0, 4)).toEqual(['video-config', 'video-unit', 'audio-config', 'audio-frame'])
    const frames = framesOf(rig)
    // 1.8 s of pictures: all of their sound came, not only what may wait.
    expect(frames[0]?.header.timeMs).toBeLessThan(SOUND_FRAME_MS)
    expect(stepsOf(timesOf(frames)).every((step) => step === SOUND_FRAME_MS)).toBe(true)
    // Heard at the moment that its time names.
    const [run] = rig.said('run')
    for (const { header, payload } of frames) {
      const heardAt = (run?.atMs ?? 0) + header.timeMs - rig.clock.wallNow() + rig.clock.now()
      const number = Math.round(heardAt / SOUND_FRAME_MS)
      expect(payload[0]).toBe(number & 0xff)
    }
    expect(frames.every(({ header }) => !header.flags.discontinuity)).toBe(true)
    expect(rig.said('audio')).toEqual([{ t: 'audio', stream: 1, on: true, reason: null }])
    expect(rig.said('opened')[0]?.audio).toBe(true)
    // Number after number, whatever the kind.
    const numbers = rig.page.media.map(({ header }) => header.seq)
    expect(numbers).toEqual(numbers.map((_, at) => at + 1))
  })

  it('of an encoder that only just began, comes later and is never older than the pictures', async () => {
    const { rig } = rigWith(carrier, { delayMs: 200 })
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 1), true)
    await rig.run(1_000)
    const frames = framesOf(rig)
    expect(frames.length).toBeGreaterThan(8)
    expect(frames[0]?.header.timeMs).toBeGreaterThanOrEqual(0)
    expect(frames[0]?.header.timeMs).toBeLessThan(SOUND_FRAME_MS)
    for (const { at, header } of frames) {
      expect(at - header.timeMs).toBeGreaterThanOrEqual(SOUND_FRAME_MS + 200 - 10)
    }
  })

  it('off: nothing is listened to; on: from now, no old sound; off again: none', async () => {
    const { rig, sound } = rigWith(carrier, { heldMs: 6_000 })
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 40))
    await rig.run(2_000)
    expect(sound.asked).toBe(0)
    expect(rig.said('audio')).toEqual([])
    expect(rig.page.sound(1)).toEqual([])

    const onAt = rig.clock.now()
    rig.page.say({ t: 'setAudio', stream: 1, on: true })
    await rig.run(1_000)
    const frames = framesOf(rig)
    expect(frames.length).toBeGreaterThan(12)
    expect(frames[0]?.payload[0]).toBeGreaterThanOrEqual(Math.floor(onAt / SOUND_FRAME_MS))

    rig.page.say({ t: 'setAudio', stream: 1, on: false })
    await rig.run(50)
    const upTo = framesOf(rig).length
    await rig.run(1_000)
    expect(framesOf(rig)).toHaveLength(upTo)
    expect(sound.listeners.size).toBe(0)
    expect(rig.said('audio')).toEqual([
      { t: 'audio', stream: 1, on: true, reason: null },
      { t: 'audio', stream: 1, on: false, reason: 'not-asked' },
    ])
    expect(rig.lines('media stream sound started')).toMatchObject([{ deviceId: CAMERA }])
    expect(rig.lines('media stream sound stopped')).toMatchObject([
      { deviceId: CAMERA, meta: { reason: 'not-asked' } },
    ])
  })

  it('says when the sound of the source stops, and when it is back', async () => {
    const { rig, sound } = rigWith(carrier)
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 1), true)
    await rig.run(500)
    sound.fallsSilent('failed')
    await rig.run(1_000)
    sound.silent = false
    await rig.run(500)
    expect(rig.said('audio').map(({ on, reason }) => [on, reason])).toEqual([
      [true, null],
      [false, 'failed'],
      [true, null],
    ])
    const jumps = framesOf(rig).filter(({ header }) => header.flags.discontinuity)
    expect(jumps).toHaveLength(1)
  })

  it('asked for and not there: the page and the log are told why', async () => {
    const { rig, sound } = rigWith(carrier)
    sound.silent = true
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 1), true)
    sound.fallsSilent('unsupported-codec')
    await rig.run(100)
    expect(rig.said('audio')).toEqual([
      { t: 'audio', stream: 1, on: false, reason: 'unsupported-codec' },
    ])
    expect(rig.lines('media stream sound cannot be given')).toMatchObject([
      { deviceId: CAMERA, meta: { stream: 1, reason: 'unsupported-codec' } },
    ])
  })

  it('has one config before the first frame, and another when it changes', async () => {
    const { rig, sound } = rigWith(carrier)
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 1), true)
    await rig.run(500)
    // The same said by another object is no change.
    sound.config = configOf(16_000)
    await rig.run(500)
    sound.config = configOf(48_000)
    await rig.run(500)
    const media = rig.page.sound(1)
    const configs = media.filter(({ header }) => header.kind === 'audio-config')
    expect(configs.map(({ payload }) => decodeAudioConfig(payload))).toMatchObject([
      { ok: true, value: { codec: 'aac', sampleRate: 16_000 } },
      { ok: true, value: { sampleRate: 48_000 } },
    ])
    expect(media[0]?.header.kind).toBe('audio-config')
    let epoch = 0
    for (const { header } of media) {
      if (header.kind === 'audio-config') epoch = header.epoch
      expect(header.epoch).toBe(epoch)
    }
  })

  it('has its config again before the first frame, on a new stream and after every "on"', async () => {
    const { rig } = rigWith(carrier)
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 1), true)
    await rig.run(500)
    rig.page.say({ t: 'setAudio', stream: 1, on: false })
    await rig.run(500)
    rig.page.say({ t: 'setAudio', stream: 1, on: true })
    await rig.run(500)
    await rig.open(2, CAMERA, new SyntheticCamera(rig.clock, LOW, 1), true)
    await rig.run(500)
    const starts = (stream: number): readonly number[] =>
      rig.page
        .sound(stream)
        .flatMap(({ header }, at) => (header.kind === 'audio-config' ? [at] : []))
    const upToOff = framesOf(rig).findIndex(({ header }) => header.epoch === 2)
    expect(starts(1)).toEqual([0, upToOff + 1])
    expect(starts(2)).toEqual([0])
    // `off` is no news for the person.
    expect(rig.said('audio').flatMap(({ reason }) => reason ?? [])).toEqual(['not-asked'])
  })

  it('never steps back in time: what a clock was ahead by is left out', async () => {
    const { rig, sound } = rigWith(carrier)
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 1), true)
    await rig.run(1_000)
    // 300 ms ahead for one frame, and right again from the next one on.
    sound.gives(new Uint8Array([1]), 300)
    await rig.run(1_000)
    const times = timesOf(framesOf(rig))
    expect(stepsOf(times).every((step) => step >= SOUND_FRAME_MS)).toBe(true)
    expect(Math.max(...stepsOf(times))).toBeLessThan(450)
    expect(times.length).toBeGreaterThan(22)
  })

  it('leaves out a frame that the wire does not take, and goes on', async () => {
    const { rig, sound } = rigWith(carrier)
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 1), true)
    await rig.run(500)
    const before = framesOf(rig).length
    for (const bytes of [0, 9_000]) sound.gives(new Uint8Array(bytes))
    await rig.run(500)
    expect(framesOf(rig).length).toBeGreaterThan(before + 5)
    expect(rig.lines('media stream sound: a frame cannot be sent and is left out')).toHaveLength(1)
    expect(rig.said('ended')).toEqual([])
  })

  it('goes on whole while the pictures are dropped for a slow line', async () => {
    const path = { bitsPerSecond: 10_000_000, roundTripMs: 20 }
    const { rig } = rigWith(carrier, {}, path)
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 5), true)
    await rig.run(15_000)
    expect(rig.said('drop').length).toBeGreaterThan(0)
    const frames = framesOf(rig)
    expect(frames.length).toBeGreaterThan(220)
    expect(stepsOf(timesOf(frames)).every((step) => step === SOUND_FRAME_MS)).toBe(true)
    expect(Math.max(...frames.map(({ at, header }) => at - header.timeMs))).toBeLessThan(600)
  })

  it('is thrown away, not kept, on a line that carries nothing', async () => {
    // Shorter than what ends a connection.
    const [stopsAt, goesOnAt] = [1_000, 9_000]
    const leavesAt = (from: number, bits: number): number =>
      (from >= stopsAt && from < goesOnAt ? goesOnAt : from) + (bits * 1000) / HOME.bitsPerSecond
    const { rig } = rigWith(carrier, {}, { ...HOME, leavesAt })
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 1), true)
    await rig.run(goesOnAt + 3_000)
    expect(rig.lines('media session ended')).toEqual([])
    const late = framesOf(rig).filter(({ at, header }) => at - header.timeMs > 200)
    expect(Math.max(...late.map(({ at }) => at))).toBeLessThan(goesOnAt + 100)
    // 8 s are 125 frames, and 1.5 s may be on their way.
    expect(late.length).toBeLessThan(28)
    const heard = framesOf(rig).map(({ payload }) => payload[0] ?? 0)
    const holes = stepsOf(heard).filter((step) => step !== 1)
    expect(holes).toHaveLength(1)
    rig.session.close('normal')
    const [ended] = rig.lines('media stream ended')
    const shed = (holes[0] ?? 0) - 1
    // The total, and the one reason it has here.
    expect(ended?.meta['sound']).toMatchObject({ shed, silence: null })
    expect(ended?.meta['sound']).toHaveProperty('shedBy', { 'not-confirmed': shed })
  })

  it('is given up with its stream, also when that never showed anything', async () => {
    const { rig, sound } = rigWith(carrier)
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 1), true)
    await rig.run(300)
    rig.page.say({ t: 'close', stream: 1 })
    await rig.run(50)
    expect([sound.listeners.size, sound.released]).toEqual([0, 1])
  })

  it('two streams of a camera hear the same moment at the same moment', async () => {
    const { rig } = rigWith(carrier, { heldMs: 6_000 })
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 5), true)
    await rig.run(1_517)
    await rig.open(2, CAMERA, new SyntheticCamera(rig.clock, LOW, 30), true)
    await rig.run(1_000)
    const heard = (stream: number): ReadonlyMap<number, number> => {
      const run = rig.said('run').find((said) => said.stream === stream)
      return new Map(
        framesOf(rig, stream).map(({ header, payload }) => [
          payload[0] ?? -1,
          (run?.atMs ?? 0) + header.timeMs - (run?.ptsBase ?? 0),
        ]),
      )
    }
    const [first, second] = [heard(1), heard(2)]
    const both = [...first.keys()].filter((number) => second.has(number))
    expect(both.length).toBeGreaterThan(15)
    for (const number of both) {
      expect(Math.abs((first.get(number) ?? 0) - (second.get(number) ?? 0))).toBeLessThanOrEqual(2)
    }
  })

  it('goes on through a source that was dialled again, in the run of its pictures', async () => {
    const { rig } = rigWith(carrier, { delayMs: 200 })
    const camera = new SyntheticCamera(rig.clock, LOW, 10)
    await rig.open(1, CAMERA, camera, true)
    await rig.run(1_000)
    camera.restart(1)
    await rig.run(1_000)
    const frames = framesOf(rig)
    const numbers = frames.map(({ payload }) => payload[0] ?? 0)
    expect(stepsOf(numbers).every((step) => step === 1)).toBe(true)
    expect(new Set(frames.map(({ header }) => header.run))).toEqual(new Set([1, 2]))
    // Each run has the config before its first frame, though it did not change.
    const media = rig.page.sound(1)
    for (const run of [1, 2]) {
      const kinds = media
        .filter(({ header }) => header.run === run)
        .map(({ header }) => header.kind)
      expect(kinds.filter((kind) => kind === 'audio-config')).toHaveLength(1)
      expect(kinds[0]).toBe('audio-config')
    }
    expect(rig.said('audio')).toHaveLength(1)
  })

  it('stays as it is when Automatic goes to another quality', async () => {
    const steps = new FakeSteps(() => rig.clock)
    const rig: SessionRig = new SessionRig(
      carrier,
      { bitsPerSecond: 50_000_000, roundTripMs: 20 },
      {
        opener: {
          open: async () => {
            const { pictures } = steps.picturesOf('low')
            return { ok: true, opened: { ...OPENED, audio: true }, auto: steps, sound, ...pictures }
          },
        },
      },
    )
    const sound = new SyntheticSound(rig.clock)
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 1), true)
    await rig.run(30_000)
    expect(rig.said('run').length).toBeGreaterThan(1)
    expect(sound.asked).toBe(1)
    expect(rig.said('audio')).toHaveLength(1)
    const numbers = framesOf(rig).map(({ payload }) => payload[0] ?? 0)
    expect(stepsOf(numbers).every((step) => ((step + 256) & 0xff) === 1)).toBe(true)
    rig.page.say({ t: 'setAudio', stream: 1, on: false })
    await rig.run(100)
    expect(sound.listeners.size).toBe(0)
    expect(rig.said('refused')).toEqual([])
  })

  it('is not given to who may not see the camera any more, and can always be ended', async () => {
    let may = true
    const rig = new SessionRig(carrier, HOME, { gate: { ...OPEN_GATE, mayPlay: () => may } })
    const sound = new SyntheticSound(rig.clock)
    rig.sounds.set(CAMERA, sound)
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 1))
    may = false
    rig.page.say({ t: 'setAudio', stream: 1, on: true })
    await rig.run(500)
    expect(rig.said('refused')).toMatchObject([{ command: 'setAudio', reason: 'not-found' }])
    expect(sound.asked).toBe(0)
    may = true
    rig.page.say({ t: 'setAudio', stream: 1, on: true })
    await rig.run(100)
    // The refusal ended nothing: the stream is there, and has its sound now.
    expect(sound.asked).toBe(1)
    may = false
    rig.page.say({ t: 'setAudio', stream: 1, on: false })
    await rig.run(100)
    expect(sound.listeners.size).toBe(0)
  })
})

describe('the clock of the pictures', () => {
  const lateAfter = (clock: PictureClock, lateness: (n: number) => number, count: number): void => {
    for (let n = 0; n < count; n += 1) clock.came(n * 40, 1_000 + n * 40 + lateness(n))
  }

  it('stays where it is for uneven arrivals and for a line that stood still', () => {
    const clock = new PictureClock()
    clock.begin(0, 1_000)
    lateAfter(clock, (n) => (n > 100 && n < 175 ? (175 - n) * 40 : (n % 3) * 30), 400)
    expect(clock.timeOf(2_000)).toBe(1_000)
  })

  it('follows a camera whose clock runs otherwise, a step at a time', () => {
    const slow = new PictureClock()
    slow.begin(0, 1_000)
    lateAfter(slow, (n) => n * 0.04, 10_000)
    expect(Math.abs(slow.timeOf(1_000 + 400_000 + 400) - 400_000)).toBeLessThanOrEqual(110)
    const fast = new PictureClock()
    fast.begin(0, 1_000)
    lateAfter(fast, (n) => n * -0.04, 10_000)
    expect(Math.abs(fast.timeOf(1_000 + 400_000 - 400) - 400_000)).toBeLessThanOrEqual(110)
  })
})
