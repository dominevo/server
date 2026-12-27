import {
  defineService,
  serviceSource,
  type CapCaller,
  type IServiceSourceProvider,
  type ServiceDeclaration,
  type ServiceReading,
  type ServiceSourceItems,
} from '@dominevo/types'
import { createTestLogger } from '../../app-rules/__tests__/test-logger.js'
import type { OwnerAccount } from '../service-reader.js'
import { createServicesDoor } from '../services-door.js'
import type { UsageSource } from '../service-usage.js'

export const FEATURE = 'tides.view'
export const WARDEN = 'tides.warn'
export const NOW = 1_800_000_000_000
const HOUR_MS = 3_600_000

/** A made-up service: beaches of the house, and beaches a person added. */
export const TIDES: ServiceDeclaration = defineService({
  id: 'tides',
  name: 'Tides',
  icon: 'waves',
  feature: FEATURE,
  item: { noun: 'Beach', owners: ['house', 'person'] },
  staleAfterMs: 6 * HOUR_MS,
  values: [
    { id: 'level', kind: 'number', quantity: 'length', label: 'Level', icon: 'waves' },
    { id: 'note', kind: 'text', label: 'Note', icon: 'list' },
    {
      id: 'phase',
      kind: 'enum',
      label: 'Phase',
      icon: 'moon',
      args: [
        { key: 'days', label: 'In', offer: { kind: 'number', min: 0, max: 7 } },
        { key: 'when', label: 'When', offer: { kind: 'text' }, optional: true },
      ],
      values: [
        { value: 'spring', label: 'Spring tide' },
        { value: 'neap', label: 'Neap tide' },
      ],
    },
  ],
  lists: [
    {
      id: 'next',
      label: 'Next tides',
      key: 'id',
      max: 50,
      columns: [
        { id: 'level', kind: 'number', quantity: 'length', label: 'Level' },
        { id: 'note', kind: 'text', label: 'Note' },
      ],
    },
  ],
  actions: [
    {
      id: 'mark',
      label: 'Mark',
      phrase: 'Mark {level} at {item}',
      icon: 'plus',
      args: [{ key: 'level', label: 'Level', offer: { kind: 'number', min: 0, max: 10 } }],
    },
    { id: 'warn', label: 'Warn', phrase: 'Warn about {item}', icon: 'plus', feature: WARDEN },
    { id: 'reset', label: 'Reset', phrase: 'Reset {item}', icon: 'plus', adminOnly: true },
  ],
})

/** A service with no items and no feature. */
export const MOON: ServiceDeclaration = defineService({
  id: 'moon',
  name: 'Moon',
  icon: 'moon',
  staleAfterMs: HOUR_MS,
  values: [{ id: 'lit', kind: 'number', quantity: 'percentage', label: 'Lit', icon: 'moon' }],
})

const ITEMS: ServiceSourceItems = {
  items: [
    { id: 'house-1', name: 'Harbour', ownerUserId: null, timeZone: 'Europe/Rome' },
    { id: 'anna-1', name: 'Cove', ownerUserId: 'anna' },
    { id: 'bruno-1', name: 'Pier', ownerUserId: 'bruno' },
    { id: 'root-1', name: 'Bay', ownerUserId: 'root' },
  ],
  removed: [
    { id: 'house-gone', ownerUserId: null },
    { id: 'anna-gone', ownerUserId: 'anna' },
    { id: 'bruno-gone', ownerUserId: 'bruno' },
  ],
}

export function reading(over: Partial<ServiceReading> = {}): ServiceReading {
  return { value: 2, asOfMs: NOW, freshUntilMs: NOW + HOUR_MS, ...over }
}

export function person(userId: string, features: readonly string[] = [FEATURE]): CapCaller {
  return { userId, isAdmin: false, features }
}
/** An administrator who signed in, and a token with the same administrator's rights. */
export const ADMIN: CapCaller = { userId: 'root', isAdmin: true, interactive: true }
export const ADMIN_TOKEN: CapCaller = { userId: 'root', isAdmin: true }

export interface Call {
  readonly verb: string
  readonly input: unknown
}

/** The source hands EVERY item over, whoever asks: what the door lets through is the door's. */
export function tidesSource(over: Partial<IServiceSourceProvider> = {}): IServiceSourceProvider {
  return {
    ...serviceSource(TIDES, {
      items: async () => ITEMS,
      read: async () => reading(),
      list: async () => ({ rows: [], asOfMs: NOW, freshUntilMs: null }),
      run: async () => ({ status: 'done' }),
      now: () => NOW,
    }),
    ...over,
  }
}

/** The hub's accounts: Carla has no feature, Dario is switched off. */
const ACCOUNTS: readonly OwnerAccount[] = [
  { id: 'anna', disabled: false, holds: (feature) => feature === FEATURE },
  { id: 'carla', disabled: false, holds: () => false },
  { id: 'dario', disabled: true, holds: () => true },
]

function recorded(provider: IServiceSourceProvider, calls: Call[]): IServiceSourceProvider {
  return {
    describe: async (input) => provider.describe(input),
    listItems: async (input) => {
      calls.push({ verb: 'listItems', input })
      return provider.listItems(input)
    },
    read: async (input) => {
      calls.push({ verb: 'read', input })
      return provider.read(input)
    },
    readList: async (input) => {
      calls.push({ verb: 'readList', input })
      return provider.readList(input)
    },
    run: async (input) => {
      calls.push({ verb: 'run', input })
      return provider.run(input)
    },
  }
}

/** An addon beside the tides; `provider` is null while it is installed and not running. */
export interface OtherAddon {
  readonly addonId: string
  readonly provider: IServiceSourceProvider | null
}

export function openDoor(
  source: Partial<IServiceSourceProvider> = {},
  others: readonly OtherAddon[] = [],
  usage: readonly UsageSource[] = [],
) {
  const calls: Call[] = []
  const { logger, lines } = createTestLogger()
  const tides = { addonId: 'tides-addon', provider: recorded(tidesSource(source), calls) }
  const running = [tides, ...others].flatMap(({ addonId, provider }) =>
    provider === null ? [] : [{ addonId, provider }],
  )
  const installed = [tides, ...others].map(({ addonId }) => addonId)
  const door = createServicesDoor({
    logger,
    usage,
    accounts: async () => ACCOUNTS,
    sources: () => ({
      running,
      installed: Promise.resolve({ addonIds: installed, known: true }),
    }),
  })
  return { door, calls, lines }
}
