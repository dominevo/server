/** A script of events for one recipe, drawn from what the recipe names. The same seed gives the same script. */
import { ACTION_TARGET_INVALIDATION_EVENTS } from '../../action-target.js'
import type { AutomationRecipe } from '../../recipe.js'

export type ScenarioStep =
  | { readonly do: 'advance'; readonly ms: number }
  | {
      readonly do: 'emit'
      readonly category: string
      readonly deviceId?: number
      readonly data: object
    }
  | {
      readonly do: 'state'
      readonly deviceId: number
      readonly cap: string
      readonly slice: object
      readonly announced: boolean
    }
  | { readonly do: 'manual'; readonly evaluateConditions: boolean; readonly announced: boolean }
  | {
      readonly do: 'fire'
      readonly deviceId: number
      readonly eventType: string
      readonly dropped: boolean
    }
  | {
      readonly do: 'operate'
      readonly deviceId: number
      readonly state: string
      readonly who: string | null
    }
  | { readonly do: 'service'; readonly value: number }
  | {
      readonly do: 'break'
      readonly what: 'reads' | 'commands' | 'ledger' | 'services'
      readonly broken: boolean
    }

interface FieldNamed {
  readonly deviceId: number
  readonly cap: string
  readonly fieldPath: string
  readonly wanted: unknown
}

/** mulberry32 */
export function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** Every object of the recipe, at any depth. */
export function nodesOf(value: unknown): readonly Readonly<Record<string, unknown>>[] {
  if (Array.isArray(value)) return value.flatMap(nodesOf)
  if (!isRecord(value)) return []
  return [value, ...Object.values(value).flatMap(nodesOf)]
}

/** The device a stable id stands for in the fake world. */
export const STABLE_DEVICE_ID = 900

function fieldsOf(recipe: AutomationRecipe): readonly FieldNamed[] {
  return nodesOf(recipe).flatMap((node) => {
    const { cap, fieldPath } = node
    if (typeof cap !== 'string' || typeof fieldPath !== 'string') return []
    const deviceId = typeof node['deviceId'] === 'number' ? node['deviceId'] : STABLE_DEVICE_ID
    return [{ deviceId, cap, fieldPath, wanted: node['becomes'] ?? node['value'] }]
  })
}

function sliceWith(fieldPath: string, value: unknown): object {
  const [key = '', ...rest] = fieldPath.split('.')
  return { [key]: rest.length === 0 ? value : sliceWith(rest.join('.'), value) }
}

export function scenarioOf(
  recipe: AutomationRecipe,
  seed: number,
  length = 45,
): readonly ScenarioStep[] {
  const random = seeded(seed)
  const pick = <T>(items: readonly T[]): T => {
    const item = items[Math.floor(random() * items.length)]
    if (item === undefined) throw new Error('nothing to pick from')
    return item
  }
  const chance = (p: number): boolean => random() < p
  const nodes = nodesOf(recipe)
  const kinds = new Set(nodes.map((n) => n['kind']))
  const fields = fieldsOf(recipe)
  const near = [0, 1, -1, 50, 150, 250, 3, 7200]

  const valueFor = (wanted: unknown): unknown => {
    if (chance(0.1)) return null
    if (typeof wanted === 'boolean') return chance(0.6) ? wanted : !wanted
    if (typeof wanted === 'string') return chance(0.6) ? wanted : 'something-else'
    if (typeof wanted === 'number') return wanted + pick(near)
    if (Array.isArray(wanted)) return chance(0.5) ? wanted[0] : pick(near)
    return pick(near)
  }
  const makers: Array<() => ScenarioStep> = [
    () => ({ do: 'advance', ms: pick([0, 50, 400, 1_000, 2_500, 5_000, 16_000, 61_000]) }),
    () => ({ do: 'advance', ms: pick([1_000, 5_000, 16_000]) }),
    () => ({ do: 'manual', evaluateConditions: chance(0.5), announced: chance(0.8) }),
    () => ({
      do: 'break',
      what: pick(['reads', 'commands', 'ledger', 'services'] as const),
      broken: chance(0.4),
    }),
  ]
  if (fields.length > 0) {
    const change = (): ScenarioStep => {
      const { deviceId, cap, fieldPath, wanted } = pick(fields)
      const slice = chance(0.08) ? {} : sliceWith(fieldPath, valueFor(wanted))
      return { do: 'state', deviceId, cap, slice, announced: chance(0.8) }
    }
    makers.push(change, change, change)
  }
  for (const node of nodes) {
    const { kind, category } = node
    const deviceId = typeof node['deviceId'] === 'number' ? node['deviceId'] : 7
    if (kind === 'device-event' && typeof category === 'string') {
      makers.push(() => ({ do: 'emit', category, deviceId, data: { detected: chance(0.7) } }))
    }
    if (kind === 'device-fired') {
      const ids = Array.isArray(node['eventIds']) ? node['eventIds'].map(String) : ['press']
      const eventType = (): string => pick([...ids, 'other'])
      makers.push(
        () => ({ do: 'fire', deviceId, eventType: eventType(), dropped: false }),
        () => ({ do: 'fire', deviceId, eventType: eventType(), dropped: true }),
      )
    }
    if (kind === 'device-fault-raised' || kind === 'device-fault-is') {
      makers.push(() => {
        const active = chance(0.6)
        const faults = pick([['unreachable'], ['low-battery'], ['low-battery', 'unreachable'], []])
        const slice = chance(0.1)
          ? {}
          : {
              active,
              code: active ? (faults[0] ?? null) : null,
              ...(chance(0.7) ? { faults } : {}),
            }
        return { do: 'state', deviceId, cap: 'error', slice, announced: chance(0.8) }
      })
    }
    if (kind === 'stationary-present') {
      makers.push(() => ({
        do: 'state',
        deviceId,
        cap: 'zone-analytics',
        slice: {
          zones: [],
          stationaryObjects: chance(0.5) ? [{ id: 'p1', className: 'car' }] : [],
        },
        announced: true,
      }))
    }
    if (kind === 'detection') {
      makers.push(() => ({
        do: 'emit',
        category: 'pipeline-analytics.track-lifecycle',
        data: {
          deviceId: chance(0.85) ? 7 : 8,
          trackId: `t${pick([1, 2, 3])}`,
          phase: pick(['start', 'update', 'update', 'end']),
          bestClassName: pick(['dog', 'person', 'cat']),
          bestConfidence: pick([0.3, 0.6, 0.9]),
          zonesVisited: pick([[], ['drive'], ['lawn']]),
        },
      }))
    }
    if (kind === 'stationary') {
      makers.push(() => ({
        do: 'emit',
        category: 'pipeline-analytics.stationary-changed',
        data: {
          deviceId: chance(0.85) ? 7 : 8,
          entryId: `e${pick([1, 2])}`,
          className: pick(['car', 'person']),
          phase: pick(['appeared', 'departed']),
          zones: pick([[], ['drive']]),
        },
      }))
    }
    if (kind === 'audio') {
      const labels = Array.isArray(node['labels']) ? node['labels'].map(String) : ['speech']
      makers.push(() => ({
        do: 'emit',
        category: 'pipeline-analytics.audio-heard',
        data: {
          deviceId: chance(0.85) ? deviceId : 8,
          origin: pick(['classified', 'level', 'nonsense']),
          className: pick([...labels, 'speech']),
          score: pick([0.3, 0.6, 0.9]),
          dbfs: pick([-60, -25, -10]),
        },
      }))
    }
    if (kind === 'service-is') {
      const operate = (): ScenarioStep => ({ do: 'service', value: pick([10, 40, 60, 90]) })
      makers.push(operate, operate)
    }
    if (kind === 'device-becomes' && node['principal'] !== undefined) {
      makers.push(() => ({
        do: 'operate',
        deviceId,
        state: pick(['locked', 'unlocked', 'unlocked']),
        who: pick(['Alice', 'Bob', null]),
      }))
    }
    if (kind === 'command' && node['onFor'] !== undefined && isRecord(node['target'])) {
      const { ids } = node['target']
      const held = Array.isArray(ids) ? ids.filter((id) => typeof id === 'number') : []
      if (held.length > 0) {
        makers.push(() => ({
          do: 'state',
          deviceId: pick(held),
          cap: 'switch',
          slice: { on: chance(0.5) },
          announced: true,
        }))
      }
    }
    if (kind === 'domain') {
      makers.push(() => ({
        do: 'emit',
        category: pick(ACTION_TARGET_INVALIDATION_EVENTS),
        data: { deviceId: 20 },
      }))
    }
  }
  const steps = Array.from({ length }, () => pick(makers)())
  // the clock of a schedule or a window is hours away from most scripts: walk past it once
  return kinds.has('schedule') || kinds.has('time-is')
    ? [...steps, { do: 'advance', ms: 20 * 60_000 }, ...steps.slice(0, 5)]
    : steps
}
