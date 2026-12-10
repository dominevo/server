/**
 * The condition fields of the one trigger dialog: which events and parts of the
 * source device fire it, or which detected classes of a camera. The event and part
 * choices are the device's own vocabulary (its `event-emitter` slice); until that
 * read answers nothing is offered, so an unanswered device never looks like one
 * with no events.
 *
 * Events are always an explicit list: there is no "All" chip, and a pick with no event
 * is one the dialog refuses to save. A stored link that names no event (`explicit` off)
 * shows every declared event on. Parts narrow only when some are off: every part on is
 * stored as no part list, because a list of every part would drop an event that comes
 * from no part.
 */
import { ToggleChipRow, useDeviceStateGetCapSlice } from '@dominevo/ui-library'
import { type ReactNode, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  EVENT_EMITTER_CAP,
  firedEvents,
  firedSources,
  firedVocabularyOf,
} from '../../../../pages/build/automation/fired-model'
import {
  chipIds,
  chipsOff,
  eventChipsOff,
  DETECTION_CLASSES,
  type DetectionClass,
  type FiredPick,
  pickedOf,
} from './linked-triggers-model'

export interface FiredFieldsProps {
  readonly deviceId: number
  readonly pick: FiredPick
  readonly onChange: (pick: FiredPick) => void
  /** The pick is the dialog's own: no event named is none. Off: a stored link, where it is every event. */
  readonly explicit?: boolean
  /** The events offered (declared, then stored ones no longer declared); null until the vocabulary is known. */
  readonly onEventsDeclared?: (ids: readonly string[] | null) => void
}

export function FiredFields({
  deviceId,
  pick,
  onChange,
  explicit = false,
  onEventsDeclared,
}: FiredFieldsProps): ReactNode {
  const { t } = useTranslation()
  const query = useDeviceStateGetCapSlice({
    deviceId,
    capName: EVENT_EMITTER_CAP,
  })
  const state = firedVocabularyOf({ status: query.status, data: query.data })
  const vocabulary = state.kind === 'known' ? state.vocabulary : []
  const parts = firedSources(vocabulary)
  const events = firedEvents(vocabulary, undefined)
  const partIds = chipIds(
    parts.map((p) => p.id),
    pick.parts,
  )
  const eventIds = chipIds(
    events.map((e) => e.id),
    pick.events,
  )
  const known = state.kind === 'known'
  // The ids as one string: the effect reports a change of content, not a new array.
  const declaredKey = known ? eventIds.join('\n') : null
  useEffect(() => {
    onEventsDeclared?.(
      declaredKey === null ? null : declaredKey === '' ? [] : declaredKey.split('\n'),
    )
  }, [declaredKey, onEventsDeclared])
  const eventsOff = eventChipsOff(eventIds, pick.events, explicit)
  /** What the event chips show, as the list a change hands back. */
  const eventsOn = eventIds.filter((id) => !eventsOff.has(id))
  const partLabel = new Map(parts.map((p) => [p.id, p.label]))
  const eventLabel = new Map(events.map((e) => [e.id, e.label]))
  return (
    <>
      {state.kind !== 'known' && (
        <p
          role={state.kind === 'unknown' ? 'alert' : 'status'}
          className={`text-xs ${state.kind === 'unknown' ? 'text-warning' : 'text-foreground-subtle'}`}
        >
          {state.kind === 'pending' ? t('automation.fired.loading') : t('automation.fired.unknown')}
        </p>
      )}
      {eventIds.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-xs text-foreground-muted">{t('customize.triggers.events')}</span>
          <ToggleChipRow
            chips={eventIds.map((id) => ({
              id,
              label: eventLabel.get(id) ?? id,
            }))}
            off={eventsOff}
            wrap
            ariaLabel={t('customize.triggers.events')}
            onChange={(off) =>
              onChange({
                ...pick,
                events: eventIds.filter((id) => !off.has(id)),
              })
            }
          />
        </div>
      )}
      {partIds.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-xs text-foreground-muted">{t('customize.triggers.parts')}</span>
          <ToggleChipRow
            chips={partIds.map((id) => ({
              id,
              label: partLabel.get(id) ?? id,
            }))}
            off={chipsOff(partIds, pick.parts)}
            wrap
            ariaLabel={t('customize.triggers.parts')}
            onChange={(off) => {
              // At least one part stays on; the events go back as the list the chips show.
              const next = pickedOf(partIds, off)
              if (next !== null) onChange({ events: eventsOn, parts: next })
            }}
          />
        </div>
      )}
    </>
  )
}

export interface ClassFieldsProps {
  readonly classes: readonly DetectionClass[]
  readonly onChange: (classes: readonly DetectionClass[]) => void
}

/** Which detected classes of a camera fire the trigger. At least one stays on. */
export function ClassFields({ classes, onChange }: ClassFieldsProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-foreground-muted">{t('customize.triggers.classesLabel')}</span>
      <ToggleChipRow
        chips={DETECTION_CLASSES.map((id) => ({
          id,
          label: t(`customize.triggers.classes.${id}`),
        }))}
        off={new Set(DETECTION_CLASSES.filter((id) => !classes.includes(id)))}
        allLabel={t('customize.triggers.anyClass')}
        wrap
        ariaLabel={t('customize.triggers.classesLabel')}
        onChange={(off) => {
          const next = DETECTION_CLASSES.filter((id) => !off.has(id))
          if (next.length > 0) onChange(next)
        }}
      />
    </div>
  )
}
