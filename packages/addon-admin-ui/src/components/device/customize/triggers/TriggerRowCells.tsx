/**
 * The cells of a "Triggered by" or a "Controls" row in the Customize table, in the table's
 * four columns: the device at the other end (item), the event it fires on (value), the action as text with
 * its "off again after" time (source column), and the active switch with edit and
 * remove (actions). The row is a summary: the dialog edits it, and nothing here writes.
 */
import { eventKindLabel, type VocabLocale } from '@dominevo/types'
import { IconButton, useDeviceStateGetCapSlice } from '@dominevo/ui-library'
import { Pencil, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AudioMatch } from '../../../../pages/build/automation/audio-match-model'
import { EVENT_EMITTER_CAP, firedEvents } from '../../../../pages/build/automation/fired-model'
import { vocabLocale } from '../../../../pages/build/flow/command-vocab'
import { formatSeconds } from '../../../../pages/system/notification-digest.helpers'
import { EmptyCollectionCell } from '../kinds/EmptyCollectionCell'
import { LinkedNameCell } from '../kinds/LinkedNameCell'
import { RowActiveSwitch } from '../table/RowActiveSwitch'
import { areaView, type LinkArea } from './link-areas'
import type { LinkSideState, TriggerTableLine, TriggerTableRow } from './link-lines'
import type { LinkSide } from './link-sides'
import { linkVocabularyOf } from './link-vocabulary'
import { canTurnOff } from '../../../device-do-action/turn-off'
import { filterSummary, rowSourceEnd } from './linked-triggers-model'
import { TriggerHistory } from './TriggerHistory'
import { useCameraAreas } from './use-camera-areas'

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
    case 'controlSection':
      return (
        <span className="text-caption font-medium uppercase tracking-wide text-foreground-muted">
          {t('customize.controls.title')}
        </span>
      )
    case 'triggerPending':
      return (
        <span role="status" className="text-xs text-foreground-subtle">
          {t('customize.assign.checking')}
        </span>
      )
    case 'triggerEmpty':
    case 'controlEmpty':
      return <EmptyCollectionCell />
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
        <LinkedNameCell
          name={line.row.name}
          deviceId={line.row.otherDeviceId}
          detail={line.row.detail}
        >
          {line.row.flagged && (
            <span role="alert" className="text-caption text-warning">
              {t('customize.triggers.flagged')}
            </span>
          )}
          {line.side === 'source' && line.row.otherSources > 0 && (
            <span className="text-caption text-foreground-subtle">
              {t('customize.controls.shared', { count: line.row.otherSources })}
            </span>
          )}
          <TriggerHistory blockId={line.row.blockId} sourceDeviceId={line.row.deviceId} />
        </LinkedNameCell>
      )
  }
}

/** How many events a row spells out before it counts the rest. */
const EVENTS_SHOWN = 2

/** What the device of an event link declares: not yet answered, unreadable, or its events by id. */
type DeclaredEvents =
  | { readonly kind: 'pending' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'known'; readonly labels: ReadonlyMap<string, string> }

const NOT_ASKED: DeclaredEvents = { kind: 'known', labels: new Map() }

/** The events the device of a link declares, with the labels the dialog chips show. */
function useDeclaredEvents(deviceId: number, enabled: boolean): DeclaredEvents {
  const query = useDeviceStateGetCapSlice({ deviceId, capName: EVENT_EMITTER_CAP }, { enabled })
  if (!enabled) return NOT_ASKED
  const state = linkVocabularyOf({ status: query.status, data: query.data })
  return state.kind === 'known'
    ? {
        kind: 'known',
        labels: new Map(firedEvents(state.vocabulary, undefined).map((e) => [e.id, e.label])),
      }
    : state
}

interface FiredTextProps {
  readonly events: readonly string[]
  readonly parts: readonly string[]
  /** The link names no event. */
  readonly unfiltered: boolean
  readonly declared: DeclaredEvents
}

/**
 * The events and parts of an event link, by the labels the device declares (the id for
 * an event it does not declare, or while it has not answered). A link that names no
 * event shows what its device declares, "All events" when the device declares none, and
 * a checking or could-not-be-read marker while the read has no answer: an unanswered
 * read never looks like no events.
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
  const labels = declared.kind === 'known' ? declared.labels : new Map<string, string>()
  const named = (unfiltered ? [...labels.keys()] : events).map((id) => labels.get(id) ?? id)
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

/**
 * The value column keeps one line on a phone. A sound summary (many labels and
 * a threshold), a two-state one (a sentence with the device's name) and one with areas are
 * the ones that can outgrow every other row, so they alone wrap inside a floor; the other rows are laid
 * out as before.
 */
const LONG_SUMMARY_PHONE_WRAP = 'max-sm:inline-block max-sm:min-w-40 max-sm:whitespace-normal'

/** The labels an audio source names, as the operator reads them; empty when it names none. */
function audioLabelNames(match: AudioMatch, locale: VocabLocale): readonly string[] {
  return match.labels.map((id) => eventKindLabel(`audio-${id}`, locale))
}

interface AreaTextProps {
  readonly deviceId: number
  readonly area: LinkArea
}

/**
 * The areas a camera link is limited to, by the name they have now. A deleted one is said here:
 * the link does not start there any more, and it never widens to the whole picture by itself.
 */
function AreaText({ deviceId, area }: AreaTextProps): ReactNode {
  const { t } = useTranslation()
  const areas = useCameraAreas(deviceId)
  if (areas.kind !== 'known') {
    return (
      <span role={areas.kind === 'pending' ? 'status' : 'alert'}>
        {' · '}
        {t(
          areas.kind === 'pending'
            ? 'customize.triggers.areasLoading'
            : 'customize.triggers.areasUnread',
        )}
      </span>
    )
  }
  const { names, gone } = areaView(area, areas.all)
  return (
    <>
      {names.length > 0 && ` ${t('customize.triggers.inAreas', { areas: names.join(', ') })}`}
      {gone.length > 0 && (
        <span role="alert" className="block text-caption text-warning">
          {t(
            names.length === 0 ? 'customize.triggers.areaGone' : 'customize.triggers.areaGoneSome',
          )}
        </span>
      )}
    </>
  )
}

function EventSummary({ row }: { readonly row: TriggerTableRow }): ReactNode {
  const { t, i18n } = useTranslation()
  const summary = filterSummary(row.filter)
  const unfiltered = row.filter.kind === 'fired' && summary.events.length === 0
  const declared = useDeclaredEvents(row.deviceId, row.filter.kind === 'fired')
  return (
    <span
      className={`min-w-0 break-words text-xs text-foreground-subtle ${row.filter.kind === 'audio' || row.stateText !== null || row.area !== null ? LONG_SUMMARY_PHONE_WRAP : ''}`}
    >
      {row.stateText !== null ? (
        row.stateText
      ) : row.filter.kind === 'motion' ? (
        t('customize.triggers.motionDetected')
      ) : row.filter.kind === 'detection' ? (
        row.filter.classes.map((c) => t(`customize.triggers.classes.${c}`)).join(', ')
      ) : row.filter.kind === 'audio' ? (
        [
          ...audioLabelNames(row.filter.match, vocabLocale(i18n.language)),
          ...(row.filter.match.loudDbfs === null
            ? []
            : [t('customize.triggers.audioLoud', { value: row.filter.match.loudDbfs })]),
        ].join(', ')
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
      {row.area !== null && <AreaText deviceId={row.deviceId} area={row.area} />}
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
  readonly state: LinkSideState
}): ReactNode {
  const { t } = useTranslation()
  const hold = row.onForSeconds !== null && canTurnOff(row.action.actionId)
  return (
    <span className="min-w-0 break-words text-xs text-foreground-muted">
      {state.actionLabelOf(row)}
      {row.onForSeconds !== null && hold && (
        <span className="ml-1 text-foreground-subtle">
          ·{' '}
          {t(
            row.onForSourceEnds
              ? `turnOff.afterSource.${rowSourceEnd(row)}`
              : row.onForAreaEmpty && row.area !== null
                ? 'turnOff.afterArea'
                : 'turnOff.after',
            { time: formatSeconds(row.onForSeconds) },
          )}
        </span>
      )}
    </span>
  )
}

export function TriggerSource({
  line,
  states,
}: {
  readonly line: TriggerTableLine
  readonly states: Readonly<Record<LinkSide, LinkSideState>>
}): ReactNode {
  if (line.kind !== 'triggerEntry') return null
  return <TriggerAction row={line.row} state={states[line.side]} />
}

export function TriggerButtons({
  line,
  states,
}: {
  readonly line: TriggerTableLine
  readonly states: Readonly<Record<LinkSide, LinkSideState>>
}): ReactNode {
  const { t } = useTranslation()
  if (line.kind !== 'triggerEntry') return null
  const { row } = line
  const state = states[line.side]
  const who = row.name ?? row.otherDeviceId
  return (
    <span className="flex items-center justify-end gap-1">
      <RowActiveSwitch
        title={String(who)}
        checked={row.enabled}
        disabled={state.busy}
        testId={`${line.side === 'target' ? 'trigger' : 'control'}-active-${row.key}`}
        onChange={(enabled) => state.setEnabled(row, enabled)}
      />
      <IconButton
        icon={Pencil}
        variant="ghost"
        size="sm"
        aria-label={t(
          line.side === 'target'
            ? 'customize.triggers.editTrigger'
            : 'customize.controls.editControl',
          { name: who },
        )}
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
