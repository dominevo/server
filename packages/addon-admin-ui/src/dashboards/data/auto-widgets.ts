/**
 * What the hub works out for the automatic lists and computed values of a page (planning#765), asked
 * in one call. Asked again when a device that counts changes, two seconds apart at the least, and at
 * an interval because an event may be lost.
 */
import { RESOLVE_WIDGETS_MAX, type ResolvedWidget, type ResolveWidgetItem } from '@dominevo/types'
import { autoWidgetKey, autoWidgetOf, type DashboardWidget } from '@dominevo/types/client'
import { heroLang, useTrpcClient } from '@dominevo/ui-library'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useLiveRead } from './live-read'
import { SAFETY_READ_MS } from './safety-read'
import { type AutoRow, usePressedRows } from './pressed-rows'
import { isNotOnThisHub } from './read-errors'

const APART_MS = 2_000

/** One call: what it answered, when it was asked and about what. */
interface AutoBatch {
  readonly askedAt: number
  /** The rule each answer is to, by the id of its widget. */
  readonly rules: ReadonlyMap<string, string>
  readonly widgets: readonly ResolvedWidget[]
  readonly watch: readonly number[]
  readonly revision: string
}

export type AutoRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  /** The hub is older than this page. */
  | { readonly status: 'needs-update' }
  | { readonly status: 'ok'; readonly answer: ResolvedWidget }

export interface AutoWidgets {
  readonly readOf: (widgetId: string) => AutoRead
  /** The rows of a list: those the hub gave, and one that was just switched off from here. */
  readonly rowsOf: (widgetId: string) => readonly AutoRow[]
  /** Nothing in the list, everything it looked at answered, and that is still confirmed. */
  readonly isEmpty: (widgetId: string) => boolean
  /** The command of a row is on its way: it keeps its place for a while. `false` = it did not run. */
  readonly pressed: (widgetId: string, deviceId: number, sent: boolean) => void
  readonly reload: () => void
  /** What is shown could not be read again: it may be old. */
  readonly stale: boolean
  /** The devices drawn in the lists of the page. */
  readonly deviceIds: readonly number[]
}

const PENDING: AutoRead = { status: 'pending' }
const NONE: AutoWidgets = {
  readOf: () => PENDING,
  rowsOf: () => [],
  isEmpty: () => false,
  pressed: () => undefined,
  reload: () => undefined,
  stale: false,
  deviceIds: [],
}

export const AutoWidgetsContext = createContext<AutoWidgets>(NONE)
export const useAutoWidgets = (): AutoWidgets => useContext(AutoWidgetsContext)

export const autoItemsOf = (widgets: readonly DashboardWidget[]): readonly ResolveWidgetItem[] =>
  widgets.flatMap((widget) => {
    const kind = autoWidgetOf(widget)
    return kind === null ? [] : [{ widgetId: widget.id, widget: kind, config: widget.config }]
  })

function inCalls(items: readonly ResolveWidgetItem[]): readonly ResolveWidgetItem[][] {
  const calls = Math.ceil(items.length / RESOLVE_WIDGETS_MAX)
  return Array.from({ length: calls }, (_, i) =>
    items.slice(i * RESOLVE_WIDGETS_MAX, (i + 1) * RESOLVE_WIDGETS_MAX),
  )
}

/** What each widget is worked out from. Its order, its limit and its colours are not in it. */
const rulesOf = (items: readonly ResolveWidgetItem[]): ReadonlyMap<string, string> =>
  new Map(
    items.map(({ widgetId, widget, config }) => [
      widgetId,
      autoWidgetKey({
        source: 'core',
        widgetId: widget,
        config: typeof config === 'object' && config !== null ? { ...config } : {},
      }) ?? '',
    ]),
  )

/** Without a name, which is drawn here, or a renamed widget would be worked out again. */
const withoutTitle = ({ config, ...item }: ResolveWidgetItem): ResolveWidgetItem => {
  if (typeof config !== 'object' || config === null) return { ...item, config }
  return {
    ...item,
    config: Object.fromEntries(Object.entries(config).filter(([key]) => key !== 'title')),
  }
}

export function useAutoWidgetsRead(
  callerId: string,
  items: readonly ResolveWidgetItem[],
): AutoWidgets {
  const client = useTrpcClient()
  const queries = useQueryClient()
  const locale = heroLang(useTranslation().i18n.language)
  const asked = JSON.stringify(items.map(withoutTitle))
  const queryKey = useMemo(
    () => ['dashboards', callerId, 'auto-widgets', locale, asked],
    [callerId, locale, asked],
  )
  const read = useQuery({
    queryKey,
    enabled: items.length > 0,
    networkMode: 'always',
    refetchInterval: (query) => (isNotOnThisHub(query.state.error) ? false : SAFETY_READ_MS),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    // While a page is edited, what was said of its other widgets stays (`current` leaves out one whose
    // rule is another now). Never of another person.
    placeholderData: (before, query) => (query?.queryKey[1] === callerId ? before : undefined),
    queryFn: async (): Promise<readonly AutoBatch[]> => {
      const before = queries.getQueryData<readonly AutoBatch[]>(queryKey)
      const askedAt = Date.now()
      return Promise.all(
        inCalls(items.map(withoutTitle)).map(async (call, i) => {
          const held = before?.[i]
          const answer = await client.deviceTiles.resolveWidgets.query({
            items: call,
            locale,
            ...(held && { ifChangedSince: held.revision }),
          })
          if (!answer.unchanged) {
            const { widgets, watch, revision } = answer
            return { askedAt, rules: rulesOf(call), widgets, watch, revision }
          }
          if (!held) throw new Error('the hub answered "unchanged" to a first read')
          return { ...held, askedAt }
        }),
      )
    },
  })
  const { data, error } = read
  // An answer to another rule under the name of this one would be a wrong answer.
  const current = useMemo(() => {
    const rules = rulesOf(items)
    return data?.map((batch) => ({
      ...batch,
      widgets: batch.widgets.filter(
        ({ widgetId }) => batch.rules.get(widgetId) === rules.get(widgetId),
      ),
    }))
  }, [data, items])
  const watched = useMemo(() => new Set(data?.flatMap(({ watch }) => watch)), [data])
  const { connected, reload, reloadSoon } = useLiveRead({
    queryKey,
    read,
    devices: watched,
    apartMs: APART_MS,
  })
  const { rowsOf, press, release } = usePressedRows(current)

  return useMemo<AutoWidgets>(() => {
    const answers = new Map(
      current?.flatMap(({ widgets }) => widgets.map((one) => [one.widgetId, one] as const)),
    )
    const stale = answers.size > 0 && (error !== null || !connected)
    const notHere: AutoRead = isNotOnThisHub(error)
      ? { status: 'needs-update' }
      : { status: error === null ? 'pending' : 'failed' }
    return {
      readOf: (widgetId) => {
        const answer = answers.get(widgetId)
        return answer ? { status: 'ok', answer } : notHere
      },
      rowsOf,
      isEmpty: (widgetId) => {
        const answer = answers.get(widgetId)
        if (stale) return false
        return answer?.kind === 'list' && answer.unread === 0 && rowsOf(widgetId).length === 0
      },
      pressed: (widgetId, deviceId, sent) => {
        if (sent) press(widgetId, deviceId)
        else release(widgetId, deviceId)
        reloadSoon()
      },
      reload,
      stale,
      deviceIds: [...answers.keys()].flatMap((id) => rowsOf(id).map(({ deviceId }) => deviceId)),
    }
  }, [current, error, connected, rowsOf, press, release, reload, reloadSoon])
}
