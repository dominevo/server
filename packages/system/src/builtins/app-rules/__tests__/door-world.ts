/**
 * A front door over one addon that checks nothing, so only the door stands between a person and
 * somebody else's rule.
 */
import type {
  CapCaller,
  INotificationSourceProvider,
  NotificationTargetRef,
  NotificationTargetsRead,
  RuleKind,
  SourceRule,
} from '@dominevo/types'
import { createTestLogger } from './test-logger.js'
import { createAppRulesProvider } from '../app-rules-service.js'
import type { RuleSource } from '../rule-sources.js'

export const ANNA: CapCaller = { userId: 'anna', isAdmin: false, features: ['study.view'] }
export const ADMIN: CapCaller = { userId: 'root', isAdmin: true }

export function target(id: string, ownerUserId?: string): NotificationTargetRef {
  return {
    id,
    name: id.toUpperCase(),
    kind: 'push',
    addonId: 'notifiers',
    enabled: true,
    ...(ownerUserId !== undefined ? { ownerUserId } : {}),
  }
}
export const TARGETS = [target('t-anna', 'anna'), target('t-bob', 'bob'), target('t-house')]

export function kind(over: Partial<RuleKind> = {}): RuleKind {
  return {
    kindId: 'study',
    label: 'Study',
    icon: 'book',
    level: 'personal',
    cardinality: 'many',
    feature: 'study.view',
    form: {
      sections: [
        {
          id: 'main',
          title: 'Main',
          fields: [
            { type: 'number', key: 'minutes', label: 'Minutes' },
            {
              type: 'group',
              key: 'where',
              label: 'Where',
              fields: [{ type: 'notification-target-multiselect', key: 'targets', label: 'To' }],
            },
          ],
        },
      ],
    },
    defaults: { minutes: 10 },
    canTest: true,
    canCreate: true,
    ...over,
  }
}

export function rule(
  id: string,
  ownerUserId: string | null,
  over: Partial<SourceRule> = {},
): SourceRule {
  return {
    id,
    kindId: 'study',
    name: id,
    enabled: true,
    ownerUserId,
    config: {},
    rev: 1,
    targets: { kind: 'ids', ids: [] },
    createdAt: 1,
    updatedAt: 1,
    ...over,
  }
}

export interface WorldInput {
  readonly kinds?: readonly RuleKind[]
  readonly rules?: readonly SourceRule[]
  readonly read?: NotificationTargetsRead | Error
  readonly provider?: Partial<INotificationSourceProvider>
  readonly more?: readonly RuleSource[]
  readonly targetIdsOf?: (config: Readonly<Record<string, unknown>>) => string[]
  /** The people who see each device; a device that is not here is seen by administrators only. */
  readonly seenBy?: Readonly<Record<number, readonly string[]>> | Error
}

function idsIn(config: Readonly<Record<string, unknown>>): string[] {
  const { targets } = config
  return Array.isArray(targets) ? targets.filter((id) => typeof id === 'string') : []
}

export function world(input: WorldInput = {}) {
  const rows = new Map((input.rules ?? []).map((row) => [row.id, row]))
  const calls: string[] = []
  const provider: INotificationSourceProvider = {
    listKinds: async () => input.kinds ?? [kind()],
    listRules: async () => ({ rules: [...rows.values()] }),
    saveRule: async (save) => {
      calls.push('saveRule')
      const id = save.id ?? 'new-1'
      const saved = rule(id, save.ownerUserId, {
        name: save.name,
        kindId: save.kindId,
        enabled: save.enabled,
        config: save.config,
        rev: (rows.get(id)?.rev ?? 0) + 1,
        targets: { kind: 'ids', ids: (input.targetIdsOf ?? idsIn)(save.config) },
      })
      rows.set(id, saved)
      return { status: 'saved', rule: saved }
    },
    setRuleEnabled: async ({ id, enabled }) => {
      calls.push('setRuleEnabled')
      const row = rows.get(id)
      if (row === undefined) return { status: 'not-found' }
      const next = { ...row, enabled, rev: row.rev + 1 }
      rows.set(id, next)
      return { status: 'saved', rule: next }
    },
    deleteRule: async ({ id }) => {
      calls.push('deleteRule')
      return rows.delete(id) ? { status: 'done' } : { status: 'not-found' }
    },
    testRule: async () => {
      calls.push('testRule')
      return { status: 'done' }
    },
    removeUser: async () => ({ status: 'done' }),
    ...input.provider,
  }
  const { logger, lines } = createTestLogger()
  const door = createAppRulesProvider({
    logger,
    sources: async () => [{ addonId: 'words', provider }, ...(input.more ?? [])],
    targets: async () => {
      const read = input.read ?? { targets: TARGETS, unreadable: [] }
      if (read instanceof Error) throw read
      return { ...read, silent: read.unreadable.map((entry) => entry.addonId) }
    },
    users: async () => [
      { id: 'root', name: 'Root', isAdmin: true },
      { id: 'anna', name: 'Anna', isAdmin: false },
      { id: 'bob', name: 'Bob', isAdmin: false },
    ],
    whoSeesDevice: async (deviceId, userIds) => {
      const { seenBy = {} } = input
      if (seenBy instanceof Error) throw seenBy
      return userIds.filter((id) => id === 'root' || (seenBy[deviceId] ?? []).includes(id))
    },
  })
  return { door, rows, calls, lines }
}

export const draft = { addonId: 'words', kindId: 'study', name: 'n', enabled: true, config: {} }

export function stub(): INotificationSourceProvider {
  const done = async () => ({ status: 'done' }) as const
  return {
    listKinds: async () => [kind()],
    listRules: async () => ({ rules: [] }),
    saveRule: done,
    setRuleEnabled: done,
    deleteRule: done,
    testRule: done,
    removeUser: done,
  }
}
