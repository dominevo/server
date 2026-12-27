/**
 * One arm mode's sensors: what each opening reads NOW, whether the arm check
 * looks at it, and the switch that says whether it blocks arming.
 *
 * What a row says and what its switch writes is decided in
 * `alarm-sensor-table-model.ts`; this file only draws it.
 *
 *  - The list is the shared `DataTable` with `DataTableFilterBar` (the same
 *    chrome as the Devices page): a Type filter, the search, ONE
 *    table sorted by name. Area and location are a muted line under the name,
 *    never a grouping (operator, 2026-10-02). On a phone the Type and
 *    "Checked when arming" columns are hidden, so Name, State and the switch fit.
 *  - State and coverage are a SHORT word in a `Badge`; a note appears only when
 *    there is something to add (offline, removed, unreadable).
 *  - The switch ON means "blocks arming". A press sends ONE edit for ONE
 *    device (`onSwitch`) — the page owns the write and refuses a second one
 *    while one is in flight, so this table never builds a list.
 *  - D315: a state cell says "Checking…" until the sensors read ANSWERED; a
 *    failed read says so (once above the list, with Retry); "closed" is only
 *    ever a reading. The area is named only from an answered areas read.
 *  - Q2 (operator, 2026-10-02): a sensor no rule of the mode covers is not a
 *    row (the model drops it). The exception is an uncovered sensor the mode's
 *    non-blocking list still holds: the row is muted and its coverage cell says
 *    so; its switch stays usable, so the stored entry can be removed (D49).
 *  - D49: a listed id the device list no longer holds is still a row
 *    ("Removed"), so it can be switched off the list.
 */

import type { AlarmArmMode } from '@dominevo/types'
import {
  Badge,
  Button,
  DataTable,
  DataTableFilterBar,
  type DataColumn,
  Switch,
  TABLE_SCROLL_MAX_H,
  useDataTableFilter,
  useDeviceLabelById,
  useUiText,
} from '@dominevo/ui-library'
import { adminUiText } from '../../i18n/ui-text-bridge'
import { Loader2 } from 'lucide-react'
import type { ComponentProps, ReactElement } from 'react'
import { AlarmLocksHint, AlarmRelockSelect, lockStateWords } from './alarm-lock-cell'
import { type AlarmLockFacts, type AlarmTableWrite, relockControlWrite } from './alarm-lock-row'
import {
  type AlarmCoverageCell,
  type AlarmSensorCell,
  type AlarmSensorRow,
} from './alarm-sensor-table-model'
import { alarmStateWord } from './alarm-state-word'
import { typeLabel } from './device-filter-bar'
import type { PickerAreasRead } from './device-picker-model'
import { useTranslation } from 'react-i18next'
import i18n from '../../i18n/index'

export interface AlarmSensorTableProps {
  readonly mode: AlarmArmMode
  readonly rows: readonly AlarmSensorRow[]
  /** Retry of a FAILED sensors read; null otherwise. */
  readonly sensorsRetry: (() => void) | null
  /** The write in flight anywhere on the page (one at a time across modes). */
  readonly inFlight: AlarmTableWrite | null
  readonly onSwitch: (
    row: AlarmSensorRow,
    kind: 'blocks' | 'secureOnArm',
    nextValue: boolean,
  ) => void
  /** What the hub says about each LOCK of the rows, by device id (`alarm-lock-row.ts`). */
  readonly locks: ReadonlyMap<number, AlarmLockFacts>
  /** The interval one lock is locked again at in this mode; null = never. */
  readonly onRelock: (row: AlarmSensorRow, minutes: number | null) => void
  readonly areas: PickerAreasRead
  readonly disabled: boolean
}

/** "Piano terra · Sala" — the area only from an ANSWERED areas read (D315); the room alone otherwise. */
export function areaLocationLabel(
  device: { readonly location?: string | null; readonly areaId?: string | null },
  areas: PickerAreasRead,
): string {
  const place = device.location?.trim() ?? ''
  if (areas.state === 'answered' && device.areaId != null) {
    const own = areas.path(device.areaId).at(-1)
    if (own !== undefined && own.name !== place) {
      return place === '' ? own.name : `${own.name} · ${place}`
    }
  }
  return place
}

/** What a cell shows: a short word for the badge and, when there is more to say, a line under it. */
export interface CellWords {
  readonly word: string
  readonly note: string | null
}

function sensorWords(cell: AlarmSensorCell): CellWords {
  switch (cell.kind) {
    case 'checking':
      return { word: i18n.t('system.alarmSensorTable.cellChecking'), note: null }
    case 'hub-too-old':
      return {
        word: i18n.t('system.alarmSensorTable.cellUnknown'),
        note: i18n.t('system.alarmSensorTable.cellHubTooOld'),
      }
    case 'read-failed':
      return {
        word: i18n.t('system.alarmSensorTable.cellUnknown'),
        note: i18n.t('system.alarmSensorTable.cellReadFailedError', { error: cell.error }),
      }
    case 'open':
    case 'closed':
      return {
        word: alarmStateWord(cell.word, i18n.language, adminUiText),
        note: cell.offline ? i18n.t('system.alarmSensorTable.cellOfflineLastKnown') : null,
      }
    case 'unknown':
      return {
        word: i18n.t('system.alarmSensorTable.cellUnknown'),
        note:
          cell.why === 'not-answered'
            ? i18n.t('system.alarmSensorTable.cellNotAnswered')
            : cell.why === 'read-failed'
              ? i18n.t('system.alarmSensorTable.cellReadFailed')
              : i18n.t('system.alarmSensorTable.cellNoState'),
      }
    case 'not-opening':
      return { word: i18n.t('system.alarmSensorTable.cellNotOpening'), note: null }
    case 'removed':
      return {
        word: i18n.t('system.alarmSensorTable.cellRemoved'),
        note: i18n.t('system.alarmSensorTable.cellRemovedNote'),
      }
  }
}

export function listedUncoveredWords(): string {
  return i18n.t('system.alarmSensorTable.listedUncovered')
}

function coverageWords(row: AlarmSensorRow): CellWords {
  if (row.listedUncovered)
    return { word: i18n.t('system.alarmSensorTable.cellNo'), note: listedUncoveredWords() }
  return coverageCellWords(row.coverage)
}

function coverageCellWords(cell: AlarmCoverageCell): CellWords {
  switch (cell.kind) {
    case 'arm-checked':
      return { word: i18n.t('system.alarmSensorTable.cellYes'), note: null }
    case 'arm-checked-skipped': {
      const why =
        cell.reason === 'detection-off'
          ? i18n.t('system.alarmSensorTable.detectionOff')
          : cell.reason
      return {
        word: i18n.t('system.alarmSensorTable.cellSkipped'),
        note: i18n.t('system.alarmSensorTable.cellSkippedNote', { why }),
      }
    }
    case 'unscoped':
      return {
        word: i18n.t('system.alarmSensorTable.cellAllDevices'),
        note: i18n.t('system.alarmSensorTable.cellNeverBlocks'),
      }
    case 'not-covered':
      return {
        word: i18n.t('system.alarmSensorTable.cellNo'),
        note: i18n.t('system.alarmSensorTable.cellNeverBlocks'),
      }
  }
}

type BadgeVariant = NonNullable<ComponentProps<typeof Badge>['variant']>

function sensorVariant(cell: AlarmSensorCell): BadgeVariant {
  switch (cell.kind) {
    case 'open':
    case 'read-failed':
    case 'hub-too-old':
    case 'removed':
      return 'warning'
    case 'closed':
    case 'checking':
    case 'unknown':
    case 'not-opening':
      return 'default'
  }
}

function coverageVariant(row: AlarmSensorRow): BadgeVariant {
  if (row.listedUncovered) return 'default'
  switch (row.coverage.kind) {
    case 'arm-checked':
      return 'success'
    case 'arm-checked-skipped':
      return 'warning'
    case 'unscoped':
    case 'not-covered':
      return 'default'
  }
}

interface WordsCellProps {
  readonly name: 'state' | 'coverage'
  readonly variant: BadgeVariant
  readonly words: CellWords
}

/** A badge with its short word and, under it when there is one, the note as plain text. */
function WordsCell({ name, variant, words }: WordsCellProps) {
  return (
    <span data-testid={`alarm-cell-${name}`} className="flex flex-col items-start gap-0.5">
      <Badge variant={variant} data-testid={`alarm-cell-${name}-badge`}>
        {words.word}
      </Badge>
      {words.note === null ? null : (
        <span
          className="text-caption text-foreground-subtle"
          data-testid={`alarm-cell-${name}-note`}
        >
          {words.note}
        </span>
      )}
    </span>
  )
}

interface AlarmDeviceNameProps {
  readonly id: number
  readonly stored: string
}

function AlarmDeviceName({ id, stored }: AlarmDeviceNameProps): ReactElement {
  const label = useDeviceLabelById(id, 'compact', stored)
  return <span className="truncate text-xs font-medium text-foreground">{label}</span>
}

interface AlarmNamedSwitchProps {
  readonly deviceId: number
  readonly storedName: string
  readonly phraseKey: string
  readonly phraseFallback: string
  readonly checked: boolean
  readonly onCheckedChange: (next: boolean) => void
  readonly disabled: boolean
  readonly testId: string
  readonly busy: boolean
  readonly waiting: boolean
  readonly title?: string
}

function AlarmNamedSwitch(props: AlarmNamedSwitchProps): ReactElement {
  const name = useDeviceLabelById(props.deviceId, 'compact', props.storedName)
  return (
    <Switch
      checked={props.checked}
      onCheckedChange={props.onCheckedChange}
      disabled={props.disabled}
      data-device-id={String(props.deviceId)}
      data-testid={props.testId}
      aria-label={i18n.t(props.phraseKey, props.phraseFallback, { name })}
      aria-busy={props.busy ? true : undefined}
      aria-disabled={props.waiting ? true : undefined}
      className={props.waiting ? 'opacity-50' : undefined}
      {...(props.title !== undefined ? { title: props.title } : {})}
    />
  )
}

function sensorColumns(props: AlarmSensorTableProps): readonly DataColumn<AlarmSensorRow>[] {
  const { mode, inFlight, onSwitch, areas, disabled, locks, onRelock } = props
  return [
    {
      key: 'name',
      header: i18n.t('system.alarmSensorTable.name', 'Name'),
      mobile: 'primary',
      sortValue: (r) => r.device.name,
      render: (r) => {
        const place = areaLocationLabel(r.device, areas)
        const relock = locks.get(r.device.id)?.relock ?? null
        return (
          <span
            className="flex min-w-0 flex-col"
            data-testid="alarm-cell-name"
            data-muted={r.listedUncovered ? 'true' : undefined}
          >
            <AlarmDeviceName id={r.device.id} stored={r.device.name} />
            {place === '' ? null : (
              <span
                className="truncate text-caption text-foreground-subtle"
                data-testid="alarm-cell-area"
              >
                {place}
              </span>
            )}
            {relock === null ? null : (
              <AlarmRelockSelect
                deviceId={r.device.id}
                storedName={r.device.name}
                minutes={relock.minutes}
                onPick={(minutes) => onRelock(r, minutes)}
                write={relockControlWrite(inFlight, mode, r.device.id)}
                disabled={disabled}
              />
            )}
          </span>
        )
      },
    },
    {
      key: 'type',
      header: i18n.t('system.alarmSensorTable.type', 'Type'),
      mobile: 'hidden',
      sortValue: (r) => typeLabel(r.device.type ?? null, adminUiText),
      render: (r) => (
        <span className="text-caption text-foreground-subtle">
          {typeLabel(r.device.type ?? null, adminUiText)}
        </span>
      ),
    },
    {
      key: 'state',
      header: i18n.t('system.alarmSensorTable.state', 'State'),
      mobile: 'keep',
      notSortableReason: i18n.t(
        'system.alarmSensorTable.notSortable',
        'A state with a note has no single order.',
      ),
      render: (r) => {
        const read = { variant: sensorVariant(r.cell), words: sensorWords(r.cell) }
        const failure = locks.get(r.device.id)?.failure ?? null
        const shown =
          failure === null ? read : lockStateWords(r.cell, read, failure, Date.now(), adminUiText)
        return <WordsCell name="state" variant={shown.variant} words={shown.words} />
      },
    },
    {
      key: 'coverage',
      header: i18n.t('system.alarmSensorTable.checkedWhenArming', 'Checked when arming'),
      mobile: 'hidden',
      notSortableReason: i18n.t(
        'system.alarmSensorTable.notSortable',
        'A state with a note has no single order.',
      ),
      render: (r) => (
        <WordsCell name="coverage" variant={coverageVariant(r)} words={coverageWords(r)} />
      ),
    },
    {
      key: 'blocks',
      header: i18n.t('system.alarmSensorTable.blocksArming', 'Blocks arming'),
      align: 'right',
      mobile: 'keep',
      notSortableReason: i18n.t(
        'system.alarmSensorTable.switchNotSortable',
        'A switch is a control, not a value.',
      ),
      render: (r) => {
        const busy =
          inFlight !== null &&
          inFlight.mode === mode &&
          inFlight.deviceId === r.device.id &&
          inFlight.kind === 'blocks'
        const waiting = inFlight !== null && !busy
        return (
          <span className="inline-flex items-center justify-end gap-1">
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
            <AlarmNamedSwitch
              deviceId={r.device.id}
              storedName={r.device.name}
              phraseKey="system.alarmSensorTable.blocksArming2"
              phraseFallback="Blocks arming: {{name}}"
              checked={r.blocks}
              onCheckedChange={(next) => onSwitch(r, 'blocks', next)}
              disabled={disabled}
              testId="alarm-switch-blocks"
              busy={busy}
              waiting={waiting}
            />
          </span>
        )
      },
    },
    {
      key: 'secure',
      headerRender: () => (
        <span
          title={i18n.t(
            'system.alarmSensorTable.closeLockOrTurnOff',
            'Close, lock, or turn off when this mode arms',
          )}
        >
          {i18n.t('system.alarmSensorTable.secureOnArm', 'Secure on arm')}
        </span>
      ),
      align: 'right',
      mobile: 'keep',
      notSortableReason: i18n.t(
        'system.alarmSensorTable.switchNotSortable',
        'A switch is a control, not a value.',
      ),
      render: (r) => {
        if (!r.controllable) {
          return <span className="text-caption text-foreground-subtle">—</span>
        }
        const busy =
          inFlight !== null &&
          inFlight.mode === mode &&
          inFlight.deviceId === r.device.id &&
          inFlight.kind === 'secureOnArm'
        const waiting = inFlight !== null && !busy
        return (
          <span className="inline-flex items-center justify-end gap-1">
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
            <AlarmNamedSwitch
              deviceId={r.device.id}
              storedName={r.device.name}
              phraseKey="system.alarmSensorTable.secureOnArmCloseLock"
              phraseFallback="Secure on arm (close/lock/off): {{name}}"
              checked={r.secureOnArm}
              onCheckedChange={(next) => onSwitch(r, 'secureOnArm', next)}
              disabled={disabled}
              testId="alarm-switch-secure"
              busy={busy}
              waiting={waiting}
              title={i18n.t(
                'system.alarmSensorTable.closeLockOrTurnOff',
                'Close, lock, or turn off when this mode arms',
              )}
            />
          </span>
        )
      },
    },
  ]
}

export function AlarmSensorTable(props: AlarmSensorTableProps) {
  const { t } = useTranslation()
  const { mode, sensorsRetry } = props
  return (
    <div className="space-y-2" data-testid={`alarm-sensors-${mode}`}>
      {sensorsRetry !== null ? (
        <div
          className="flex items-center gap-2 text-xs text-warning"
          data-testid="alarm-sensors-failed"
        >
          <span>
            {t(
              'system.alarmSensorTable.couldNotReadTheSensor',
              'Could not read the sensor states.',
            )}
          </span>
          <Button type="button" size="sm" variant="outline" onClick={sensorsRetry}>
            {t('common.retry', 'Retry')}
          </Button>
        </div>
      ) : null}
      <AlarmLocksHint locks={props.locks} />
      <SensorList {...props} />
    </div>
  )
}

const TYPE_GROUP = 'type'

function SensorList(props: AlarmSensorTableProps): ReactElement {
  const { t } = useTranslation()
  const uiText = useUiText()
  const { rows, areas } = props
  const filter = useDataTableFilter<AlarmSensorRow>(rows, {
    searchText: (r) => [
      r.device.name,
      areaLocationLabel(r.device, areas),
      typeLabel(r.device.type ?? null, uiText),
    ],
    facetGroups: [{ id: TYPE_GROUP, value: (r) => typeLabel(r.device.type ?? null, uiText) }],
  })
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <DataTableFilterBar
        state={filter.state}
        facets={filter.facets}
        groups={filter.groups.map((g) => ({
          ...g,
          label: t('system.alarmSensorTable.type', 'Type'),
          display: 'menu',
        }))}
        labels={{
          searchPlaceholder: t('system.alarmSensorTable.searchSensors', 'Search sensors'),
          searchLabel: t('system.alarmSensorTable.searchSensors', 'Search sensors'),
          facetsLabel: t('system.alarmSensorTable.filters', 'Sensor filters'),
          clearLabel: t('system.alarmSensorTable.clearFilters', 'Clear filters'),
        }}
        onSearch={filter.setSearch}
        onToggleFacet={filter.toggleFacet}
        onToggleGroupFacet={filter.toggleGroupFacet}
        onClear={filter.clear}
      />
      <DataTable<AlarmSensorRow>
        columns={sensorColumns(props)}
        rows={filter.rows}
        rowKey={(r) => String(r.device.id)}
        defaultSort={{ columnKey: 'name', dir: 'asc' }}
        pageSize={100}
        maxBodyHeight={TABLE_SCROLL_MAX_H}
        rowClassName={(r) => (r.listedUncovered ? 'opacity-60' : undefined)}
        emptyMessage={t('system.alarmSensorTable.noMatch', 'No sensor matches.')}
      />
    </div>
  )
}
