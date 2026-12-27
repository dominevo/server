/** Made-up kinds of notification and a hub that keeps the rules of one person, for the specs of the tab. */
import { useSyncExternalStore } from 'react'
import type {
  AppRule,
  AppRuleKind,
  AppRulesState,
  AppRuleStatus,
  AppRuleTargetOption,
  RuleConfig,
  RuleOutcome,
  SaveAppRule,
} from '@dominevo/viewer-kit'

export const ME = 'u1'
export const MY_PHONES = ['dominevo-app-7', 'dominevo-app-8'] as const
export const TARGETS: readonly AppRuleTargetOption[] = [
  { id: 'dominevo-app-7', label: 'Phone one', enabled: true },
  { id: 'dominevo-app-8', label: 'Phone two', enabled: true },
  { id: 'dominevo-app-99', label: 'Phone of somebody else', enabled: true },
  { id: 'mail-1', label: 'Mail', enabled: true },
]

/** A summary sent at `minute`, on `days`. */
export const at = (
  minute: number,
  days: readonly number[] = [0, 1, 2, 3, 4, 5, 6],
): RuleConfig => ({
  timezone: 'Europe/Rome',
  windows: [{ days, startMinute: (minute + 1439) % 1440, endMinute: minute }],
})
export const EVENING = 19 * 60

const TARGET_FIELD = { key: 'targetIds', type: 'notification-target-multiselect', label: 'Where' }
const SCHEDULE_FIELD = { key: 'when', type: 'schedule', mode: 'times', label: 'When' }

export function kindOf(kindId: string, more: Partial<AppRuleKind> = {}): AppRuleKind {
  return {
    kindId,
    label: `Label ${kindId}`,
    description: `About ${kindId}`,
    icon: 'bell',
    level: 'personal',
    cardinality: 'one-per-person',
    form: { sections: [{ id: 's', title: 'S', fields: [TARGET_FIELD] }] },
    defaults: { targetIds: [] },
    targetFields: ['targetIds'],
    canTest: false,
    canCreate: false,
    ...more,
  }
}
/** A kind only an administrator is offered, as a hub that says so sends it. */
export const adminKindOf = (kindId: string) => ({ ...kindOf(kindId), audience: 'admin' as const })
/** A kind with an hour, and one more setting of its own. */
export const summaryOf = (kindId: string, days?: readonly number[]): AppRuleKind =>
  kindOf(kindId, {
    form: {
      sections: [
        {
          id: 's',
          title: 'S',
          fields: [SCHEDULE_FIELD, { key: 'extra', type: 'number' }, TARGET_FIELD],
        },
      ],
    },
    defaults: { when: at(EVENING, days), targetIds: [] },
  })

export function ruleOf(kind: AppRuleKind, more: Partial<AppRule> = {}): AppRule {
  const config = { ...kind.defaults, ...more.config }
  const ids = config['targetIds']
  return {
    addonId: 'media-library',
    id: `${kind.kindId}:${ME}`,
    kindId: kind.kindId,
    name: kind.label,
    enabled: false,
    ownerUserId: ME,
    rev: 0,
    targets: { kind: 'ids', ids: Array.isArray(ids) ? ids.map(String) : [] },
    createdAt: 0,
    updatedAt: 0,
    ...more,
    config,
  }
}

export function readyState(
  kinds: readonly AppRuleKind[],
  rules: readonly AppRule[],
  more: {
    readonly status?: AppRuleStatus
    readonly targetOptions?: readonly AppRuleTargetOption[] | null
    readonly refreshFailed?: boolean
  } = {},
): AppRulesState {
  return {
    status: 'ready',
    rules,
    sources: [
      { addonId: 'media-library', status: more.status ?? 'ok', skipped: 0, skippedIds: [], kinds },
    ],
    targetOptions: more.targetOptions === undefined ? TARGETS : more.targetOptions,
    unplaced: 0,
    refreshFailed: more.refreshFailed ?? false,
  }
}

type Call =
  | {
      readonly method: 'save'
      readonly kindId: string
      readonly enabled: boolean
      readonly config: RuleConfig
      readonly rev: number | null
    }
  | { readonly method: 'setEnabled'; readonly kindId: string; readonly enabled: boolean }

export interface FakeRules {
  readonly useRules: (options: unknown) => unknown
  /** What the page asked the hub for. */
  readonly asked: () => unknown
  /** A change made somewhere else, which the next read brings. */
  readonly elsewhere: (change: (rules: readonly AppRule[]) => readonly AppRule[]) => void
  readonly calls: Call[]
  readonly retries: () => number
  /** What the next changes of a kind are answered with, in place of being made. */
  readonly refuse: (kindId: string, outcome: RuleOutcome) => void
  readonly rule: (kindId: string) => AppRule | undefined
}

const LISTENERS_LATE_MS = 20

/** A hub that keeps what it is told, checks the revision, and answers like the real one. */
export function fakeRules(initial: AppRulesState): FakeRules {
  let state = initial
  let shown = initial
  let retries = 0
  let asked: unknown = null
  const listeners = new Set<() => void>()
  const refusals = new Map<string, RuleOutcome>()
  const calls: Call[] = []
  const set = (next: AppRulesState): void => {
    state = next
    // As in the viewer: the page hears of it after the change was answered, and then sees the newest.
    setTimeout(() => {
      shown = state
      for (const listener of listeners) listener()
    }, LISTENERS_LATE_MS)
  }
  const held = (kindId: string): AppRule | undefined =>
    state.status === 'ready' ? state.rules.find((rule) => rule.kindId === kindId) : undefined
  const put = (rule: AppRule): RuleOutcome => {
    if (state.status === 'ready')
      set({ ...state, rules: [...state.rules.filter(({ id }) => id !== rule.id), rule] })
    return { kind: 'saved', rule }
  }
  const save = async ({ kind, rule, enabled, config }: SaveAppRule): Promise<RuleOutcome> => {
    calls.push({ method: 'save', kindId: kind.kindId, enabled, config, rev: rule?.rev ?? null })
    const refusal = refusals.get(kind.kindId)
    if (refusal !== undefined) return refusal
    const stored = held(kind.kindId) ?? ruleOf(kind)
    if (rule !== null && rule.rev !== stored.rev) return { kind: 'conflict', rule: stored }
    return put(
      ruleOf(kind, {
        ...stored,
        enabled,
        rev: stored.rev + 1,
        config: { ...stored.config, ...config },
        ...targetsIn(config),
      }),
    )
  }
  const setEnabled = async (rule: AppRule, enabled: boolean): Promise<RuleOutcome> => {
    calls.push({ method: 'setEnabled', kindId: rule.kindId, enabled })
    const refusal = refusals.get(rule.kindId)
    if (refusal !== undefined) return refusal
    const stored = held(rule.kindId)
    return stored === undefined
      ? { kind: 'not-found' }
      : put({ ...stored, enabled, rev: stored.rev + 1 })
  }
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  return {
    useRules: (options) => {
      asked = options
      const now = useSyncExternalStore(subscribe, () => shown)
      return { state: now, save, setEnabled, retry: () => (retries += 1) }
    },
    asked: () => asked,
    elsewhere: (change) => {
      if (state.status === 'ready') set({ ...state, rules: change(state.rules) })
    },
    calls,
    retries: () => retries,
    refuse: (kindId, outcome) => void refusals.set(kindId, outcome),
    rule: held,
  }
}

function targetsIn(config: RuleConfig): Partial<AppRule> {
  const ids = config['targetIds']
  return Array.isArray(ids) ? { targets: { kind: 'ids', ids: ids.map(String) } } : {}
}
