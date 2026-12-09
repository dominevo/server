import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { IconButton } from '../../primitives/icon-button'
import { ColumnsShell, type ColumnsShellColumn } from '../columns-shell'
import { ViewSwitch } from '../view-switch'
import {
  canLeaveCommandColumn,
  type CommandColumnId,
  type CommandOrder,
  commandFieldColumnIds,
  initialCommandStep,
} from './command-field-model'

export interface CommandFieldProps {
  readonly order?: CommandOrder
  /** Given: the device ⇄ command toggle is drawn. */
  readonly onOrderChange?: (order: CommandOrder) => void
  /** What the command goes to; null = nothing picked. */
  readonly targetLabel: ReactNode | null
  readonly onClearTarget?: () => void
  /** The picked command; null = nothing picked. */
  readonly commandLabel: ReactNode | null
  readonly onClearCommand?: () => void
  /** The device column (targets, and the "by area/type" mode when the host offers it). */
  readonly devices: ReactNode
  /** The command column. */
  readonly commands: ReactNode
  /** The value column: the picked command's open args. */
  readonly value: ReactNode
  readonly hasTarget: boolean
  readonly hasCommand: boolean
  readonly fillHeight?: boolean
  readonly testId?: string
}

interface PickedLineProps {
  readonly testId: string
  readonly empty: string
  readonly label: ReactNode | null
  readonly removeLabel: string
  readonly onRemove: (() => void) | undefined
}

function PickedLine({ testId, empty, label, removeLabel, onRemove }: PickedLineProps): ReactNode {
  return (
    <div
      data-testid={testId}
      className="flex items-center gap-2 border-b border-border-subtle px-3 py-1.5"
    >
      <p className="min-w-0 flex-1 text-xs text-foreground">
        {label === null ? (
          <span className="text-foreground-subtle">{empty}</span>
        ) : (
          <span className="font-medium">{label}</span>
        )}
      </p>
      {label !== null && onRemove !== undefined && (
        <IconButton
          variant="ghost"
          icon={X}
          aria-label={removeLabel}
          data-testid={`${testId}-remove`}
          onClick={onRemove}
        />
      )}
    </div>
  )
}

/**
 * A COMMAND editor: numbered columns, device | command | value (or command | device | value
 * with the toggle). Each column scrolls inside its own box, never the page; what is picked
 * stays on top with a remove button; a narrow container or a phone gets steps with Back / Next.
 * Adapters decide which commands a target offers and what the value column holds (D1138).
 */
export function CommandField(props: CommandFieldProps): ReactNode {
  const t = useUiText()
  const testId = props.testId ?? 'command-field'
  const order = props.order ?? 'device-first'
  const byId: Record<CommandColumnId, ColumnsShellColumn> = {
    device: {
      id: 'device',
      title: t('uiLibrary.commandField.deviceColumn', 'Devices'),
      scroll: 'self',
      content: (
        <div
          data-testid={`${testId}-devices`}
          className="flex min-h-0 flex-1 flex-col gap-2 px-2 py-1"
        >
          {props.devices}
        </div>
      ),
    },
    command: {
      id: 'command',
      title: t('uiLibrary.commandField.commandColumn', 'Command'),
      content: (
        <div data-testid={`${testId}-commands`} className="flex min-h-0 flex-col gap-2 py-1">
          {props.commands}
        </div>
      ),
    },
    value: {
      id: 'value',
      title: t('uiLibrary.commandField.valueColumn', 'Value'),
      content: (
        <div data-testid={`${testId}-value`} className="flex flex-col gap-3 py-1">
          {props.value}
        </div>
      ),
    },
  }
  const ids = commandFieldColumnIds(order)
  const ctx = { hasTarget: props.hasTarget, hasCommand: props.hasCommand }
  const summary = (
    <>
      {props.onOrderChange !== undefined && (
        <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-1.5">
          <ViewSwitch
            ariaLabel={t('uiLibrary.commandField.orderLabel', 'Pick by')}
            testId={`${testId}-order`}
            value={order}
            onChange={props.onOrderChange}
            options={[
              { id: 'device-first', label: t('uiLibrary.commandField.byDevice', 'By device') },
              { id: 'command-first', label: t('uiLibrary.commandField.byCommand', 'By command') },
            ]}
          />
        </div>
      )}
      <PickedLine
        testId={`${testId}-target`}
        empty={t('uiLibrary.commandField.noTarget', 'No device picked yet')}
        label={props.targetLabel}
        removeLabel={t('uiLibrary.commandField.removeTarget', 'Remove the device')}
        onRemove={props.onClearTarget}
      />
      <PickedLine
        testId={`${testId}-command`}
        empty={t('uiLibrary.commandField.noCommand', 'No command picked yet')}
        label={props.commandLabel}
        removeLabel={t('uiLibrary.commandField.removeCommand', 'Remove the command')}
        onRemove={props.onClearCommand}
      />
    </>
  )
  return (
    <div
      data-testid={testId}
      className={props.fillHeight === true ? 'flex min-h-0 flex-1 flex-col' : undefined}
    >
      <ColumnsShell
        key={order}
        columns={ids.map((id) => byId[id])}
        summary={summary}
        initialStep={initialCommandStep(ctx)}
        fill={props.fillHeight === true}
        canAdvance={(index) => {
          const id = ids[index]
          return id === undefined || canLeaveCommandColumn(id, ctx)
        }}
      />
    </div>
  )
}
