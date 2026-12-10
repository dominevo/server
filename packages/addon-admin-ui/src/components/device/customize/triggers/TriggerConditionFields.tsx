/**
 * The condition fields of the one trigger dialog: which events and parts of the
 * source device fire it, or which detected classes of a camera. The event and part
 * choices are the device's own vocabulary (its `event-emitter` slice); until that
 * read answers nothing is offered, so an unanswered device never looks like one
 * with no events.
 *
 * There is no "All" chip. Events the operator picks are an explicit list, and a pick with
 * no event is one the dialog refuses to save. Stored events the operator has not touched
 * (`explicit` off) are shown as stored: a link that names none shows every declared event
 * on, and is saved without a list unless an event chip is changed. Every event on, like
 * every part on, is stored as no list: a list of every part would drop an event that
 * comes from no part, and a list of today's events would drop one declared later. A
 * device that declares no events, or answers that it has no event slice, offers no chips:
 * a new link to it is saved with no list. While the device has not answered, a new link
 * cannot be saved, and a stored one is saved with the events it already has.
 */
import { ToggleChipRow, useDeviceStateGetCapSlice } from '@dominevo/ui-library'
import { type ReactNode, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  EVENT_EMITTER_CAP,
  firedEvents,
  firedSources,
} from '../../../../pages/build/automation/fired-model'
import { linkVocabularyOf } from './link-vocabulary'
import {
  chipIds,
  chipsOff,
  eventChipsOff,
  DETECTION_CLASSES,
  type DetectionClass,
  type FiredAxis,
  type FiredPick,
  pickedOf,
} from './linked-triggers-model'

export interface FiredFieldsProps {
  readonly deviceId: number
  readonly pick: FiredPick
  /** The pick after a chip change, and which chips changed. */
  readonly onChange: (pick: FiredPick, axis: FiredAxis) => void
  /** The events are the dialog's own pick: no event named is none. Off: stored events, where none named is every event. */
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
  const state = linkVocabularyOf({ status: query.status, data: query.data })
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
              onChange({ ...pick, events: eventIds.filter((id) => !off.has(id)) }, 'events')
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
              // At least one part stays on. The events go back as they are held, not as the
              // chips show them: a part change never turns "no event list" into a list.
              const next = pickedOf(partIds, off)
              if (next !== null) onChange({ events: pick.events, parts: next }, 'parts')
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
