import type { DeviceSearchRequires } from '@dominevo/types'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { Badge } from '../../primitives/badge'
import { IconButton } from '../../primitives/icon-button'
import { Radio } from '../../primitives/radio'
import { ColumnsShell } from '../columns-shell'
import { DeviceValuePanel } from '../device-value-picker/device-value-panel'
import { useRecentDevices } from '../device-value-picker/use-recent-devices'

/** One value a device offers. Only values that FIT are ever passed in. */
export interface DeviceValueRow {
  readonly cap: string
  readonly path: string
  readonly label: string
  /** The live value as text. */
  readonly valueText: string
  /** "as is", "with threshold"…: how the value fits; absent when it needs nothing. */
  readonly fitText?: string
}

export interface DeviceValueGroup {
  readonly cap: string
  readonly title: string
  readonly rows: readonly DeviceValueRow[]
}

export interface DeviceValuePick {
  readonly cap: string
  readonly path: string
}

/** What the picked device's values are doing: never `ready` with nothing read (D315). */
export type DeviceValuesState = 'ready' | 'loading' | 'failed'

export interface DeviceValueFieldProps {
  /**
   * The capabilities a fitting value comes from: only devices providing one
   * are listed (`deviceManager.search`). Absent = every device. A device that
   * cannot supply it is never offered.
   */
  readonly requires?: DeviceSearchRequires | undefined
  /** The device the field belongs to: never listed, and its room is suggested first. */
  readonly contextDeviceId?: number
  readonly excludeIds?: readonly number[]
  readonly excludeTypes?: readonly string[]
  readonly fixedTypes?: readonly string[]
  /** Above the device list: same-room suggestions. */
  readonly suggestions?: ReactNode
  readonly deviceId: number | null
  /** `null` = the picked device was removed from the selection. */
  readonly onDeviceChange: (id: number | null) => void
  /** The picked device's name, for the selection line. */
  readonly deviceLabel: ReactNode
  readonly valuesState: DeviceValuesState
  /** Only fitting values; empty groups are not drawn. */
  readonly groups: readonly DeviceValueGroup[]
  readonly value: DeviceValuePick | null
  readonly onValueChange: (pick: DeviceValuePick) => void
  /** Replaces the value list (a declared, not chosen, value). */
  readonly valuesOverride?: ReactNode
  /**
   * `with-device` (absent): the value column waits for a device.
   * `always`: `valuesOverride` is the column even when no device is picked.
   * A device-event trigger lists the fleet's events first.
   */
  readonly valueColumn?: 'with-device' | 'always'
  /** Above the value list (what is already picked). */
  readonly valuesBefore?: ReactNode
  /**
   * Draw the third column, conversion and preview. It exists from the first
   * paint (it never appears when a value is picked), so the host decides.
   */
  readonly conversionColumn?: boolean
  /** Transform (as is / scale / threshold / map) and its parameters. */
  readonly transform?: ReactNode
  /** The suggestion line under the transform (a proposed threshold with its Apply). */
  readonly proposal?: ReactNode
  /** The pre-save "would read" line. */
  readonly preview?: ReactNode
  /** Show the conversion column's content before a value is chosen (a declared value is never chosen). */
  readonly alwaysShowPreview?: boolean
  /** `none`: the host draws its own way to clear the device (the selection line is left out). */
  readonly selection?: 'tray' | 'none'
  readonly heading: string
  readonly noDeviceText: string
  readonly noValuesText: string
  readonly rowTestId?: (row: DeviceValueRow) => string
  readonly deviceListTestId?: string
  readonly testId?: string
  /** The host gives a definite height: the columns take it and scroll on their own. */
  readonly fillHeight?: boolean
}

/**
 * A device → value SOURCE editor (a Customize source, a fill, a formula input, a template
 * insert): numbered columns, device | value | conversion + preview. Each column scrolls inside
 * its own box, never the page, and what is picked stays on top with a remove button. On a
 * narrow container or a phone the columns are steps with Back / Next. A device or value that
 * does not fit is never offered, and there is no way to list them. Adapters decide what fits
 * and what is done with the pick (D1138).
 */
export function DeviceValueField(props: DeviceValueFieldProps): ReactNode {
  const t = useUiText()
  const testId = props.testId ?? 'device-value-field'
  const chosenRow = props.groups
    .flatMap((group) => group.rows)
    .find((row) => row.cap === props.value?.cap && row.path === props.value.path)
  const recents = useRecentDevices(props.deviceListTestId ?? testId)
  const pickDevice = (id: number): void => {
    recents.push(id)
    if (id !== props.deviceId) props.onDeviceChange(id)
  }
  const valuesReachable = props.deviceId !== null || props.valueColumn === 'always'
  const conversionShown = props.alwaysShowPreview === true || props.value !== null
  const fitText = chosenRow?.fitText
  const columns = [
    {
      id: 'device',
      title: props.heading,
      scroll: 'self' as const,
      content: (
        <DeviceListColumn
          testId={testId}
          requires={props.requires}
          contextDeviceId={props.contextDeviceId}
          fixedTypes={props.fixedTypes}
          excludeIds={props.excludeIds}
          excludeTypes={props.excludeTypes}
          suggestions={props.suggestions}
          deviceId={props.deviceId}
          deviceListTestId={props.deviceListTestId}
          onPick={pickDevice}
          recentIds={recents.ids}
        />
      ),
    },
    {
      id: 'value',
      title: t('uiLibrary.deviceValueField.valueColumn', 'Value'),
      content: (
        <div data-testid={`${testId}-values`} className="flex flex-col gap-2 py-1">
          {props.valuesBefore}
          <ValuesBody {...props} onPick={props.onValueChange} />
        </div>
      ),
    },
    ...(props.conversionColumn === true
      ? [
          {
            id: 'conversion',
            title: t('uiLibrary.deviceValueField.conversionColumn', 'Conversion'),
            content: (
              <div data-testid={`${testId}-conversion`} className="flex flex-col gap-3 py-1">
                {conversionShown ? (
                  <>
                    {fitText !== undefined && fitText !== '' && (
                      <div>
                        <Badge variant="success" data-testid={`${testId}-fit`}>
                          {fitText}
                        </Badge>
                      </div>
                    )}
                    {props.transform != null && (
                      <div data-testid={`${testId}-transform`}>{props.transform}</div>
                    )}
                    {props.proposal}
                    {props.preview != null && (
                      <div data-testid={`${testId}-preview`}>{props.preview}</div>
                    )}
                  </>
                ) : (
                  <p className="text-caption text-foreground-subtle">
                    {t(
                      'uiLibrary.deviceValueField.noConversion',
                      'Pick a value to see how it is used.',
                    )}
                  </p>
                )}
              </div>
            ),
          },
        ]
      : []),
  ]
  const selection =
    props.selection !== 'none' && props.deviceId !== null ? (
      <div
        data-testid={`${testId}-selected`}
        className="flex items-center gap-2 border-b border-border-subtle px-3 py-1.5"
      >
        <p className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 text-xs text-foreground">
          <span className="font-medium">{props.deviceLabel}</span>
          {chosenRow !== undefined && (
            <>
              <span className="text-foreground-subtle">·</span>
              <span>{chosenRow.label}</span>
              <span className="text-foreground-muted">{chosenRow.valueText}</span>
            </>
          )}
        </p>
        <IconButton
          variant="ghost"
          icon={X}
          aria-label={t('uiLibrary.deviceValueField.remove', 'Remove the selection')}
          data-testid={`${testId}-remove`}
          onClick={() => props.onDeviceChange(null)}
        />
      </div>
    ) : undefined
  return (
    <div
      data-testid={testId}
      className={props.fillHeight === true ? 'flex min-h-0 flex-1 flex-col' : undefined}
    >
      <ColumnsShell
        columns={columns}
        summary={selection}
        initialStep={props.value !== null ? columns.length - 1 : 0}
        fill={props.fillHeight === true}
        canAdvance={(index) =>
          index === 0 ? valuesReachable : props.value !== null || props.alwaysShowPreview === true
        }
      />
    </div>
  )
}

export interface DeviceListColumnProps {
  readonly testId: string
  readonly requires?: DeviceSearchRequires | undefined
  readonly contextDeviceId?: number | undefined
  readonly fixedTypes?: readonly string[] | undefined
  readonly excludeIds?: readonly number[] | undefined
  readonly excludeTypes?: readonly string[] | undefined
  readonly suggestions?: ReactNode
  readonly deviceId: number | null
  readonly deviceListTestId?: string | undefined
  readonly onPick: (id: number) => void
  readonly recentIds: readonly number[]
}

/** The device column of the source and event fields: the searchable device list, scrolling inside its own box. */
export function DeviceListColumn(props: DeviceListColumnProps): ReactNode {
  return (
    <div data-testid={`${props.testId}-devices`} className="flex min-h-0 flex-1 flex-col gap-2 p-1">
      {props.suggestions}
      <div
        data-testid={props.deviceListTestId ?? `${props.testId}-device-picker`}
        className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border"
      >
        <DeviceValuePanel
          requires={props.requires}
          contextDeviceId={props.contextDeviceId}
          fixedTypes={props.fixedTypes}
          excludeIds={[
            ...(props.excludeIds ?? []),
            ...(props.contextDeviceId === undefined ? [] : [props.contextDeviceId]),
          ]}
          excludeTypes={props.excludeTypes}
          kind="device"
          multiple={false}
          picked={props.deviceId === null ? [] : [{ deviceId: props.deviceId }]}
          onSelect={(picked) => props.onPick(picked.deviceId)}
          railFirst={false}
          filterPlacement="above"
          recentIds={props.recentIds}
          autoFocus={false}
          fill
        />
      </div>
    </div>
  )
}

function ValuesBody(
  props: DeviceValueFieldProps & {
    readonly onPick: (pick: DeviceValuePick) => void
  },
): ReactNode {
  const t = useUiText()
  if (
    props.valuesOverride !== undefined &&
    (props.deviceId !== null || props.valueColumn === 'always')
  ) {
    return props.valuesOverride
  }
  if (props.deviceId === null) {
    return <p className="text-caption text-foreground-subtle">{props.noDeviceText}</p>
  }
  if (props.valuesState === 'loading') {
    return (
      <p role="status" className="text-caption text-foreground-subtle">
        {t('uiLibrary.deviceValueField.loading', 'Reading the values…')}
      </p>
    )
  }
  if (props.valuesState === 'failed') {
    return (
      <p role="alert" className="text-caption text-danger">
        {t('uiLibrary.deviceValueField.failed', 'The values could not be read.')}
      </p>
    )
  }
  if (props.groups.every((g) => g.rows.length === 0)) {
    return <p className="text-caption text-foreground-subtle">{props.noValuesText}</p>
  }
  return (
    <DeviceValueGroupList
      groups={props.groups}
      value={props.value}
      onPick={props.onPick}
      {...(props.rowTestId === undefined ? {} : { rowTestId: props.rowTestId })}
    />
  )
}

export interface DeviceValueGroupListProps {
  /** Empty groups are not drawn. */
  readonly groups: readonly DeviceValueGroup[]
  readonly value: DeviceValuePick | null
  readonly onPick: (pick: DeviceValuePick) => void
  /** The radio group's name; one per list on a screen. */
  readonly name?: string
  readonly rowTestId?: (row: DeviceValueRow) => string
}

/**
 * The values column of {@link DeviceValueField}: one titled section per
 * capability, one radio row per value. Exported so a picker that offers
 * something other than a device's values (the commands a device can be told
 * to do) lists them the same way.
 */
export function DeviceValueGroupList({
  groups,
  value,
  onPick,
  name = 'device-value',
  rowTestId,
}: DeviceValueGroupListProps): ReactNode {
  return (
    <div className="flex flex-col gap-3">
      {groups
        .filter((g) => g.rows.length > 0)
        .map((group) => (
          <section key={group.cap} aria-label={group.title}>
            <h4 className="text-caption font-medium uppercase tracking-wide text-foreground-muted">
              {group.title}
            </h4>
            <ul className="mt-1 flex flex-col gap-1">
              {group.rows.map((row) => {
                const selected = value?.cap === row.cap && value.path === row.path
                return (
                  <li key={`${row.cap}.${row.path}`}>
                    <label className="flex flex-wrap items-center gap-2 text-caption text-foreground">
                      <Radio
                        name={name}
                        checked={selected}
                        data-testid={rowTestId?.(row) ?? `device-value-${row.cap}.${row.path}`}
                        onChange={() => onPick({ cap: row.cap, path: row.path })}
                      />
                      <span>{row.label}</span>
                      <span className="text-foreground-muted">{row.valueText}</span>
                      {row.fitText !== undefined && row.fitText !== '' && (
                        <span className="text-foreground-subtle">{row.fitText}</span>
                      )}
                    </label>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
    </div>
  )
}
