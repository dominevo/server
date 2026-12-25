import {
  EventCategory,
  MEDIA_PLAYER_NOT_CONNECTED_MESSAGE,
  MEDIA_PLAYER_NOT_READ_AT,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import type { DlnaTiming } from '../devices/dlna-timing.js'
import { type FakeOptions, FakeRenderer } from './support/fake-renderer.js'
import { configOf, type Rig, rig } from './support/rig.js'
import { until, wait } from './support/until.js'

const LINK = 'http://192.0.2.1:4000/addon/media-library/link/file/m7?u=ann&exp=9&sig=topsecret'
const PLAIN = 'http://192.0.2.1:4000/addon/media-library/link/file/m7'
const HOUR = 3_600_000
const FILM = {
  deviceId: 41,
  mediaId: LINK,
  mediaType: 'video',
  contentType: 'video/mp4',
  title: 'Film',
}

const tvs: FakeRenderer[] = []
const rigs: Rig[] = []
async function setup(
  options: FakeOptions = {},
  timing: Partial<DlnaTiming> = {},
): Promise<{ tv: FakeRenderer; r: Rig }> {
  const tv = await new FakeRenderer(options).on()
  const r = rig(configOf(tv), { timing })
  tvs.push(tv)
  rigs.push(r)
  await r.device.onActivate()
  await until('the first reading', () => r.slice().state !== 'off')
  return { tv, r }
}
afterEach(async () => {
  await Promise.all(rigs.splice(0).map((r) => r.device.removeDevice()))
  await Promise.all(tvs.splice(0).map((tv) => tv.off()))
})

const said = (r: Rig, text: string): boolean => r.logs.some((l) => l.msg.includes(text))
const plays = async (r: Rig): Promise<void> => {
  await r.player.playMedia?.(FILM)
  await until('playing', () => r.slice().state === 'playing')
}

describe('a renderer as a media player', () => {
  it('reads idle with its volume, and owns no timer while it is idle', async () => {
    const { tv, r } = await setup()
    expect(r.slice()).toMatchObject({ state: 'idle', volumeLevel: 20, isMuted: false })
    const asked = tv.actions.length
    await wait(120)
    expect(tv.actions).toHaveLength(asked)
  })

  it('the core looks at an idle renderer once a minute, which is how a foreign film shows', async () => {
    const { tv, r } = await setup()
    expect(r.policies).toEqual([
      { integrationId: `dlna:${tv.udn}`, minIntervalMs: 60_000, batch: false, push: 'none' },
    ])
    tv.playsForeign('http://192.0.2.50/other.mp4?token=x')
    await r.look()
    await until('busy', () => r.slice().state === 'playing')
    expect(r.slice().contentId).toBe('http://192.0.2.50/other.mp4')
  })

  it('plays a film and tells its address without the signature', async () => {
    const { tv, r } = await setup()
    await plays(r)
    expect(tv.uri).toBe(LINK)
    expect(r.slice()).toMatchObject({ contentId: PLAIN, duration: 7_200_000 })
    expect(JSON.stringify([r.slices, r.logs])).not.toContain('topsecret')
  })

  it('stops what plays before it hands over a film, and asks again when Play comes too early', async () => {
    const { tv, r } = await setup({ playRefusals: 2 })
    tv.playsForeign('http://192.0.2.50/other.mp4')
    await plays(r)
    expect(tv.count('Stop')).toBe(1)
    expect(tv.count('Play')).toBe(3)
  })

  it('pauses, resumes, seeks and sets the volume', async () => {
    const { tv, r } = await setup({ volumeMax: 50 })
    await plays(r)
    await r.player.pause({ deviceId: 41 })
    await until('paused', () => r.slice().state === 'paused')
    await r.player.seek?.({ deviceId: 41, position: HOUR })
    await until('the new position', () => (r.slice().position ?? 0) >= HOUR)
    await r.player.play({ deviceId: 41 })
    await until('playing', () => r.slice().state === 'playing')
    await r.player.setVolume?.({ deviceId: 41, volumeLevel: 60 })
    await r.player.setMute?.({ deviceId: 41, muted: true })
    expect(tv.volume).toBe(30)
    await until('the volume', () => r.slice().volumeLevel === 60 && r.slice().isMuted === true)
  })
})

describe('an address a renderer names', () => {
  it.each([
    ['of another kind', 'file:///mnt/usb/film.mp4'],
    ['that is a script', 'javascript:alert(1)'],
    ['that is no address', 'HDMI 2'],
    ['longer than any address', `http://192.0.2.50/${'a'.repeat(5_000)}`],
  ])('%s is not published, and the renderer still reads as taken', async (_what, uri) => {
    const { tv, r } = await setup()
    tv.playsForeign(uri)
    await r.player.getAcceptedFormats?.({ deviceId: 41 })
    expect(r.slice()).toMatchObject({ state: 'on', contentId: null })
  })
})

describe('the start position', () => {
  it('seeks once the film plays, and tells no position before it arrived', async () => {
    const { tv, r } = await setup({ seekRefusals: 2 })
    const before = r.slices.length
    await r.player.playMedia?.({ ...FILM, startPositionMs: HOUR })
    await until('the position', () => (r.slice().position ?? 0) >= HOUR)
    expect(tv.actions.indexOf('Seek')).toBeGreaterThan(tv.actions.indexOf('Play'))
    expect(tv.count('Seek')).toBe(3)
    const positions = r.slices.slice(before).map((s) => s.position)
    expect(positions.filter((p) => p !== null && p < HOUR)).toEqual([])
    expect(said(r, 'plays from its start position')).toBe(true)
  })

  it('a renderer that cannot seek plays from the beginning, asked once, and it is said', async () => {
    const { tv, r } = await setup({ noSeek: true })
    await r.player.playMedia?.({ ...FILM, startPositionMs: HOUR })
    await until('playing', () => r.slice().state === 'playing')
    expect(tv.count('Seek')).toBe(1)
    expect(r.slice().position).toBeLessThan(HOUR)
    expect(said(r, 'plays from the beginning: the seek was refused')).toBe(true)
  })

  it('a film the renderer never plays ends in an error, within the bound', async () => {
    const { r } = await setup({ neverPlays: true })
    await r.player.playMedia?.(FILM)
    expect(r.slice()).toMatchObject({ state: 'buffering', contentId: null })
    await until('the end of the wait', () => r.slice().state === 'idle')
    expect(r.slice()).toMatchObject({ idleReason: 'error', contentId: null })
    expect(said(r, 'did not start playing')).toBe(true)
  })

  it('a stop during the start is the end of it', async () => {
    const { tv, r } = await setup({ neverPlays: true })
    await r.player.playMedia?.({ ...FILM, startPositionMs: HOUR })
    await r.player.stop?.({ deviceId: 41 })
    await until('idle', () => r.slice().state === 'idle')
    await wait(60)
    expect(r.slice()).toMatchObject({ state: 'idle', idleReason: 'stopped' })
    expect(tv.count('Seek')).toBe(0)
  })
})

describe('how a film ends', () => {
  it.each([
    ['at its end', 7_199_000, false, 'finished'],
    ["from the TV's own remote", HOUR, false, 'stopped'],
    ['with an error', HOUR, true, 'error'],
  ])('%s', async (_how, positionMs, failed, idleReason) => {
    const { tv, r } = await setup()
    await plays(r)
    tv.positionMs = positionMs
    await until('the position', () => (r.slice().position ?? 0) >= positionMs)
    tv.failed = failed
    tv.stops()
    await until('idle', () => r.slice().state === 'idle')
    // The renderer now says zero and still names the film: neither is something that plays.
    expect(r.slice()).toMatchObject({ idleReason, contentId: null, position: null })
  })

  it('a stop with nothing to stop is done already', async () => {
    const { tv, r } = await setup()
    await expect(r.player.stop?.({ deviceId: 41 })).resolves.toBeUndefined()
    expect(tv.count('Stop')).toBe(1)
  })

  it('by the hub, close to the end, is a stop', async () => {
    const { tv, r } = await setup()
    await plays(r)
    tv.positionMs = 7_199_000
    await until('the position', () => (r.slice().position ?? 0) >= 7_199_000)
    await r.player.stop?.({ deviceId: 41 })
    await until('idle', () => r.slice().state === 'idle')
    expect(r.slice().idleReason).toBe('stopped')
  })

  it('by another sender: the renderer names the other film', async () => {
    const { tv, r } = await setup()
    await plays(r)
    tv.playsForeign('http://192.0.2.50/other.mp4')
    await until('the other film', () => r.slice().contentId === 'http://192.0.2.50/other.mp4')
    expect(r.slice().state).toBe('playing')
  })

  it('by a switched off TV: the last state stands a moment, then off, and it comes back', async () => {
    const { tv, r } = await setup()
    await plays(r)
    const port = Number(new URL(tv.base).port)
    await tv.off()
    await until('it is noticed', () => said(r, 'stopped answering'))
    expect(r.slice().state).toBe('playing')
    await until('off', () => r.slice().state === 'off')
    expect(r.device.online).toBe(false)
    tv.stops()
    await tv.on(port)
    await r.look()
    await until('back', () => r.slice().state === 'idle')
    expect(r.device.online).toBe(true)
  })
})

describe('a renderer that does not name what it plays', () => {
  it('is taken to play the film it was handed, until the length changes', async () => {
    const { tv, r } = await setup({ silentAddress: true })
    await plays(r)
    expect(r.slice().contentId).toBe(PLAIN)
    tv.durationMs = 1_800_000
    await until('somebody else', () => r.slice().state === 'on')
    expect(r.slice().contentId).toBeNull()
  })
})

describe('refusals', () => {
  it.each([
    ['no type', { contentType: undefined }, 'type'],
    ['a type it does not take', { contentType: 'video/x-matroska' }, 'does not take'],
    ['no web address', { mediaId: 'movie-7' }, 'web address'],
  ])('%s: nothing is sent', async (_what, change, message) => {
    const { tv, r } = await setup()
    await expect(r.player.playMedia?.({ ...FILM, ...change })).rejects.toThrow(message)
    expect(tv.count('SetAVTransportURI')).toBe(0)
  })

  it('a renderer that is off refuses in the words the media library knows', async () => {
    const { tv, r } = await setup()
    await tv.off()
    await expect(r.player.playMedia?.(FILM)).rejects.toThrow(MEDIA_PLAYER_NOT_CONNECTED_MESSAGE)
  })

  it('subtitles are left out for a renderer that does not take them, sent to one that does', async () => {
    const subtitles = [
      {
        url: 'http://192.0.2.1/s.vtt?sig=s',
        language: null,
        label: 'it',
        format: 'webvtt' as const,
      },
    ]
    const film = { ...FILM, subtitles, activeSubtitleIndex: 0 }
    const without = await setup()
    await without.r.player.playMedia?.(film)
    expect(without.tv.metadata).not.toContain('s.vtt')
    expect(said(without.r, 'subtitles left out')).toBe(true)
    const taking = await setup({ sink: 'http-get:*:video/mp4:*,http-get:*:text/vtt:*' })
    await taking.r.player.playMedia?.(film)
    expect(taking.tv.metadata).toContain('s.vtt')
  })
})

describe('renderers that behave badly', () => {
  it('a slow one plays, handed the film once', async () => {
    const { tv, r } = await setup({ delayMs: 40 })
    await plays(r)
    expect(r.slice().contentId).toBe(PLAIN)
    expect(tv.count('SetAVTransportURI')).toBe(1)
  })

  it('one that answers no XML reads as off in the end, and throws nowhere', async () => {
    const { tv, r } = await setup()
    await plays(r)
    tv.options = { malformed: true }
    await until('off', () => r.slice().state === 'off')
  })

  it('one that does not say its formats is given the plainest, and it is said', async () => {
    const { r } = await setup({ sink: null })
    const formats = await r.player.getAcceptedFormats?.({ deviceId: 41 })
    expect(formats).toMatchObject({ containers: ['mp4'], videoCodecs: ['h264'], hdr: false })
    expect(said(r, 'the plainest are assumed')).toBe(true)
  })
})

describe('asking for the formats', () => {
  it('reads the renderer too, so a film started a moment ago shows as busy', async () => {
    const { tv, r } = await setup()
    tv.playsForeign('http://192.0.2.50/other.mp4')
    await r.player.getAcceptedFormats?.({ deviceId: 41 })
    expect(r.slice()).toMatchObject({
      state: 'playing',
      contentId: 'http://192.0.2.50/other.mp4',
    })
  })
})

describe('where the renderer is', () => {
  it('a new address is kept when the old one is dead', async () => {
    const { tv, r } = await setup()
    await tv.off()
    await tv.on()
    await r.device.seenAt(configOf(tv))
    expect(r.persisted.at(-1)).toMatchObject({ location: tv.location })
    await plays(r)
  })

  it('a second address of a renderer that answers changes nothing', async () => {
    const { r } = await setup()
    const other = await new FakeRenderer().on()
    tvs.push(other)
    await plays(r)
    await r.device.seenAt(configOf(other))
    expect(r.persisted).toEqual([])
    expect(r.slice().state).toBe('playing')
  })

  const moves = (r: Rig): unknown[] =>
    r.logs.filter((l) => l.msg.startsWith('dlna renderer moved')).map((l) => l.opts)
  async function twin(): Promise<FakeRenderer> {
    const other = await new FakeRenderer({ name: 'twin' }).on()
    tvs.push(other)
    return other
  }

  it('right after a boot the present address is asked first', async () => {
    const tv = await new FakeRenderer().on()
    tvs.push(tv)
    const r = rig(configOf(tv))
    rigs.push(r)
    await r.device.onActivate()
    await r.device.seenAt(configOf(await twin()))
    expect(r.persisted).toEqual([])
    expect(r.device.online).toBe(true)
  })

  it('a renderer that never answered is asked at its present address before it moves', async () => {
    const { tv, r } = await setup()
    const port = Number(new URL(tv.base).port)
    await tv.off()
    await until('off', async () => {
      await r.look()
      return r.slice().state === 'off'
    })
    await tv.on(port)
    await r.device.seenAt(configOf(await twin()))
    expect(r.persisted).toEqual([])
  })

  it('nothing moves while a film plays, whatever the description does', async () => {
    const { tv, r } = await setup()
    await plays(r)
    tv.options = { onDescription: (_req, res) => res.destroy() }
    const other = await twin()
    await r.device.seenAt(configOf(other))
    expect(r.persisted).toEqual([])
    expect(r.slice()).toMatchObject({ state: 'playing', contentId: PLAIN })
    expect(other.actions).toEqual([])
  })

  it('one description that fails is not a renderer that is gone', async () => {
    const { tv, r } = await setup()
    let failed = 0
    tv.options = {
      onDescription: (_req, res) => {
        if (failed++ === 0) res.destroy()
        else res.end(tv.description(tv.base))
      },
    }
    await r.device.seenAt(configOf(await twin()))
    expect(failed).toBe(2)
    expect(r.persisted).toEqual([])
  })

  it('two that claim to be this renderer: the present one stays, and both are named once', async () => {
    const { tv, r } = await setup()
    const other = await twin()
    await r.device.seenAt(configOf(other))
    await r.device.seenAt(configOf(other))
    expect(r.persisted).toEqual([])
    const told = r.logs.filter((l) => l.msg.includes('two addresses answer'))
    expect(told).toHaveLength(1)
    expect(told[0]?.opts).toMatchObject({
      meta: { present: new URL(tv.base).host, other: new URL(other.base).host },
    })
  })

  it('goes back when the address it moved to is silent and the former one answers', async () => {
    const { tv, r } = await setup()
    const home = configOf(tv)
    const port = Number(new URL(tv.base).port)
    await tv.off()
    const other = await twin()
    const away = configOf(other)
    await r.device.seenAt(away)
    expect(r.persisted.at(-1)).toMatchObject({ location: away.location })
    await tv.on(port)
    // While the one it moved to answers, that one is kept.
    await r.look()
    expect(r.persisted).toHaveLength(1)
    await other.off()
    await until('home again', async () => {
      await r.look()
      return r.persisted.length === 2
    })
    expect(r.persisted.at(-1)).toMatchObject({ location: home.location })
    expect(r.device.online).toBe(true)
    const [there, back] = [new URL(home.location).host, new URL(away.location).host]
    expect(moves(r)).toMatchObject([
      { meta: { from: there, to: back } },
      { meta: { from: back, to: there } },
    ])
    await plays(r)
    expect(tv.uri).toBe(LINK)
  })

  it('a renderer that is off from the start is read as off, not left waiting', async () => {
    const tv = await new FakeRenderer().on()
    const config = configOf(tv)
    await tv.off()
    const r = rig(config)
    rigs.push(r)
    expect(r.slice()).toMatchObject({ state: 'off', lastChangedAt: MEDIA_PLAYER_NOT_READ_AT })
    await r.device.onActivate()
    await until('it is read', () => r.slice().lastChangedAt !== MEDIA_PLAYER_NOT_READ_AT)
    expect(r.slice().state).toBe('off')
  })

  it('a device disabled from the start is read as off', async () => {
    const tv = await new FakeRenderer().on()
    tvs.push(tv)
    const r = rig(configOf(tv), { disabled: true })
    rigs.push(r)
    await r.device.onActivate()
    expect(r.slice().state).toBe('off')
    expect(r.slice().lastChangedAt).not.toBe(MEDIA_PLAYER_NOT_READ_AT)
  })

  it('tells the hub what it is, again when it moved', async () => {
    const { tv, r } = await setup()
    expect(r.declared).toHaveLength(1)
    expect(r.declared[0]).toMatchObject({
      deviceId: 41,
      identifiers: { 'vendor-uid': { value: `upnp:${tv.udn}` } },
    })
    await tv.off()
    await tv.on()
    await r.device.seenAt(configOf(tv))
    await until('it is told again', () => r.declared.length === 2)
  })

  it('another device at the kept address is not taken for this one', async () => {
    const stranger = await new FakeRenderer({ udn: 'stranger' }).on()
    tvs.push(stranger)
    const r = rig({ ...configOf(stranger), udn: 'mine' })
    rigs.push(r)
    await r.device.onActivate()
    await until('it is said', () => said(r, 'does not answer'))
    expect(r.slice().state).toBe('off')
    expect(stranger.actions).toEqual([])
  })

  it('a kept address on another host is never asked', async () => {
    const tv = await new FakeRenderer().on()
    tvs.push(tv)
    const r = rig({ ...configOf(tv), host: '192.0.2.7' })
    rigs.push(r)
    await r.device.onActivate()
    await until('it is said', () => said(r, 'does not answer'))
    expect(tv.requests).toEqual([])
  })

  it('a disabled device is not asked, and is again when enabled', async () => {
    const { tv, r } = await setup()
    r.toggle(EventCategory.DeviceDisabled)
    expect(r.slice().state).toBe('off')
    const asked = tv.requests.length
    await r.device.seenAt(configOf(tv))
    expect(tv.requests).toHaveLength(asked)
    r.toggle(EventCategory.DeviceEnabled)
    await until('idle', () => r.slice().state === 'idle')
  })

  it('every line about the device carries its id', async () => {
    const { r } = await setup()
    await plays(r)
    expect(r.logs.length).toBeGreaterThan(0)
    for (const line of r.logs) expect(line.opts).toMatchObject({ tags: { deviceId: 41 } })
  })
})
