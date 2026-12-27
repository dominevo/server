/**
 * The Interactions section of a device card's History view: who changed which
 * field, newest first. The capability is asked, not assumed (an unanswered
 * read is never "no actuations").
 */
import { useMemo, useState, type ReactElement } from 'react'
import { Info } from 'lucide-react'
import { useUiText, type UiTextFn } from '../../../contexts/ui-text'
import { CORE_BLOCK_ADDON_PREFIX, LINKED_TRIGGER_TEMPLATE_ID } from '@dominevo/types'
import {
  useActionsList,
  useAddonsList,
  useCoreBlocksList,
  useCoreBlocksListTemplateInstances,
} from '../../../generated/system-hooks'
import { hubPath } from '../../../lib/hub-mount'
import { resolveDeviceLabel } from '../../device-name/use-device-label'
import { useDeviceNameIndex } from '../../device-name/device-fleet'
import { useDeviceNameNouns } from '../../device-name/use-device-label'
import { useCapabilityPresence } from '../../../hooks/use-capability-presence'
import { Button } from '../../../primitives/button'
import { IconButton } from '../../../primitives/icon-button'
import { Skeleton } from '../../../primitives/skeleton'
import { trpc } from '../../../trpc-react'
import { ErrorBox } from '../../error-box'
import {
  ACTUATION_PAGE_SIZE,
  actionNamesFromList,
  addonNamesFromList,
  actuationRow,
  blockActorsFrom,
  actuationSection,
  actuationUsers,
  filterActuationsByUser,
  mergeActuationPages,
  type ActuationAsk,
  type ActuationNameBook,
  type ActuationPhrases,
  type ActuationRowView,
} from './actuation-model'

export interface ActuationHistoryProps {
  readonly deviceId: number
}

function uiLocale(): string {
  if (typeof document === 'undefined') return 'en'
  const lang = document.documentElement.lang
  return lang.length > 0 ? lang : 'en'
}

function phrasesOf(t: UiTextFn): ActuationPhrases {
  return {
    today: t('uiLibrary.deviceCard.history.today', 'Today'),
    yesterday: t('uiLibrary.deviceCard.history.yesterday', 'Yesterday'),
    on: t('uiLibrary.deviceCard.history.on', 'On'),
    off: t('uiLibrary.deviceCard.history.off', 'Off'),
    unknown: '—',
    device: t('uiLibrary.deviceCard.history.actorDevice', 'The device'),
    user: t('uiLibrary.deviceCard.history.actorUser', 'User'),
    automation: t('uiLibrary.deviceCard.history.actorAutomation', 'Automation'),
    addon: t('uiLibrary.deviceCard.history.actorAddon', 'Add-on'),
    onBehalf: t('uiLibrary.deviceCard.history.actorOnBehalf', '{{addon}} · {{principal}}'),
    viaAssistant: t(
      'uiLibrary.deviceCard.history.actorViaAssistant',
      '{{name}}, through the assistant',
    ),
    scheduler: t('uiLibrary.deviceCard.history.actorScheduler', 'Schedule'),
    composition: t('uiLibrary.deviceCard.history.actorComposition', 'Composition'),
    node: t('uiLibrary.deviceCard.history.actorNode', 'This node'),
    ok: t('uiLibrary.deviceCard.history.outcome.ok', 'Done'),
    deviceOutcome: t('uiLibrary.deviceCard.history.outcome.device', 'By the device'),
    failed: t('uiLibrary.deviceCard.history.outcome.failed', 'Failed'),
    command: t('uiLibrary.deviceCard.history.commandRow', 'Command: {{method}}'),
    trigger: t('uiLibrary.deviceCard.history.actorTrigger', 'Trigger: {{source}}'),
    event: t('uiLibrary.deviceCard.history.eventRow', 'Event'),
    eventRepeated: t('uiLibrary.deviceCard.history.eventRepeated', '{{event}} ×{{count}}'),
    principalNamed: t('uiLibrary.deviceCard.history.principalNamed', 'By {{name}} · {{method}}'),
    principalUser: t('uiLibrary.deviceCard.history.principalUser', 'User {{userRef}} · {{method}}'),
    unnamedUser: t('uiLibrary.deviceCard.history.unnamedUser', 'User {{userRef}}'),
    principalMethod: {
      pin: t('uiLibrary.deviceCard.history.principalMethod.pin', 'PIN'),
      rfid: t('uiLibrary.deviceCard.history.principalMethod.rfid', 'Card'),
      fingerprint: t('uiLibrary.deviceCard.history.principalMethod.fingerprint', 'Fingerprint'),
      'finger-vein': t('uiLibrary.deviceCard.history.principalMethod.fingerVein', 'Finger vein'),
      face: t('uiLibrary.deviceCard.history.principalMethod.face', 'Face'),
      biometric: t('uiLibrary.deviceCard.history.principalMethod.biometric', 'Biometric'),
      manual: t('uiLibrary.deviceCard.history.principalMethod.manual', 'Manual'),
      remote: t('uiLibrary.deviceCard.history.principalMethod.remote', 'Remote'),
      auto: t('uiLibrary.deviceCard.history.principalMethod.auto', 'Automatic'),
      schedule: t('uiLibrary.deviceCard.history.principalMethod.schedule', 'Schedule'),
      unknown: t('uiLibrary.deviceCard.history.principalMethod.unknown', 'Unknown method'),
    },
  }
}

function listAsk(pending: boolean, failed: boolean, count: number, hasNext: boolean): ActuationAsk {
  if (failed && count === 0) return { status: 'error' }
  if (pending) return { status: 'pending' }
  return { status: 'ok', count, nextCursor: hasNext ? 'more' : null }
}

interface ActuationRowsProps {
  readonly rows: readonly ActuationRowView[]
}

interface DetailLine {
  readonly label: string
  readonly value: string
}

function detailLines(row: ActuationRowView, t: UiTextFn): readonly DetailLine[] {
  const d = row.details
  const lines: DetailLine[] = [
    {
      label: t('uiLibrary.deviceCard.history.detail.when', 'When'),
      value: d.exact,
    },
    {
      label: t('uiLibrary.deviceCard.history.detail.capability', 'Capability'),
      value: d.capability,
    },
    {
      label: t('uiLibrary.deviceCard.history.detail.field', 'Field'),
      value: d.field,
    },
    {
      label: t('uiLibrary.deviceCard.history.detail.change', 'Change'),
      value: d.change,
    },
    {
      label: t('uiLibrary.deviceCard.history.detail.actor', 'Who'),
      value: d.actorKind === d.actorName ? d.actorName : `${d.actorKind} · ${d.actorName}`,
    },
  ]
  if (d.command !== null) {
    lines.push({
      label: t('uiLibrary.deviceCard.history.detail.command', 'Command'),
      value: d.command,
    })
  }
  lines.push(
    {
      label: t('uiLibrary.deviceCard.history.detail.outcome', 'Outcome'),
      value: d.outcome,
    },
    {
      label: t('uiLibrary.deviceCard.history.detail.id', 'Row id'),
      value: d.rowId,
    },
  )
  return lines
}

function ActuationRow({ row }: { readonly row: ActuationRowView }): ReactElement {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const detailsId = `dc-actuation-details-${row.id}`
  return (
    <li
      data-testid="dc-actuation-row"
      data-outcome={row.outcome}
      className="flex flex-col gap-1 border-b border-border-subtle py-1 last:border-b-0"
    >
      <div className="flex items-center gap-2">
        <time
          className="shrink-0 text-xs tabular-nums text-foreground-muted"
          title={row.details.exact}
          data-testid="dc-actuation-clock"
        >
          {row.time}
        </time>
        <div className="min-w-0 flex-1" data-testid="dc-actuation-line">
          <p className="break-words text-sm text-foreground">
            <span className="font-medium">{row.field}</span>
            {row.change.length > 0 ? (
              <>
                {' '}
                <span className="text-foreground-muted">{row.change}</span>
              </>
            ) : null}
          </p>
          <p
            className="flex min-w-0 gap-1 text-xs text-foreground-muted"
            data-testid="dc-actuation-actor"
          >
            {row.result === null ? null : <span className="shrink-0">{row.result} ·</span>}
            <span className="min-w-0 truncate">
              {row.actorHref === null ? (
                row.actor
              ) : (
                <a
                  href={hubPath(row.actorHref)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline-offset-2 hover:underline"
                  data-testid="dc-actuation-actor-link"
                >
                  {row.actor}
                </a>
              )}
            </span>
          </p>
        </div>
        <IconButton
          icon={Info}
          size="sm"
          variant="ghost"
          aria-label={t('uiLibrary.deviceCard.history.detail.toggle', 'Details')}
          aria-expanded={open}
          aria-controls={detailsId}
          data-testid="dc-actuation-info"
          onClick={() => setOpen((v) => !v)}
        />
      </div>
      {open ? (
        <dl
          id={detailsId}
          data-testid="dc-actuation-details"
          className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-md bg-surface p-2 text-xs"
        >
          {detailLines(row, t).map((line) => (
            <div key={line.label} className="contents">
              <dt className="text-foreground-muted">{line.label}</dt>
              <dd className="min-w-0 break-words text-foreground">{line.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </li>
  )
}

interface ActuationDay {
  readonly key: string
  readonly label: string
  readonly rows: readonly ActuationRowView[]
}

/** Rows under their day header (the list arrives newest first). */
function ActuationRows({ rows }: ActuationRowsProps): ReactElement {
  const days = rows.reduce<readonly ActuationDay[]>((acc, row) => {
    const last = acc.at(-1)
    if (last !== undefined && last.key === row.dayKey) {
      return [...acc.slice(0, -1), { ...last, rows: [...last.rows, row] }]
    }
    return [...acc, { key: row.dayKey, label: row.dayLabel, rows: [row] }]
  }, [])
  return (
    <div className="flex flex-col gap-2" data-testid="dc-actuation-rows">
      {days.map((day) => (
        <section key={day.key} data-testid="dc-actuation-day" className="flex flex-col">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground-muted">
            {day.label}
          </h4>
          <ul className="flex flex-col">
            {day.rows.map((row) => (
              <ActuationRow key={row.id} row={row} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** The actuations of one device. The History view shows this instead of the values. */
export function ActuationHistory({ deviceId }: ActuationHistoryProps): ReactElement | null {
  const t = useUiText()
  const [user, setUser] = useState<string | null>(null)
  const presence = useCapabilityPresence('device-transitions')
  const query = trpc.deviceTransitions.listTransitions.useInfiniteQuery(
    { deviceId, limit: ACTUATION_PAGE_SIZE },
    {
      enabled: presence === 'present',
      retry: false,
      getNextPageParam: (last) => last.nextCursor ?? undefined,
    },
  )
  const transitions = useMemo(
    () => mergeActuationPages((query.data?.pages ?? []).map((page) => page.transitions)),
    [query.data],
  )
  const hasAction = transitions.some((entry) => entry.actor.kind === 'action')
  const hasAddon = transitions.some((entry) => entry.actor.kind === 'addon')
  const hasBlock = transitions.some(
    (entry) =>
      entry.actor.kind === 'addon' && entry.actor.addonId.startsWith(CORE_BLOCK_ADDON_PREFIX),
  )
  const blocksQuery = useCoreBlocksList(
    {},
    {
      enabled: presence === 'present' && hasBlock,
      retry: false,
      staleTime: 60_000,
    },
  )
  const triggersQuery = useCoreBlocksListTemplateInstances(
    { templateId: LINKED_TRIGGER_TEMPLATE_ID, deviceId },
    {
      enabled: presence === 'present' && hasBlock,
      retry: false,
      staleTime: 60_000,
    },
  )
  const fleet = useDeviceNameIndex()
  const nouns = useDeviceNameNouns()
  const addonsQuery = useAddonsList(undefined, {
    enabled: presence === 'present' && hasAddon,
    retry: false,
    staleTime: 60_000,
  })
  const namesQuery = useActionsList(
    {},
    {
      enabled: presence === 'present' && hasAction,
      retry: false,
      staleTime: 60_000,
    },
  )
  const phrases = phrasesOf(t)
  const triggerPhrase = phrases.trigger
  const blockActors = useMemo(
    () =>
      blockActorsFrom(
        blocksQuery.data?.blocks,
        triggersQuery.data?.instances ?? [],
        (id) => {
          const device = fleet?.byId.get(id)
          return device === undefined
            ? undefined
            : resolveDeviceLabel(device, 'compact', fleet, nouns)
        },
        triggerPhrase,
      ),
    [blocksQuery.data, triggersQuery.data, fleet, nouns, triggerPhrase],
  )
  const book = useMemo<ActuationNameBook>(() => {
    const names = actionNamesFromList(namesQuery.data)
    const addons = addonNamesFromList(addonsQuery.data)
    return {
      blockActor: (id) => blockActors.get(id),
      addonName: (id) => addons.get(id),
      actionName: (id) => names.get(id),
      automationName: (id) => names.get(id),
    }
  }, [namesQuery.data, addonsQuery.data, blockActors])
  const locale = uiLocale()
  const allRows = transitions.map((entry) => actuationRow(entry, Date.now(), locale, phrases, book))
  const users = actuationUsers(allRows)
  // A chosen user who has left the loaded pages filters nothing out of nothing: fall back to every row.
  const activeUser = user !== null && users.some((u) => u.key === user) ? user : null
  const rows = filterActuationsByUser(allRows, activeUser)
  const section = actuationSection(
    presence,
    listAsk(query.isPending, query.isError, transitions.length, query.hasNextPage),
  )
  if (section.kind === 'hidden') return null
  return (
    <section className="flex flex-col gap-1.5" data-testid="dc-actuations">
      {section.kind === 'skeleton' ? (
        <div className="flex flex-col gap-2" data-testid="dc-actuations-skeleton">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : section.kind === 'unread' ? (
        <div data-testid="dc-actuations-unread">
          <ErrorBox
            message={t(
              'uiLibrary.deviceCard.history.actuationsUnread',
              'The actuations could not be read',
            )}
          />
        </div>
      ) : section.kind === 'empty' ? (
        <p
          className="py-2 text-center text-xs text-foreground-muted"
          data-testid="dc-actuations-empty"
        >
          {t('uiLibrary.deviceCard.history.noActuations', 'No actuations yet')}
        </p>
      ) : (
        <>
          {users.length > 1 ? (
            <div
              role="group"
              aria-label={t('uiLibrary.deviceCard.history.byUserFilter', 'Filter by user')}
              className="flex flex-wrap gap-1"
              data-testid="dc-actuation-user-filter"
            >
              {users.map(({ key: name, label }) => (
                <Button
                  key={name}
                  type="button"
                  size="xs"
                  variant={name === activeUser ? 'primary' : 'outline'}
                  aria-pressed={name === activeUser}
                  data-testid="dc-actuation-user-chip"
                  onClick={() => setUser(name === activeUser ? null : name)}
                >
                  {t('uiLibrary.deviceCard.history.byUser', 'By {{name}}', {
                    name: label,
                  })}
                </Button>
              ))}
            </div>
          ) : null}
          <ActuationRows rows={rows} />
          {section.nextCursor === null ? null : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={query.isFetchingNextPage}
              data-testid="dc-actuations-more"
              onClick={() => {
                void query.fetchNextPage()
              }}
            >
              {t('uiLibrary.deviceCard.history.loadMore', 'Load more')}
            </Button>
          )}
        </>
      )}
    </section>
  )
}
