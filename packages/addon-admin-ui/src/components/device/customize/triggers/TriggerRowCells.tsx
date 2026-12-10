/**
 * The cells of a "Triggered by" row in the Customize table, in the table's four
 * columns: the source (item), the event it fires on (value), the action as text with
 * its "off again after" time (source column), and the active switch with edit and
 * remove (actions). The row is a summary: the dialog edits it, and nothing here writes.
 */
import { IconButton, useDeviceStateGetCapSlice } from '@dominevo/ui-library'
import { Pencil, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  EVENT_EMITTER_CAP,
  firedEvents,
  firedVocabularyOf,
} from '../../../../pages/build/automation/fired-model'
import { LinkedNameCell } from '../kinds/LinkedNameCell'
import { RowActiveSwitch } from '../table/RowActiveSwitch'
import { formatSeconds } from '../../../../pages/system/notification-digest.helpers'
import { TriggerHistory } from './TriggerHistory'
import { canHold, filterSummary } from './linked-triggers-model'
import { EmptyCollectionCell, SectionAddButton } from '../kinds/EmptyCollectionCell'
import type { TriggeredByState, TriggerTableLine, TriggerTableRow } from './useTriggeredBy'

function Muted({ children }: { readonly children: ReactNode }): ReactNode {
  return <span className="text-xs text-foreground-subtle">{children}</span>
}

export function TriggerItem({ line }: { readonly line: TriggerTableLine }): ReactNode {
  const { t } = useTranslation()
  switch (line.kind) {
    case 'triggerSection':
      return (
        <span className="text-caption font-medium uppercase tracking-wide text-foreground-muted">
          {t('customize.triggers.title')}
        </span>
      )
    case 'triggerPending':
      return (
        <span role="status" className="text-xs text-foreground-subtle">
          {t('customize.assign.checking')}
        </span>
      )
    case 'triggerEmpty':
      return <EmptyCollectionCell onAdd={line.onAdd} testId="trigger-add" />
    case 'triggerNotice':
      return (
        <span
          role="alert"
          className={`text-xs break-words ${line.tone === 'danger' ? 'text-danger' : 'text-warning'}`}
        >
          {line.message}
        </span>
      )
    case 'triggerEntry':
      return (
        <LinkedNameCell name={line.row.name} deviceId={line.row.deviceId} detail={line.row.detail}>
          {line.row.flagged && (
            <span role="alert" className="text-caption text-warning">
              {t('customize.triggers.flagged')}
            </span>
          )}
          <TriggerHistory blockId={line.row.blockId} sourceDeviceId={line.row.deviceId} />
        </LinkedNameCell>
      )
  }
}

/** How many events a row spells out before it counts the rest. */
const EVENTS_SHOWN = 2

/** What the device of a link that names no event declares: not yet answered, unreadable, or its events. */
type DeclaredEvents =
  | { readonly kind: 'pending' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'known'; readonly ids: readonly string[] }

const NOT_ASKED: DeclaredEvents = { kind: 'known', ids: [] }

/** The events the device of a link declares; asked only for a link that names none. */
function useDeclaredEvents(deviceId: number, enabled: boolean): DeclaredEvents {
  const query = useDeviceStateGetCapSlice({ deviceId, capName: EVENT_EMITTER_CAP }, { enabled })
  if (!enabled) return NOT_ASKED
  const state = firedVocabularyOf({ status: query.status, data: query.data })
  return state.kind === 'known'
    ? { kind: 'known', ids: firedEvents(state.vocabulary, undefined).map((e) => e.id) }
    : state
}

interface FiredTextProps {
  readonly events: readonly string[]
  readonly parts: readonly string[]
  /** The link names no event: it fires on every event of its device. */
  readonly unfiltered: boolean
  readonly declared: DeclaredEvents
}

/**
 * The events and parts of an event link. A link that names no event fires on all of
 * them: the row spells out what the device declares, says "All events" for a device
 * that declares none (it fires events it does not list), and says so while the device
 * has not answered or could not be read. An unanswered read never looks like no events.
 */
function FiredText({ events, parts, unfiltered, declared }: FiredTextProps): ReactNode {
  const { t } = useTranslation()
  const partsText =
    parts.length === 0 ? null : t('customize.triggers.partsNamed', { parts: parts.join(', ') })
  if (unfiltered && declared.kind !== 'known') {
    return (
      <>
        <span role={declared.kind === 'pending' ? 'status' : 'alert'}>
          {declared.kind === 'pending'
            ? t('customize.assign.checking')
            : t('automation.fired.unknown')}
        </span>
        {partsText !== null && ` · ${partsText}`}
      </>
    )
  }
  const named = unfiltered && declared.kind === 'known' ? declared.ids : events
  const shown = named.slice(0, EVENTS_SHOWN).join(', ')
  // A row keeps the first few events and counts the rest; the title has them all.
  const eventText =
    named.length === 0
      ? unfiltered
        ? t('customize.triggers.allEvents')
        : null
      : named.length > EVENTS_SHOWN
        ? t('customize.triggers.eventsMore', { shown, more: named.length - EVENTS_SHOWN })
        : shown
  return (
    <span {...(named.length > EVENTS_SHOWN ? { title: named.join(', ') } : {})}>
      {[eventText, partsText].filter((text) => text !== null).join(' · ')}
    </span>
  )
}

function EventSummary({ row }: { readonly row: TriggerTableRow }): ReactNode {
  const { t } = useTranslation()
  const summary = filterSummary(row.filter)
  const unfiltered = row.filter.kind === 'fired' && summary.events.length === 0
  const declared = useDeclaredEvents(row.deviceId, unfiltered)
  return (
    <span className="min-w-0 break-words text-xs text-foreground-subtle">
      {row.filter.kind === 'motion' ? (
        t('customize.triggers.motionDetected')
      ) : row.filter.kind === 'detection' ? (
        row.filter.classes.map((c) => t(`customize.triggers.classes.${c}`)).join(', ')
      ) : summary.custom ? (
        t('customize.triggers.customFilter')
      ) : (
        <FiredText
          events={summary.events}
          parts={summary.parts}
          unfiltered={unfiltered}
          declared={declared}
        />
      )}
      {row.condition !== null && (
        <span className="ml-1 text-caption text-foreground-muted">
          {t('customize.triggers.windowSet')}
        </span>
      )}
    </span>
  )
}

export function TriggerValue({ line }: { readonly line: TriggerTableLine }): ReactNode {
  if (line.kind !== 'triggerEntry') return null
  return <EventSummary row={line.row} />
}

function TriggerAction({
  row,
  state,
}: {
  readonly row: TriggerTableRow
  readonly state: TriggeredByState
}): ReactNode {
  const { t } = useTranslation()
  const hold = row.onForSeconds !== null && canHold(row.action.actionId)
  return (
    <span className="min-w-0 break-words text-xs text-foreground-muted">
      {state.actionLabelOf(row.action)}
      {row.onForSeconds !== null && hold && (
        <span className="ml-1 text-foreground-subtle">
          ·{' '}
          {t('customize.triggers.heldFor', {
            time: formatSeconds(row.onForSeconds),
          })}
        </span>
      )}
    </span>
  )
}

export function TriggerSource({
  line,
  state,
}: {
  readonly line: TriggerTableLine
  readonly state: TriggeredByState
}): ReactNode {
  if (line.kind !== 'triggerEntry') return null
  return <TriggerAction row={line.row} state={state} />
}

export function TriggerButtons({
  line,
  state,
}: {
  readonly line: TriggerTableLine
  readonly state: TriggeredByState
}): ReactNode {
  const { t } = useTranslation()
  if (line.kind === 'triggerSection') {
    const empty = state.lines.some((l) => l.kind === 'triggerEmpty')
    if (!state.canAdd || empty || state.busy) return null
    return <SectionAddButton onAdd={state.openAdd} testId="trigger-section-add" />
  }
  if (line.kind !== 'triggerEntry') return null
  const { row } = line
  const who = row.name ?? row.deviceId
  return (
    <span className="flex items-center justify-end gap-1">
      <RowActiveSwitch
        title={String(who)}
        checked={row.enabled}
        disabled={state.busy}
        testId={`trigger-active-${row.key}`}
        onChange={(enabled) => state.setEnabled(row, enabled)}
      />
      <IconButton
        icon={Pencil}
        variant="ghost"
        size="sm"
        aria-label={t('customize.triggers.editTrigger', { name: who })}
        disabled={state.busy}
        onClick={() => state.openEdit(row)}
      />
      <IconButton
        icon={X}
        variant="ghost"
        size="sm"
        aria-label={t('customize.assign.removeNamed', { name: who })}
        disabled={state.busy}
        onClick={() => state.unlink(row)}
      />
    </span>
  )
}
