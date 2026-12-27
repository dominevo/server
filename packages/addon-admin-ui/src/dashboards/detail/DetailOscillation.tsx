/** How a fan sweeps, one row per axis: the hub computes every step and says which is possible now. */
import type { DetailOscillationAxis, WidgetControl, WidgetControlButton } from '@dominevo/types'
import { Button } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useIcon } from '../widgets/TileFrame'
import type { TileCommands } from '../widgets/use-tile-commands'
import { DetailGroup } from './DetailGroup'

const CONTROL_PREFIX = 'control:'

interface HubButtonProps {
  readonly button: WidgetControlButton
  readonly label: string
  readonly selected?: boolean | undefined
  readonly commands: TileCommands
  readonly children: ReactNode
}

function HubButton(props: HubButtonProps): ReactNode {
  const { button, label, selected, commands, children } = props
  const { command } = button
  const press = (): void => {
    if (!command) return
    const { operand } = command
    void commands.ask({
      command: { via: 'control', control: command.action.slice(CONTROL_PREFIX.length) },
      label,
      ...(operand !== undefined && operand.kind !== 'none' && { value: operand.value }),
    })
  }
  return (
    <Button
      type="button"
      variant={selected === true ? 'primary' : 'outline'}
      aria-label={label}
      aria-pressed={selected}
      disabled={commands.blocked || !command}
      className="min-h-11 min-w-11"
      onClick={press}
    >
      {children}
    </Button>
  )
}

interface ControlProps {
  readonly name: string
  readonly control: WidgetControl | null
  readonly commands: TileCommands
}

function Glyph({ icon }: { readonly icon: string | undefined }): ReactNode {
  const Icon = useIcon(icon)
  return <Icon className="size-4" aria-hidden />
}

function Control({ name, control, commands }: ControlProps): ReactNode {
  const { t } = useTranslation()
  if (control === null) return null
  switch (control.kind) {
    case 'buttons':
      return control.buttons.map((button) => (
        <HubButton
          key={button.id}
          button={button}
          label={button.label ?? name}
          selected={button.selected}
          commands={commands}
        >
          <Glyph icon={button.icon} />
          {button.label ?? name}
        </HubButton>
      ))
    case 'chips':
      return control.chips.map((chip) => (
        <HubButton
          key={chip.id}
          button={chip}
          label={`${name}: ${chip.label ?? chip.id}`}
          selected={chip.id === control.selected}
          commands={commands}
        >
          {chip.label ?? chip.id}
        </HubButton>
      ))
    case 'stepper':
      return (
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-sm text-foreground">{name}</span>
          <span className="flex items-center gap-2">
            <HubButton
              button={control.minus}
              label={t('dashboards.detail.less', { name })}
              commands={commands}
            >
              <Glyph icon={control.minus.icon} />
            </HubButton>
            <span className="min-w-12 text-center text-sm tabular-nums">{control.value}</span>
            <HubButton
              button={control.plus}
              label={t('dashboards.detail.more', { name })}
              commands={commands}
            >
              <Glyph icon={control.plus.icon} />
            </HubButton>
          </span>
        </div>
      )
    default:
      return null
  }
}

export interface DetailOscillationProps {
  readonly axis: DetailOscillationAxis
  readonly commands: TileCommands
}

export function DetailOscillation({ axis, commands }: DetailOscillationProps): ReactNode {
  const { t } = useTranslation()
  const parts = [
    ['toggle', axis.label.text, axis.toggle],
    ['spans', t('dashboards.detail.sweep.span'), axis.spans],
    ['from', t('dashboards.detail.sweep.from'), axis.from],
    ['to', t('dashboards.detail.sweep.to'), axis.to],
    ['fixed', t('dashboards.detail.sweep.angle'), axis.fixed],
  ] as const
  return (
    <DetailGroup icon={axis.icon} label={axis.label.text}>
      {parts.map(([id, name, control]) => (
        <Control key={id} name={name} control={control} commands={commands} />
      ))}
    </DetailGroup>
  )
}
