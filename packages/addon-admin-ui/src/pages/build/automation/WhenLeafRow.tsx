/**
 * One row of the `when` tree. Every row is ONE type picked from ONE menu —
 * events (something happens) and states (something is true) side by side — and
 * reads as a sentence: "<device value> becomes <value>", "<device value> is
 * <value>", "<class> detected [label] on <cameras>".
 *
 * Switching the type keeps what carries over (the field a "becomes" row watches
 * is the one an "is" row compares) and starts every other switch blank, so an
 * accidental pick costs at most one row.
 */

import type {
  AutomationLeaf,
  AutomationLeafContext,
  HoldSpec,
  ServiceIsLeaf,
} from '@dominevo/types'
import { isEventLeaf, isQuantityValue } from '@dominevo/types'
import {
  Badge,
  Button,
  MissingDeviceMarker,
  ReplaceDeviceDialog,
  useMissingDeviceIds,
} from '@dominevo/ui-library'
import { ChevronsUpDown, Trash2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AudioFields } from './AudioFields'
import type { AutomationDevice } from './automation-data'
import { DeviceIsFields } from './DeviceIsFields'
import { DeviceBecomesFields, DeviceEventFields, ManualFields, ScheduleFields } from './EventFields'
import { ExpressionLeafRow } from './ExpressionLeafRow'
import { PickerLabel } from './FieldPicker'
import { FaultFields } from './FaultFields'
import { FiredFields } from './FiredFields'
import { type MoveControls, MoveButtons } from './MoveButtons'
import { LockPrincipalFields } from './LockPrincipalFields'
import { LeafKindPickerModal } from './LeafKindPickerModal'
import { leafKindLabel } from './recipe-parts'
import {
  DetectionFields,
  IntervalFields,
  StationaryFields,
  StationaryPresentFields,
} from './SceneFields'
import { TimeIsFields } from './TimeIsFields'
import { TriggeredByFields } from './TriggeredByFields'
import { leafDeviceIds, leafWithDeviceRemoved, leafWithDeviceReplaced } from './missing-leaf-device'
import { convertLeafKind } from './when-ops'
import { ServiceIsLine } from './ServiceIsLine'
import { useConditionLimits } from './condition-limits'
import { HoldFields } from './HoldFields'
import type { ServiceComparisonDraft } from './service-value-model'
import { ServiceValueFields } from './ServiceValueFields'

export interface WhenLeafRowProps {
  readonly leaf: AutomationLeaf
  readonly devices: readonly AutomationDevice[]
  /** Where the row lives: decides which kinds "Change type" may offer. */
  readonly context: Extract<AutomationLeafContext, 'trigger' | 'guard'>
  /** The row is the child of a NOT: an event cannot take its place. */
  readonly underNot: boolean
  readonly toneClass: string
  /** What the selected run held at this row, shown inside it. */
  readonly result?: ReactNode
  /** Null where a NOT is not offered (the row is already negated). */
  readonly onNegate: (() => void) | null
  /** Up / down among its siblings; absent where the row has none (the child of a NOT). */
  readonly move?: MoveControls
  readonly onChange: (next: AutomationLeaf) => void
  readonly onRemove: () => void
}

export function WhenLeafRow({
  leaf,
  devices,
  context,
  underNot,
  toneClass,
  result,
  onNegate,
  move,
  onChange,
  onRemove,
}: WhenLeafRowProps) {
  const { t } = useTranslation()
  const [changing, setChanging] = useState(false)
  const [replacing, setReplacing] = useState<number | null>(null)
  const event = isEventLeaf(leaf)
  const missing = useMissingDeviceIds(leafDeviceIds(leaf))
  // A leaf left with no device goes as a row; one that watches several keeps the others.
  const removeMissing = (id: number): void => {
    const trimmed = leafWithDeviceRemoved(leaf, id)
    if (trimmed === null) onRemove()
    else onChange(trimmed)
  }
  return (
    <div className={`rounded border p-2 ${toneClass}`} data-testid="when-row" data-kind={leaf.kind}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="@container min-w-[13rem] max-w-xs flex-1">
          <PickerLabel>{t('automation.whenTree.rowType', 'Row type')}</PickerLabel>
          <Button
            variant="outline"
            data-testid="when-row-type"
            className="w-full justify-between"
            onClick={() => setChanging(true)}
            title={t('automation.leafPicker.changeType', 'Change type')}
          >
            <span className="min-w-0 truncate">{leafKindLabel(leaf.kind)}</span>
            {/* Always one line. The name gives way first; in a narrow field the action is its icon. */}
            <span className="hidden shrink-0 whitespace-nowrap text-foreground-subtle @[15rem]:inline">
              {t('automation.leafPicker.changeType', 'Change type')}
            </span>
            <ChevronsUpDown
              role="img"
              aria-label={t('automation.leafPicker.changeType', 'Change type')}
              className="size-3.5 shrink-0 text-foreground-subtle @[15rem]:hidden"
            />
          </Button>
          <LeafKindPickerModal
            open={changing}
            onOpenChange={setChanging}
            mode="change"
            context={context}
            underNot={underNot}
            treeFull={false}
            current={leaf.kind}
            onPick={(kind) => {
              if (kind !== leaf.kind) onChange(convertLeafKind(leaf, kind))
            }}
          />
        </div>
        <Badge variant={event ? 'info' : 'neutral'} data-testid="when-row-nature">
          {event
            ? t('automation.whenTree.natureEvent', 'Event')
            : t('automation.whenTree.natureState', 'State')}
        </Badge>
        {/* One group: the controls wrap together instead of scattering one by one. */}
        <span className="ml-auto flex items-center gap-1">
          {move !== undefined && <MoveButtons move={move} />}
          {onNegate !== null && (
            <Button
              variant="ghost"
              onClick={onNegate}
              title={t('automation.whenTree.negateRow', 'Invert this row (NOT)')}
            >
              {'NOT'}
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={onRemove}
            title={t('automation.whenTree.removeRow', 'Remove this row')}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </span>
      </div>
      {missing.length > 0 && (
        <div className="mt-2 space-y-1">
          {missing.map((id) => (
            <MissingDeviceMarker
              key={id}
              deviceId={id}
              onReplace={() => setReplacing(id)}
              onRemove={() => removeMissing(id)}
            />
          ))}
        </div>
      )}
      {replacing !== null && (
        <ReplaceDeviceDialog
          deviceId={replacing}
          onCancel={() => setReplacing(null)}
          onPick={(to) => {
            const next = leafWithDeviceReplaced(leaf, replacing, to)
            if (next !== null) onChange(next)
            setReplacing(null)
          }}
        />
      )}
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <LeafFields leaf={leaf} devices={devices} onChange={onChange} />
      </div>
      {result !== undefined && <div className="mt-2">{result}</div>}
    </div>
  )
}

interface LeafFieldsProps {
  readonly leaf: AutomationLeaf
  readonly devices: readonly AutomationDevice[]
  readonly onChange: (next: AutomationLeaf) => void
}

function LeafFields({ leaf, devices, onChange }: LeafFieldsProps) {
  switch (leaf.kind) {
    case 'device-becomes':
      return (
        <>
          <DeviceBecomesFields leaf={leaf} devices={devices} onChange={onChange} />
          <LockPrincipalFields leaf={leaf} onChange={onChange} />
        </>
      )
    case 'device-event':
      return <DeviceEventFields leaf={leaf} devices={devices} onChange={onChange} />
    case 'device-fired':
      return <FiredFields leaf={leaf} onChange={onChange} />
    case 'device-fault-raised':
    case 'device-fault-is':
      return <FaultFields leaf={leaf} onChange={onChange} />
    case 'schedule':
      return <ScheduleFields leaf={leaf} onChange={onChange} />
    case 'interval':
      return <IntervalFields leaf={leaf} onChange={onChange} />
    case 'manual':
      return <ManualFields />
    case 'detection':
      return <DetectionFields leaf={leaf} devices={devices} onChange={onChange} />
    case 'stationary':
      return <StationaryFields leaf={leaf} devices={devices} onChange={onChange} />
    case 'audio':
      return <AudioFields leaf={leaf} onChange={onChange} />
    case 'device-is':
      return <DeviceIsFields leaf={leaf} devices={devices} onChange={onChange} />
    case 'service-is':
      return <ServiceIsFields leaf={leaf} onChange={onChange} />
    case 'stationary-present':
      return <StationaryPresentFields leaf={leaf} devices={devices} onChange={onChange} />
    case 'expression':
      return <ExpressionLeafRow leaf={leaf} devices={devices} onChange={onChange} />
    case 'time-is':
      return <TimeIsFields leaf={leaf} onChange={onChange} />
    case 'triggered-by':
      return <TriggeredByFields leaf={leaf} devices={devices} onChange={onChange} />
  }
}

interface ServiceIsFieldsProps {
  readonly leaf: ServiceIsLeaf
  readonly onChange: (next: ServiceIsLeaf) => void
}

/** An automation runs for the house, so it reads the house's items alone. */
function ServiceIsFields({ leaf, onChange }: ServiceIsFieldsProps) {
  const { t } = useTranslation()
  const { holds } = useConditionLimits()
  const { kind, value, for: hold, ...rest } = leaf
  const withHold = (next: ServiceComparisonDraft, kept: HoldSpec | undefined): ServiceIsLeaf => ({
    kind,
    ...next,
    ...(kept === undefined ? {} : { for: kept }),
  })
  return (
    <div className="flex w-full flex-col gap-2">
      {isQuantityValue(value) ? (
        // Written by hand with a unit: the hub converts it on save, until then it is only read.
        <ServiceIsLine comparison={{ ...rest, ...value }} />
      ) : (
        <ServiceValueFields
          draft={{ ...rest, value }}
          readsAs="house"
          onChange={(next) => {
            // How long it held was asked of the value before it.
            const same = next.ref.service === rest.ref.service && next.ref.value === rest.ref.value
            onChange(withHold(next, same ? hold : undefined))
          }}
        >
          {holds && (
            <HoldFields
              hold={hold}
              modes={['held', 'stable']}
              onChange={(next) => onChange(withHold({ ...rest, value }, next))}
            />
          )}
        </ServiceValueFields>
      )}
      <p className="text-xs text-foreground-subtle">{t('automation.serviceIs.unknownHelp')}</p>
    </div>
  )
}
