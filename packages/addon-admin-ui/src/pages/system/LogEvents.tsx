/**
 * `/system/diagnostics?tab=logs&view=events` — the cluster-wide system event stream.
 *
 * The categories the stream follows live in the URL (`?categories=a,b.*`,
 * exact ids and `prefix.*` patterns) so a view survives a reload and can be
 * shared; no parameter means the stream's default set.
 */
import { EventCategory } from '@dominevo/types'
import {
  DEFAULT_EVENT_CATEGORIES,
  ErrorBox,
  EventStream,
  matchesCategorySelection,
  OptionSelect,
  useSystem,
  type EventStreamEntry,
} from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { AdminPage } from '../../components/AdminPage'
import {
  addonEventKindOptions,
  EVENTS_ADDON_KINDS_PARAM,
  matchesAddonEventSelection,
  parseAddonKindsParam,
} from './addon-event-filter'

export const EVENTS_CATEGORIES_PARAM = 'categories'

/** The `?categories=` value as a list; `undefined` when absent or empty. */
export function parseCategoriesParam(raw: string | null): readonly string[] | undefined {
  const list = (raw ?? '')
    .split(',')
    .map((c) => c.trim())
    .filter((c) => c !== '')
  return list.length > 0 ? list : undefined
}

/**
 * The declared-kind filter, shown only while the stream follows `addon.event`. Until the
 * kinds query answers it says so: not-yet-known is never "no kinds" (D315).
 */
interface AddonKindFilterProps {
  readonly selected: readonly string[]
  readonly onChange: (next: readonly string[]) => void
}

function AddonKindFilter({ selected, onChange }: AddonKindFilterProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language.startsWith('it') ? 'it' : 'en'
  const system = useSystem()
  const kinds = useQuery({
    queryKey: ['nodes', 'listAddonEventKinds'],
    queryFn: () => system.trpcClient.nodes.listAddonEventKinds.query(),
  })
  const options = useMemo(
    () => addonEventKindOptions(kinds.data ?? [], locale),
    [kinds.data, locale],
  )
  if (kinds.isError) return <ErrorBox message={t('system.logEvents.addonKinds.error')} />
  const answered = kinds.data !== undefined
  return (
    <OptionSelect
      mode="multi"
      label={t('system.logEvents.addonKinds.label')}
      options={options}
      value={selected}
      onChange={onChange}
      disabled={!answered || options.length === 0}
      placeholder={
        !answered
          ? t('system.logEvents.addonKinds.loading')
          : options.length === 0
            ? t('system.logEvents.addonKinds.none')
            : t('system.logEvents.addonKinds.placeholder')
      }
      testId="events-addon-kinds"
    />
  )
}

export function LogEventsTab() {
  const [searchParams, setSearchParams] = useSearchParams()
  // Read once: the stream owns the selection after mount and reports changes back.
  const [initial] = useState(() => parseCategoriesParam(searchParams.get(EVENTS_CATEGORIES_PARAM)))
  const [categories, setCategories] = useState<readonly string[]>(
    () => initial ?? DEFAULT_EVENT_CATEGORIES,
  )
  const addonKinds = useMemo(
    () => parseAddonKindsParam(searchParams.get(EVENTS_ADDON_KINDS_PARAM)),
    [searchParams],
  )
  const followsAddonEvents = matchesCategorySelection(categories, EventCategory.AddonEvent)
  const onAddonKindsChange = useCallback(
    (next: readonly string[]) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          if (next.length > 0) params.set(EVENTS_ADDON_KINDS_PARAM, next.join(','))
          else params.delete(EVENTS_ADDON_KINDS_PARAM)
          return params
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )
  // Only while addon events are followed: a leftover selection must not hide them silently.
  const entryFilter = useMemo(
    () =>
      followsAddonEvents && addonKinds.length > 0
        ? (entry: EventStreamEntry) => matchesAddonEventSelection(entry, addonKinds)
        : undefined,
    [followsAddonEvents, addonKinds],
  )
  const onCategoriesChange = useCallback(
    (next: readonly string[]) => {
      setCategories(next)
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          if (next.length > 0) params.set(EVENTS_CATEGORIES_PARAM, next.join(','))
          else params.delete(EVENTS_CATEGORIES_PARAM)
          return params
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )
  return (
    <AdminPage embedded>
      <div className="rounded-lg border border-border bg-surface">
        {followsAddonEvents && (
          <div className="border-b border-border p-2 sm:p-3">
            <AddonKindFilter selected={addonKinds} onChange={onAddonKindsChange} />
          </div>
        )}
        <EventStream
          {...(entryFilter ? { entryFilter } : {})}
          {...(initial ? { defaultCategories: initial } : {})}
          limit={200}
          maxHeight="max-h-[calc(100vh-310px)]"
          onCategoriesChange={onCategoriesChange}
        />
      </div>
    </AdminPage>
  )
}
