/**
 * planning#1383 — the Where row of a personal device reads `personal-device-app.getMovement`, a
 * `caller: 'required'` method. An addon's call holds no session, so the addon's link chain
 * (`callerRequiredLink`) refuses it by name: the row never appeared. The two hero reads now carry
 * the router's caller and forward it. These specs run the REAL link chain, the real stay service
 * (its owner-or-admin gate) and the real hero service — only the stored trail is a fixture.
 */
import { createTRPCUntypedClient, type TRPCLink } from '@trpc/client'
import type { AnyRouter } from '@trpc/server'
import {
  DeviceRole,
  DeviceType,
  LocaleSchema,
  PersonalDeviceMovementSchema,
  SWITCH_DEFAULT_OPTIONS,
} from '@dominevo/types'
import type { CapCaller, IScopedLogger } from '@dominevo/types'
import { frameworkCatalogLookup } from '@dominevo/types/node'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { callerRequiredLink } from '../../../kernel/moleculer/caller-required-link.js'
import { localProviderLink } from '../../../kernel/moleculer/trpc-links.js'
import { StayService } from '../../personal-devices/stays/stay-service.js'
import { STAY_LATITUDE_KEY } from '../../personal-devices/stays/stay-trail.js'
import { HeroLayoutService, movementReader } from '../hero-layout-service.js'

/** What the stay provider receives off the wire: the fields `getMovement` reads. */
const MovementInput = z.object({
  deviceId: z.number(),
  locale: LocaleSchema,
  caller: z.object({ userId: z.string(), isAdmin: z.boolean() }),
})

const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const owner: CapCaller = { userId: 'alice', isAdmin: false }
const stranger: CapCaller = { userId: 'bob', isAdmin: false }
const admin: CapCaller = { userId: 'root', isAdmin: true }

interface Line {
  readonly level: 'debug' | 'warn'
  readonly message: string
}

function harness() {
  const lines: Line[] = []
  const line =
    (level: 'debug' | 'warn') =>
    (message: string): void => {
      lines.push({ level, message })
    }
  const logger: IScopedLogger = {
    debug: line('debug'),
    info: line('warn'),
    warn: line('warn'),
    error: line('warn'),
    child: () => logger,
    withTags: () => logger,
  }
  const stays = new StayService({
    logger,
    now: () => NOW,
    ownerOf: async (deviceId) => (deviceId === 5 ? 'alice' : null),
    ownerSinceOf: async () => null,
    saved: { first: async () => null, last: async () => null, overlapping: async () => [] },
    readCoordinate: async (_deviceId, key) => ({
      held: null,
      heldAtMs: null,
      points: [
        { atMs: NOW - 10 * HOUR, value: key === STAY_LATITUDE_KEY ? 45 : 9 },
        { atMs: NOW - 2 * HOUR, value: key === STAY_LATITUDE_KEY ? 45 : 9 },
      ],
      truncated: false,
    }),
    places: async () => [],
    reverse: async () => ({ state: 'found', address: { displayName: 'Via Roma 1' } }),
  })
  const getMovement = vi.spyOn(stays, 'getMovement')
  const warn = vi.fn()
  const links: Array<TRPCLink<AnyRouter>> = [
    callerRequiredLink({ addonId: 'core-blocks', logger: () => ({ warn }) }),
    localProviderLink({
      getByName: (cap: string) =>
        cap === 'personal-device-app'
          ? { getMovement: (input: unknown) => stays.getMovement(MovementInput.parse(input)) }
          : null,
    }),
  ]
  const client = createTRPCUntypedClient({ links })
  const hero = new HeroLayoutService({
    logger,
    now: () => NOW,
    lookups: frameworkCatalogLookup,
    reader: {
      device: async () => ({
        type: DeviceType.PersonalDevice,
        role: DeviceRole.PersonalPhone,
        name: 'Phone',
        online: true,
        features: [],
      }),
      caps: async () => [{ capName: 'location' }],
      slice: async () => ({ latitude: 45, longitude: 9, lastChangedAt: 1 }),
      remoteCommands: async () => 0,
      switchOptions: async () => SWITCH_DEFAULT_OPTIONS,
      powerSupplySettable: async () => null,
      movement: movementReader(async (input) =>
        PersonalDeviceMovementSchema.parse(
          await client.query('personalDeviceApp.getMovement', input),
        ),
      ),
    },
  })
  return { hero, getMovement, lines, warn }
}

const hasWhere = (value: unknown): boolean => JSON.stringify(value).includes('"where"')

describe('the Where row through the addon link chain', () => {
  it('the owner sees it', async () => {
    const { hero, getMovement } = harness()
    const detail = await hero.getDetail({ deviceId: 5, locale: 'en', caller: owner })
    expect(hasWhere(detail)).toBe(true)
    expect(getMovement).toHaveBeenCalledWith(expect.objectContaining({ caller: owner }))
    expect(hasWhere(await hero.getHeroModel({ deviceId: 5, caller: owner }))).toBe(true)
  })

  it('an administrator sees it', async () => {
    const { hero } = harness()
    expect(hasWhere(await hero.getDetail({ deviceId: 5, locale: 'en', caller: admin }))).toBe(true)
  })

  it('another person gets the card without it, and no warning on every open', async () => {
    const { hero, lines, warn } = harness()
    const detail = await hero.getDetail({ deviceId: 5, locale: 'en', caller: stranger })
    expect(detail).not.toBeNull()
    expect(hasWhere(detail)).toBe(false)
    expect(lines.filter((l) => l.level === 'warn')).toEqual([])
    expect(warn).not.toHaveBeenCalled()
  })

  it('a call with no caller (a system call) gets the card without it and asks nobody', async () => {
    const { hero, getMovement, warn } = harness()
    // A call with no session reaches the provider without the field the type requires.
    const detail = await Reflect.apply(hero.getDetail, hero, [{ deviceId: 5, locale: 'en' }])
    expect(detail).not.toBeNull()
    expect(hasWhere(detail)).toBe(false)
    expect(getMovement).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })
})
