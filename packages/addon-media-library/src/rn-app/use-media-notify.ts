/**
 * use-media-notify — the notifications of the person signed in: what the hub holds, and the changes
 * the page makes. The changes run one after the other, each on what the one before left, so two quick
 * taps are two changes. Only the person's own rules are read and written, an administrator's too.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  useAppRules,
  useCapClient,
  useNotice,
  type AppRule,
  type AppRules,
  type AppRuleTargetOption,
  type RuleDraft,
  type RuleConfig,
  type RuleOutcome,
  type SourceRule,
} from '@dominevo/viewer-kit'
import {
  hourChanges,
  NOTIFY_ADDON_ID,
  notifyViewOf,
  openedRule,
  ownPhonesOf,
  phoneChanges,
  sharedHour,
  sharedPhones,
  switchedOn,
  type NotifyRow,
  type NotifyView,
  type OwnPhones,
  type RuleChange,
  type SharedHour,
  type SharedPhones,
} from './media-notify-model.js'
import { parseMyPhones } from './media-notify-phones.js'
import {
  failedOf,
  failureNotice,
  withNewerRules,
  withWishes,
  type FailedChange,
  type NotifyNotice,
  type PendingWish,
  type Wish,
} from './media-notify-wishes.js'
import { useMyUserId } from './use-media-cast.js'
import { useMediaT } from './use-media-t.js'
import { MEDIA_KEY } from './use-media.js'

const PHONES_KEY = [...MEDIA_KEY, 'my-phones'] as const
const PHONES_FRESH_MS = 30_000
const OPTIONS = { addonId: NOTIFY_ADDON_ID, scope: 'mine' } as const

export type ReadStatus = 'pending' | 'failed' | 'ready'

export interface MediaNotify {
  readonly view: NotifyView
  readonly rows: readonly NotifyRow[]
  readonly hour: SharedHour
  readonly phones: SharedPhones
  /** Whether the person's phones and the destinations are known. */
  readonly phonesStatus: ReadStatus
  readonly targetOptions: readonly AppRuleTargetOption[] | null
  /** The destinations that are the person's own phones, the ones switched off included. */
  readonly mine: ReadonlySet<string> | null
  readonly own: OwnPhones
  readonly retry: () => void
  readonly toggle: (row: NotifyRow, on: boolean) => void
  readonly setHour: (minute: number) => void
  readonly setPhones: (ids: readonly string[]) => void
  readonly opened: (row: NotifyRow) => SourceRule | null
  /** From the sheet of one notification, which says itself what came of it. */
  readonly saveOpened: (row: NotifyRow, draft: RuleDraft) => Promise<RuleOutcome>
}

interface Known {
  readonly view: NotifyView
  readonly rows: readonly NotifyRow[]
  readonly hour: SharedHour
  readonly phones: SharedPhones
  readonly own: OwnPhones
}

const NO_ROWS: readonly NotifyRow[] = []
const NO_ANSWER: RuleOutcome = { kind: 'no-answer' }
/** Read before the hook is called: the tab is drawn only on a viewer that has it. */
const readRules = (): AppRules => {
  if (useAppRules === undefined) throw new Error('the viewer kit has no useAppRules')
  return useAppRules(OPTIONS)
}

function knownOf(
  rules: AppRules,
  newer: ReadonlyMap<string, AppRule>,
  userId: string | null,
  mine: ReadonlySet<string> | null,
): Known {
  const view = notifyViewOf(withNewerRules(rules.state, newer), userId)
  const rows = view.status === 'ready' ? view.rows : NO_ROWS
  const options = rules.state.status === 'ready' ? rules.state.targetOptions : null
  const own = ownPhonesOf(options, mine)
  return { view, rows, own, hour: sharedHour(rows), phones: sharedPhones(rows, own) }
}

export function useMediaNotify(): MediaNotify {
  const t = useMediaT()
  const client = useCapClient()
  const notify = useNotice()
  const rules = readRules()
  const userId = useMyUserId()
  const phonesRead = useQuery({
    queryKey: [...PHONES_KEY, userId],
    staleTime: PHONES_FRESH_MS,
    queryFn: async () => {
      const phones = parseMyPhones(await client.query('personalDeviceApp', 'listMine', {}))
      if (phones === null) throw new Error('unreadable answer to listMine')
      return phones
    },
  })
  const [wishes, setWishes] = useState<readonly PendingWish[]>([])
  const [newer, setNewer] = useState<ReadonlyMap<string, AppRule>>(new Map())

  const mine = phonesRead.data ?? null
  const known = useMemo(() => knownOf(rules, newer, userId, mine), [rules, newer, userId, mine])
  const shown = useMemo(() => withWishes(known, wishes), [known, wishes])

  // What a queued change reads when its turn comes, not when it was asked for.
  const latest = useRef({ rules, userId, mine })
  latest.current = { rules, userId, mine }
  const newest = useRef(newer)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const lastToken = useRef(0)
  const now = useCallback((): Known => {
    const held = latest.current
    return knownOf(held.rules, newest.current, held.userId, held.mine)
  }, [])

  const inTurn = useCallback(<T>(task: () => Promise<T>): Promise<T> => {
    const turn = queue.current.then(task)
    queue.current = turn.catch(() => undefined)
    return turn
  }, [])

  /** Keeps the rule an answer carries: the next change in line starts from it. */
  const kept = useCallback((outcome: RuleOutcome): RuleOutcome => {
    if (outcome.kind === 'saved' || outcome.kind === 'conflict') {
      const rule: AppRule = { ...outcome.rule, addonId: NOTIFY_ADDON_ID }
      newest.current = new Map([...newest.current, [rule.id, rule]])
      setNewer(newest.current)
    }
    return outcome
  }, [])

  const save = useCallback(
    async (row: NotifyRow, enabled: boolean, config: RuleConfig): Promise<RuleOutcome> =>
      kept(
        await latest.current.rules.save({
          addonId: NOTIFY_ADDON_ID,
          kind: row.kind,
          rule: row.rule,
          name: row.rule?.name ?? row.kind.label,
          enabled,
          config,
        }),
      ),
    [kept],
  )

  const { refetch } = phonesRead
  /** The phones may still be on their way, or their read failed: asked once more before giving up. */
  const nowWithPhones = useCallback(async (): Promise<Known> => {
    const known = now()
    if (known.phones.kind !== 'unread' || latest.current.mine !== null) return known
    const { data } = await refetch()
    const held = latest.current
    return knownOf(held.rules, newest.current, held.userId, data ?? null)
  }, [now, refetch])

  const wish = useCallback(
    (wanted: Wish, task: () => Promise<NotifyNotice | null>): void => {
      const token = (lastToken.current += 1)
      setWishes((held) => [...held, { ...wanted, token }])
      void inTurn(async () => {
        const notice = await task().catch(() =>
          failureNotice(t, [{ label: t('media.settings.tabNotify'), outcome: NO_ANSWER }]),
        )
        setWishes((held) => held.filter((other) => other.token !== token))
        if (notice !== null) notify({ ...notice, dismissLabel: t('media.common.ok') })
      })
    },
    [inTurn, notify, t],
  )

  /** One after the other: a failure of one does not stop the others. */
  const saveAll = useCallback(
    async (changes: readonly RuleChange[]): Promise<readonly FailedChange[]> => {
      const results: FailedChange[] = []
      for (const { row, config } of changes) {
        const outcome = await save(row, row.status === 'on', config)
        results.push({ label: row.kind.label, outcome })
      }
      return failedOf(results)
    },
    [save],
  )

  const phonesUnread = useCallback(
    (title: string): NotifyNotice => ({ title, message: t('media.notify.why.phonesUnread') }),
    [t],
  )

  const toggle = useCallback(
    ({ kind }: NotifyRow, on: boolean): void =>
      wish({ kind: 'switch', kindId: kind.kindId, on }, async () => {
        const known = on ? await nowWithPhones() : now()
        const row = known.rows.find((held) => held.kind.kindId === kind.kindId)
        if (row === undefined) return failureNotice(t, [{ label: kind.label, outcome: NO_ANSWER }])
        const change = on ? switchedOn(row, known.hour, known.phones) : { row, config: {} }
        if (change === null) return phonesUnread(t('media.notify.notOn', { name: kind.label }))
        const isPlain = row.rule !== null && Object.keys(change.config).length === 0
        const outcome =
          isPlain && row.rule !== null
            ? kept(await latest.current.rules.setEnabled(row.rule, on))
            : await save(row, on, change.config)
        return failureNotice(t, [{ label: kind.label, outcome }])
      }),
    [kept, now, nowWithPhones, phonesUnread, save, t, wish],
  )

  const setHour = useCallback(
    (minute: number): void =>
      wish({ kind: 'hour', minute }, async () => {
        const { rows, phones } = await nowWithPhones()
        const plan = hourChanges(rows, minute, phones)
        if (plan === null) return phonesUnread(t('media.notify.hourNotSaved'))
        const failed = await saveAll(plan.changes)
        if (failed.length > 0 || plan.leftOut.length === 0) return failureNotice(t, failed)
        return {
          title: t('media.notify.hourLeftOut'),
          message: plan.leftOut.map(({ kind }) => kind.label).join(', '),
        }
      }),
    [nowWithPhones, phonesUnread, saveAll, t, wish],
  )

  const setPhones = useCallback(
    (ids: readonly string[]): void =>
      wish({ kind: 'phones', ids }, async () =>
        failureNotice(t, await saveAll(phoneChanges(now().rows, ids))),
      ),
    [now, saveAll, t, wish],
  )

  const opened = useCallback(
    (row: NotifyRow): SourceRule | null => openedRule(row, known.hour, known.phones).rule,
    [known],
  )
  const saveOpened = useCallback(
    (row: NotifyRow, draft: RuleDraft): Promise<RuleOutcome> =>
      inTurn(async () => {
        const known = await nowWithPhones()
        const held = known.rows.find(({ kind }) => kind.kindId === row.kind.kindId) ?? row
        const { first } = openedRule(held, known.hour, known.phones)
        return save(held, draft.enabled, { ...first, ...draft.config })
      }),
    [inTurn, nowWithPhones, save],
  )

  const { retry: retryRules } = rules
  const retry = useCallback((): void => {
    retryRules()
    void refetch()
  }, [retryRules, refetch])

  const targetOptions = rules.state.status === 'ready' ? rules.state.targetOptions : null
  const phonesStatus: ReadStatus =
    mine !== null && targetOptions !== null
      ? 'ready'
      : phonesRead.isError || (rules.state.status === 'ready' && targetOptions === null)
        ? 'failed'
        : 'pending'
  return {
    view: known.view,
    ...shown,
    phonesStatus,
    targetOptions,
    mine,
    own: known.own,
    retry,
    toggle,
    setHour,
    setPhones,
    opened,
    saveOpened,
  }
}
