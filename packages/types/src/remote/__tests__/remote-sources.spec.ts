import { describe, expect, it } from 'vitest'
import {
  EMPTY_MEDIA_COMMANDS,
  MediaCommandMapSchema,
  readStoredMediaCommands,
} from '../media-commands.js'
import { RemoteAssumedStateSchema } from '../remote-config.js'
import {
  findChannelSource,
  nativeInputSources,
  type RemoteSource,
  RemoteSourceSchema,
  remoteSourceDigitRoles,
  resolveRemoteSource,
} from '../remote-sources.js'

const action = {
  kind: 'cap' as const,
  deviceId: 3,
  cap: 'ir-transmitter',
  method: 'send',
}
const binding = { action }
const digits = Object.fromEntries(Array.from({ length: 10 }, (_, d) => [`digit_${d}`, binding]))

const RAI1: RemoteSource = { id: 'rai1', name: 'Rai 1', kind: 'channel', number: '1' }
const C24: RemoteSource = { id: 'c24', name: 'Canale 24', kind: 'channel', number: '25' }
const HDMI: RemoteSource = { id: 'hdmi1', name: 'HDMI 1', kind: 'input', binding }

function parse(sources: readonly unknown[]) {
  return MediaCommandMapSchema.safeParse({
    ...EMPTY_MEDIA_COMMANDS,
    roles: { ...digits },
    sources,
  })
}

describe('declared sources: one set, kind is metadata', () => {
  it('a remote that declares none has none, and the stored configs of before still parse', () => {
    const { sources: _s, stepDelayMs: _d, ...stored } = EMPTY_MEDIA_COMMANDS
    const parsed = MediaCommandMapSchema.safeParse(stored)
    expect(parsed.success && parsed.data.sources).toEqual([])
    expect(parsed.success && parsed.data.stepDelayMs).toBe(500)
  })

  it('accepts a channel by number, an input by binding and an app by binding', () => {
    const app: RemoteSource = { id: 'nf', name: 'Netflix', kind: 'app', binding }
    expect(parse([RAI1, C24, HDMI, app]).success).toBe(true)
  })

  it('a channel may carry both a binding and a number', () => {
    expect(parse([{ ...RAI1, binding }]).success).toBe(true)
  })

  it('refuses a source with neither a binding nor a number', () => {
    expect(RemoteSourceSchema.safeParse({ id: 'x', name: 'X', kind: 'input' }).success).toBe(false)
  })

  it('refuses a number on anything but a channel', () => {
    expect(
      RemoteSourceSchema.safeParse({ id: 'x', name: 'X', kind: 'input', number: '4', binding })
        .success,
    ).toBe(false)
  })

  it('types a number-only channel through its digit roles, and a bound source through none', () => {
    expect(remoteSourceDigitRoles(C24)).toEqual(['digit_2', 'digit_5'])
    expect(remoteSourceDigitRoles({ ...C24, binding })).toEqual([])
    expect(remoteSourceDigitRoles(HDMI)).toEqual([])
  })

  it('leaves whether a digit resolves to the service: the schema cannot see native keys', () => {
    const roles = { ...digits }
    delete roles['digit_5']
    expect(
      MediaCommandMapSchema.safeParse({ ...EMPTY_MEDIA_COMMANDS, roles, sources: [C24] }).success,
    ).toBe(true)
  })

  it('refuses a repeated id, a repeated name and a repeated channel number', () => {
    expect(parse([RAI1, { ...C24, id: 'rai1' }]).success).toBe(false)
    expect(parse([RAI1, { ...C24, name: 'rai 1' }]).success).toBe(false)
    expect(parse([RAI1, { ...C24, number: '1' }]).success).toBe(false)
  })

  it('refuses a name that is another channel number: the name and the number must reach one source', () => {
    expect(parse([RAI1, { ...HDMI, name: '1' }]).success).toBe(false)
  })

  it('refuses an id that is another channel number, but not a source its own number', () => {
    const five: RemoteSource = { kind: 'channel', id: 'five', name: 'Cinque', number: '5' }
    expect(parse([five, { ...HDMI, id: '5' }]).success).toBe(false)
    expect(parse([{ ...five, id: '5' }]).success).toBe(true)
  })

  it('a channel may be named by its own number', () => {
    const own: RemoteSource = { kind: 'channel', id: 'five', name: '5', number: '5' }
    expect(parse([own]).success).toBe(true)
    expect(resolveRemoteSource([own], '5')).toBe(own)
  })

  it('bounds stepDelayMs to 100..3000', () => {
    const ok = (stepDelayMs: number) =>
      MediaCommandMapSchema.safeParse({ ...EMPTY_MEDIA_COMMANDS, stepDelayMs }).success
    expect(ok(100) && ok(3000)).toBe(true)
    expect(ok(99) || ok(3001)).toBe(false)
  })

  it('resolves a source by name, by id and by channel number to the same declared source', () => {
    const all = [RAI1, C24, HDMI]
    expect(resolveRemoteSource(all, 'rai 1')).toBe(RAI1)
    expect(resolveRemoteSource(all, 'rai1')).toBe(RAI1)
    expect(resolveRemoteSource(all, '1')).toBe(RAI1)
    expect(resolveRemoteSource(all, '25')).toBe(C24)
    expect(resolveRemoteSource(all, '7')).toBeNull()
    expect(findChannelSource(all, '2')).toBeNull()
    expect(findChannelSource([HDMI], '1')).toBeNull()
  })

  it('a stored assumed state without a source parses with none', () => {
    const parsed = RemoteAssumedStateSchema.safeParse({ power: null, muted: null })
    expect(parsed.success && parsed.data.source).toBeNull()
  })

  it('a player that knows no better publishes its own names as inputs', () => {
    expect(nativeInputSources(['HDMI 1', 'TV'])).toEqual([
      { name: 'HDMI 1', kind: 'input' },
      { name: 'TV', kind: 'input' },
    ])
  })
})

describe('reading a stored map with a source of an older shape', () => {
  const good: RemoteSource = { kind: 'input', id: 'hdmi1', name: 'HDMI 1', binding }
  const oldDigits = { kind: 'digits', id: 'rai1', name: 'Rai 1', number: '1' }
  const oldSequence = { kind: 'sequence', id: 'seq', name: 'Seq', steps: ['ok'] }
  const oldIr = {
    kind: 'ir',
    id: 'hdmi2',
    name: 'HDMI 2',
    transmitterId: 3,
    payload: { kind: 'raw', timings: [9000, -4500, 560, -560] },
  }
  const stored = {
    ...EMPTY_MEDIA_COMMANDS,
    roles: { ok: binding },
    sources: [good, oldDigits, oldSequence, oldIr],
  }

  it('the write schema refuses them', () => {
    expect(MediaCommandMapSchema.safeParse(stored).success).toBe(false)
  })

  it('a read names each old row as refused and still loads the rest of the map', () => {
    const read = readStoredMediaCommands(stored)
    expect(read.success).toBe(true)
    if (!read.success) return
    expect(read.data.sources).toEqual([good])
    expect(Object.keys(read.data.roles)).toEqual(['ok'])
    expect(read.data.refusedSources?.map((r) => [r.index, r.id])).toEqual([
      [1, 'rai1'],
      [2, 'seq'],
      [3, 'hdmi2'],
    ])
  })

  it('a source that is not even an object shape is refused with no identity', () => {
    const read = readStoredMediaCommands({ ...stored, sources: [good, { kind: 'ir' }] })
    expect(read.success).toBe(true)
    if (read.success) expect(read.data.refusedSources?.[0]?.id).toBeNull()
  })

  it('a clean config carries no refused sources', () => {
    const read = readStoredMediaCommands({ ...stored, sources: [good] })
    expect(read.success && read.data.refusedSources).toBeFalsy()
  })

  it('another defect still fails the whole read', () => {
    expect(readStoredMediaCommands({ ...stored, roles: 3 }).success).toBe(false)
  })
})
