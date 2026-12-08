import { describe, expect, it } from 'vitest'
import { applyZ2mRenames, z2mNameWrite, z2mRenames, type Z2mNameWriteInput } from '../z2m-rename.js'
import { Z2mSession } from '../z2m-session.js'
import { FakeNet, ManualTimers, recordingLogger, type LogLine } from './fakes.js'
import { Z2mDevicesSchema } from '../z2m-protocol.js'
import { bridgeDevicesPayload } from './fixtures/z2m-fixtures.js'

const base: Z2mNameWriteInput = {
  currentName: 'old',
  userNamed: false,
  previousFriendlyName: 'old',
  newFriendlyName: 'new',
  stableId: 'provider-zigbee-z2m:z2m-1:0x1',
}

describe('z2mNameWrite', () => {
  const cases: Array<[string, Partial<Z2mNameWriteInput>, string]> = [
    ['already the new name', { currentName: 'new', userNamed: true }, 'keep'],
    ['operator named', { currentName: 'Kitchen door', userNamed: true }, 'keep'],
    ['system named, any current name', { currentName: 'whatever', userNamed: false }, 'rename'],
    ['legacy, still the previous friendly name', { userNamed: undefined }, 'rename'],
    [
      'legacy, still the stable id placeholder',
      { currentName: base.stableId, userNamed: undefined },
      'rename',
    ],
    ['legacy, renamed by the operator', { currentName: 'Kitchen', userNamed: undefined }, 'keep'],
  ]
  it.each(cases)('%s', (_label, patch, kind) => {
    const out = z2mNameWrite({ ...base, ...patch })
    expect(out.kind).toBe(kind)
    if (out.kind === 'rename') expect(out.name).toBe('new')
  })
})

describe('z2mRenames', () => {
  const table = (names: Record<string, string>) =>
    new Map(
      Z2mDevicesSchema.parse(
        bridgeDevicesPayload.map((d) => ({
          ...d,
          friendly_name: names[d.ieee_address] ?? d.friendly_name,
        })),
      ).map((d) => [d.ieee_address, d]),
    )
  it('reports only a changed name of a device present in both tables', () => {
    const first = bridgeDevicesPayload[0]
    if (first === undefined) throw new Error('fixture has no device')
    const prev = table({})
    const next = table({ [first.ieee_address]: 'renamed' })
    expect(z2mRenames(prev, next)).toEqual([
      {
        ieee: first.ieee_address,
        previousName: first.friendly_name,
        newName: 'renamed',
      },
    ])
    expect(z2mRenames(new Map(), next)).toEqual([])
    expect(z2mRenames(prev, prev)).toEqual([])
  })
})

describe('a renamed device in a live session', () => {
  const DOOR = '0x00158d0001a2b3c4'
  const renamedPayload = bridgeDevicesPayload.map((d) =>
    d.ieee_address === DOOR ? { ...d, friendly_name: 'door_garden' } : d,
  )

  function run(meta: { name: string; userNamed?: boolean }) {
    const net = new FakeNet()
    const calls: Array<{
      deviceId: number
      name: string
      stampUserNamed: false
    }> = []
    const lines: LogLine[] = []
    const logger = recordingLogger(lines)
    const pending: Array<Promise<void>> = []
    const session = new Z2mSession({
      integrationId: 'z2m-1',
      endpoint: { host: 'z2m.lan', port: 8080, tls: false, token: null },
      logger,
      factory: net.factory,
      timers: new ManualTimers(),
      sink: {
        join: () => {},
        connection: () => {},
        bridge: () => {},
        devices: () => {},
        state: () => {},
        availability: () => {},
        renamed: (renames) => {
          pending.push(
            applyZ2mRenames(
              {
                integrationId: 'z2m-1',
                adopted: async () => new Map([[DOOR, 7]]),
                manager: {
                  loadMeta: async () => meta,
                  setName: async (input) => {
                    calls.push(input)
                  },
                },
                logger,
              },
              renames,
            ),
          )
        },
      },
    })
    session.start()
    net.last.open()
    net.last.push('bridge/devices', bridgeDevicesPayload)
    net.last.push('bridge/devices', renamedPayload)
    return { calls, lines, done: () => Promise.all(pending) }
  }

  it('renames a system-named device with stampUserNamed false', async () => {
    const t = run({ name: 'door_front', userNamed: false })
    await t.done()
    expect(t.calls).toEqual([{ deviceId: 7, name: 'door_garden', stampUserNamed: false }])
  })

  it('keeps the name an operator set in Dominevo, and logs it', async () => {
    const t = run({ name: 'Front door', userNamed: true })
    await t.done()
    expect(t.calls).toEqual([])
    expect(t.lines.some((l) => l.message.includes('name set in Dominevo is kept'))).toBe(true)
  })
})
