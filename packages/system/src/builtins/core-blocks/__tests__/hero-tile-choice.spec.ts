import { DeviceRole, DeviceType, SWITCH_DEFAULT_OPTIONS } from '@dominevo/types'
import type { CapCaller, IScopedLogger, TileChoice } from '@dominevo/types'
import { frameworkCatalogLookup } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'
import { HeroLayoutService, type HeroLayoutReader } from '../hero-layout-service.js'

interface Logged {
  readonly message: string
  readonly tags: unknown
}

const SESSION: CapCaller = { userId: 'alice', isAdmin: false }

function logger(into: Logged[]): IScopedLogger {
  const line = (message: string, ctx?: { tags?: unknown }): void => {
    into.push({ message, tags: ctx?.tags })
  }
  const self: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: line,
    error: line,
    child: () => self,
    withTags: () => self,
  }
  return self
}

function service(
  tileChoice: TileChoice | null,
  logs: Logged[],
  clock: { now: number } = { now: 1_700_000_000_000 },
): HeroLayoutService {
  const reader: Partial<HeroLayoutReader> = {}
  return new HeroLayoutService({
    logger: logger(logs),
    now: () => clock.now,
    lookups: frameworkCatalogLookup,
    reader: {
      device: async () => ({
        type: DeviceType.Switch,
        role: DeviceRole.SwitchHeater,
        name: 'Stove',
        online: true,
        features: [],
        tileChoice,
      }),
      caps: async () => ['switch'],
      slice: async () => ({ on: true, lastChangedAt: 1 }),
      remoteCommands: async () => 0,
      switchOptions: async () => SWITCH_DEFAULT_OPTIONS,
      powerSupplySettable: async () => true,
      ...reader,
    },
  })
}

const ask = (s: HeroLayoutService) => s.getDetail({ caller: SESSION, deviceId: 7, locale: 'en' })

describe('the operator tile choice in the hero service', () => {
  it('serves the picker options and the stored choice of a device', async () => {
    const stored: TileChoice = { primaryControl: 'turnOn' }
    const options = await service(stored, []).getTileChoiceOptions({
      deviceId: 7,
      locale: 'en',
    })
    expect(options?.stored).toEqual(stored)
    expect(options?.controls.map((c) => c.id)).toContain('turnOn')
    expect(options?.stale).toEqual([])
  })

  it('a stored key that no longer exists renders as automatic, logs one tagged line per window, and keeps the choice', async () => {
    const logs: Logged[] = []
    const clock = { now: 1_700_000_000_000 }
    const stored: TileChoice = { primaryValue: 'measurement:gone' }
    const s = service(stored, logs, clock)
    const auto = await ask(service(null, []))
    const detail = await ask(s)
    expect(detail?.tile.value).toEqual(auto?.tile.value)
    await ask(s)
    expect(logs).toHaveLength(1)
    expect(logs[0]?.tags).toEqual({ deviceId: 7 })
    clock.now += 11 * 60_000
    await ask(s)
    expect(logs).toHaveLength(2)
    const options = await s.getTileChoiceOptions({ deviceId: 7, locale: 'en' })
    expect(options?.stored).toEqual(stored)
    expect(options?.stale).toEqual(['measurement:gone'])
  })

  it('a valid choice logs nothing', async () => {
    const logs: Logged[] = []
    await ask(service({ primaryControl: 'turnOn' }, logs))
    expect(logs).toEqual([])
  })
})
